// Parse a .fb log buffer into a flat list of frame metadata.
//
// We don't have the .fbs schema, so the parser is data-driven:
//   * Three buffer framings are tried (plain root, size-prefixed, concatenated)
//     and the one that produces the most frames wins.
//   * Inside the chosen root, every vtable slot of the root table is probed
//     to find the vector of RawMessage entries — the schema may place it at
//     any field id.
//   * Inside each RawMessage, fields are classified by content rather than id:
//     a plausible nanosecond int64 → timestamp, length-prefixed printable
//     bytes → string (topic if it begins with '/', otherwise msg_type), and
//     the largest length-prefixed binary blob → data.

export interface FrameMeta {
	readonly index: number;
	readonly timestampNs: bigint;
	readonly topic: string;
	readonly msgType: string;
	/** Offset into the Uint8Array originally passed to parseFb. */
	readonly dataStart: number;
	readonly dataLength: number;
}

export type ParseResult =
	| { readonly ok: true; readonly frames: FrameMeta[]; readonly strategy: string }
	| { readonly ok: false; readonly error: string };

export function parseFb(buf: Uint8Array): ParseResult {
	if (buf.byteLength < MIN_BUFFER_SIZE) {
		return { ok: false, error: "buffer too small" };
	}
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	const reasons: string[] = [];
	let best: { strategy: string; frames: FrameMeta[] } | null = null;

	for (const strategy of STRATEGIES) {
		const frames = strategy.run(view, buf.byteLength);
		if (frames.length === 0) {
			reasons.push(`${strategy.name}: 0 frames`);
		} else if (!best || frames.length > best.frames.length) {
			best = { strategy: strategy.name, frames };
		}
	}

	return best
		? { ok: true, frames: best.frames, strategy: best.strategy }
		: { ok: false, error: reasons.join(" | ") };
}

// ── Framing strategies ─────────────────────────────────────────────────

interface Strategy {
	readonly name: string;
	run(view: DataView, bufLen: number): FrameMeta[];
}

const STRATEGIES: readonly Strategy[] = [
	{ name: "plain",         run: (v, n) => parseSingleRoot(v, n, 0) },
	{ name: "size-prefixed", run: (v, n) => parseSingleRoot(v, n, 4) },
	{ name: "concatenated",  run: parseConcatenated },
];

function parseSingleRoot(view: DataView, bufLen: number, startPos: number): FrameMeta[] {
	const rootTablePos = followUOffset(view, bufLen, startPos);
	if (rootTablePos < 0) { return []; }
	return findMessagesVector(view, bufLen, rootTablePos);
}

/**
 * The schema may place the messages vector at any field id, so we probe
 * every vtable slot and pick the slot that yields the most frames.
 */
function findMessagesVector(view: DataView, bufLen: number, rootTablePos: number): FrameMeta[] {
	const vt = readVtable(view, bufLen, rootTablePos);
	if (!vt) { return []; }
	let best: FrameMeta[] = [];
	for (let slot = 0; slot < vt.numSlots; slot++) {
		const candidate = parseVectorAtSlot(view, bufLen, rootTablePos, vt, slot);
		if (candidate.length > best.length) { best = candidate; }
	}
	return best;
}

function parseVectorAtSlot(
	view: DataView, bufLen: number, tablePos: number, vt: Vtable, slot: number,
): FrameMeta[] {
	const voff = view.getUint16(vt.start + 4 + slot * 2, true);
	if (voff === 0) { return []; }
	const vecPos = followUOffset(view, bufLen, tablePos + voff);
	if (vecPos < 0 || vecPos + 4 > bufLen) { return []; }
	const vecLen = view.getUint32(vecPos, true);
	if (vecLen === 0 || vecLen > MAX_VECTOR_LEN) { return []; }
	if (vecPos + 4 + vecLen * 4 > bufLen) { return []; }

	// Probe a handful of elements first. If none look like RawMessages, this
	// slot points to some other vector type — don't commit to parsing all of it.
	const probeN = Math.min(vecLen, PROBE_FRAMES);
	let hits = 0;
	for (let i = 0; i < probeN; i++) {
		const f = parseRawMessage(view, bufLen, vectorElementAt(view, vecPos, i), i);
		if (f && (f.topic || f.msgType || f.dataLength > 0)) { hits++; }
	}
	if (hits === 0) { return []; }

	const out: FrameMeta[] = [];
	for (let i = 0; i < vecLen; i++) {
		const f = parseRawMessage(view, bufLen, vectorElementAt(view, vecPos, i), i);
		if (!f) { break; }
		out.push(f);
	}
	return out;
}

function vectorElementAt(view: DataView, vecPos: number, i: number): number {
	const elemPos = vecPos + 4 + i * 4;
	return elemPos + view.getUint32(elemPos, true);
}

/**
 * Stream of `[uint32 size][flatbuffer-encoded RawMessage]` records back to
 * back — no enclosing root table.
 */
function parseConcatenated(view: DataView, bufLen: number): FrameMeta[] {
	const frames: FrameMeta[] = [];
	let pos = 0;
	while (pos + 8 <= bufLen) {
		const size = view.getUint32(pos, true);
		if (size === 0 || size > bufLen - pos - 4) { break; }
		const chunkStart = pos + 4;
		const tablePos = followUOffset(view, bufLen, chunkStart);
		if (tablePos < 0 || tablePos + 4 > chunkStart + size) { break; }
		const f = parseRawMessage(view, bufLen, tablePos, frames.length);
		if (!f || (!f.topic && !f.msgType && f.dataLength === 0)) { break; }
		frames.push(f);
		pos = chunkStart + size;
	}
	return frames;
}

// ── RawMessage parsing ─────────────────────────────────────────────────

/**
 * Walk the table's vtable, classify each non-empty slot by its content, and
 * compose a FrameMeta. Returns null if the table is malformed or contains
 * nothing that looks like a message.
 */
function parseRawMessage(
	view: DataView, bufLen: number, tablePos: number, index: number,
): FrameMeta | null {
	const vt = readVtable(view, bufLen, tablePos);
	if (!vt) { return null; }

	let timestampNs = 0n;
	let dataStart = 0;
	let dataLength = 0;
	const strings: string[] = [];

	for (let slot = 0; slot < vt.numSlots; slot++) {
		const voff = view.getUint16(vt.start + 4 + slot * 2, true);
		if (voff === 0) { continue; }
		const fieldPos = tablePos + voff;
		if (fieldPos < 0 || fieldPos >= bufLen) { continue; }

		const payload = readLengthPrefixed(view, bufLen, fieldPos);
		if (payload) {
			if (payload.kind === "text") {
				strings.push(payload.text);
			} else if (payload.length > dataLength) {
				dataStart = payload.start;
				dataLength = payload.length;
			}
			continue;
		}

		// Not a length-prefixed payload — could be an inline scalar.
		// Only int64 in a plausible nanosecond range is interesting to us.
		if (timestampNs === 0n && fieldPos + 8 <= bufLen) {
			const v = view.getBigInt64(fieldPos, true);
			if (v > MIN_PLAUSIBLE_TS_NS && v < MAX_PLAUSIBLE_TS_NS) {
				timestampNs = v;
			}
		}
	}

	const [topic, msgType] = classifyStrings(strings);
	if (!topic && !msgType && dataLength === 0) { return null; }
	return { index, timestampNs, topic, msgType, dataStart, dataLength };
}

type LengthPrefixed =
	| { readonly kind: "text"; readonly text: string }
	| { readonly kind: "binary"; readonly start: number; readonly length: number };

/**
 * Try to interpret the value at fieldPos as a uoffset_t pointing to a
 * length-prefixed payload (string or byte vector). Heuristic: short
 * printable bytes → text; otherwise binary.
 */
function readLengthPrefixed(view: DataView, bufLen: number, fieldPos: number): LengthPrefixed | null {
	if (fieldPos + 4 > bufLen) { return null; }
	const off = view.getUint32(fieldPos, true);
	if (off === 0 || off >= bufLen) { return null; }
	const ptr = fieldPos + off;
	if (ptr <= 0 || ptr + 4 > bufLen) { return null; }
	const len = view.getUint32(ptr, true);
	if (len === 0 || ptr + 4 + len > bufLen) { return null; }

	if (len <= STRING_LEN_LIMIT) {
		const bytes = new Uint8Array(view.buffer, view.byteOffset + ptr + 4, len);
		if (looksLikeText(bytes)) {
			return { kind: "text", text: TEXT_DECODER.decode(bytes) };
		}
	}
	return { kind: "binary", start: ptr + 4, length: len };
}

/**
 * ROS topic strings start with '/'; ROS message-type strings contain '/' but
 * don't start with one. Use those signals to disambiguate; if they don't
 * match, fall back to assigning leftover strings positionally.
 */
function classifyStrings(strs: readonly string[]): readonly [topic: string, msgType: string] {
	let topic = "";
	let msgType = "";
	for (const s of strs) {
		if (!topic && s.startsWith("/")) { topic = s; }
		else if (!msgType && s.includes("/")) { msgType = s; }
	}
	for (const s of strs) {
		if (s === topic || s === msgType) { continue; }
		if (!topic) { topic = s; }
		else if (!msgType) { msgType = s; }
	}
	return [topic, msgType];
}

// ── FlatBuffer primitives ──────────────────────────────────────────────

interface Vtable {
	readonly start: number;
	readonly size: number;
	readonly numSlots: number;
}

/**
 * Reads a uoffset_t at `pos` and returns the absolute target position.
 * Returns -1 if the read or its target is out of range.
 */
function followUOffset(view: DataView, bufLen: number, pos: number): number {
	if (pos < 0 || pos + 4 > bufLen) { return -1; }
	const target = pos + view.getUint32(pos, true);
	return target + 4 <= bufLen ? target : -1;
}

function readVtable(view: DataView, bufLen: number, tablePos: number): Vtable | null {
	if (tablePos < 0 || tablePos + 4 > bufLen) { return null; }
	const sofs = view.getInt32(tablePos, true);
	const start = tablePos - sofs;
	if (start < 0 || start + 4 > bufLen) { return null; }
	const size = view.getUint16(start, true);
	if (size < 4 || start + size > bufLen) { return null; }
	return { start, size, numSlots: (size - 4) >> 1 };
}

// ── constants ──────────────────────────────────────────────────────────

const TEXT_DECODER = new TextDecoder("utf-8");
const MIN_BUFFER_SIZE = 8;
const STRING_LEN_LIMIT = 4096;
const MAX_VECTOR_LEN = 50_000_000;
const PROBE_FRAMES = 8;
const MIN_PLAUSIBLE_TS_NS = 100_000_000_000_000_000n;       // ~year 1973
const MAX_PLAUSIBLE_TS_NS = 10_000_000_000_000_000_000n;    // ~year 2286

function looksLikeText(bytes: Uint8Array): boolean {
	const n = Math.min(bytes.length, 64);
	if (n === 0) { return false; }
	let printable = 0;
	for (let i = 0; i < n; i++) {
		const b = bytes[i];
		if ((b >= 0x20 && b < 0x7f) || b === 0x09 || b === 0x0a || b === 0x0d) {
			printable++;
		}
	}
	return printable / n >= 0.85;
}
