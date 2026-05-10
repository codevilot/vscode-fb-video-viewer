// Webview-side entry. Bundled separately by esbuild into dist/webview.js.
//
// Communication with the extension host is strictly via postMessage using
// the shapes declared in src/protocol.ts.

import type {
	FrameRecord,
	HostToWebview,
	InitMessage,
	FrameMessage,
	WebviewToHost,
} from "../protocol";

declare function acquireVsCodeApi(): {
	postMessage(msg: WebviewToHost): void;
};

const PATH_PLAY = "M8 5v14l11-7z";
const PATH_PAUSE = "M6 5h4v14H6zM14 5h4v14h-4z";

const CACHE_LIMIT = 30;
const PREFETCH = 3;
const FALLBACK_FPS = 30;
const FALLBACK_FRAME_MS = 1000 / FALLBACK_FPS;

const vscode = acquireVsCodeApi();
const els = bindElements();
const state = createState();

wireEvents();
vscode.postMessage({ type: "ready" });

// ── state ──────────────────────────────────────────────────────────────

interface ViewerState {
	frames: FrameRecord[];
	current: number;
	playing: boolean;
	timer: number | null;
	frameMs: number;
	cache: Map<number, string>;
	pending: Set<number>;
}

function createState(): ViewerState {
	return {
		frames: [],
		current: 0,
		playing: false,
		timer: null,
		frameMs: FALLBACK_FRAME_MS,
		cache: new Map(),
		pending: new Set(),
	};
}

// ── DOM bindings ───────────────────────────────────────────────────────

interface Elements {
	fileName: HTMLElement;
	fileSize: HTMLElement;
	frameCount: HTMLElement;
	duration: HTMLElement;
	strategy: HTMLElement;
	parseError: HTMLElement;
	img: HTMLImageElement;
	placeholder: HTMLElement;
	meta: HTMLElement;
	playBtn: HTMLButtonElement;
	playPath: SVGPathElement;
	slider: HTMLInputElement;
	frameInfo: HTMLElement;
	tsLabel: HTMLElement;
}

function bindElements(): Elements {
	return {
		fileName: byId("fileName"),
		fileSize: byId("fileSize"),
		frameCount: byId("frameCount"),
		duration: byId("duration"),
		strategy: byId("strategy"),
		parseError: byId("parseError"),
		img: byId<HTMLImageElement>("frameImg"),
		placeholder: byId("placeholder"),
		meta: byId("meta"),
		playBtn: byId<HTMLButtonElement>("playBtn"),
		playPath: byId<SVGPathElement>("playPath"),
		slider: byId<HTMLInputElement>("slider"),
		frameInfo: byId("frameInfo"),
		tsLabel: byId("tsLabel"),
	};
}

function byId<T extends Element = HTMLElement>(id: string): T {
	const el = document.getElementById(id);
	if (!el) { throw new Error(`element #${id} not found`); }
	return el as unknown as T;
}

// ── frame fetch / cache ────────────────────────────────────────────────

function requestFrame(idx: number): void {
	if (idx < 0 || idx >= state.frames.length) { return; }
	if (state.cache.has(idx) || state.pending.has(idx)) { return; }
	state.pending.add(idx);
	vscode.postMessage({ type: "requestFrame", index: idx });
}

function cacheFrame(idx: number, dataUrl: string): void {
	state.cache.delete(idx);
	state.cache.set(idx, dataUrl);
	while (state.cache.size > CACHE_LIMIT) {
		const oldest = state.cache.keys().next();
		if (oldest.done) { break; }
		state.cache.delete(oldest.value);
	}
}

// ── rendering ──────────────────────────────────────────────────────────

function showFrame(idx: number): void {
	if (idx < 0 || idx >= state.frames.length) { return; }
	state.current = idx;
	const f = state.frames[idx];

	els.slider.value = String(idx);
	updateSliderProgress();
	setFrameCounter(idx + 1, state.frames.length);
	els.tsLabel.textContent = formatTimestamp(f.timestampNs);
	renderMeta(f);

	const cached = state.cache.get(idx);
	if (cached) {
		showImage(cached);
	} else {
		els.img.classList.add("loading");
		requestFrame(idx);
	}
	for (let k = 1; k <= PREFETCH; k++) { requestFrame(idx + k); }
}

function showImage(dataUrl: string): void {
	// Decode before revealing — otherwise the browser briefly shows a
	// broken-image icon while the JPEG is still being parsed.
	els.img.src = dataUrl;
	const reveal = () => {
		els.img.classList.remove("loading");
		els.img.hidden = false;
		els.placeholder.hidden = true;
	};
	els.img.decode().then(reveal, reveal);
}

function updateSliderProgress(): void {
	const max = Number(els.slider.max);
	const pct = max > 0 ? (state.current / max) * 100 : 0;
	els.slider.style.setProperty("--progress", `${pct}%`);
}

function setFrameCounter(current: number, total: number): void {
	els.frameInfo.replaceChildren();
	els.frameInfo.append(
		document.createTextNode(current.toLocaleString()),
		span("total", ` / ${total.toLocaleString()}`),
	);
}

interface MetaExtras {
	width?: number;
	height?: number;
	jpegBytes?: number;
	error?: string;
}

function renderMeta(f: FrameRecord, extras?: MetaExtras): void {
	const rows: ReadonlyArray<readonly [string, string]> = [
		["Index", String(f.index)],
		["Timestamp (ns)", f.timestampNs],
		["Topic", f.topic || "—"],
		["Message type", f.msgType || "—"],
		["Payload size", formatBytes(f.dataLength)],
		...(extras?.width && extras.height
			? [["JPEG dimensions", `${extras.width} × ${extras.height}`] as const]
			: []),
		...(extras?.jpegBytes
			? [["JPEG bytes", formatBytes(extras.jpegBytes)] as const]
			: []),
		...(extras?.error ? [["Note", extras.error] as const] : []),
	];

	els.meta.replaceChildren(
		...rows.map(([k, v]) => row(k, v)),
	);
}

function row(label: string, value: string): HTMLDivElement {
	const r = document.createElement("div");
	r.className = "meta-row";
	r.append(span("k", label), span("v", value));
	return r;
}

function span(className: string, text: string): HTMLSpanElement {
	const s = document.createElement("span");
	s.className = className;
	s.textContent = text;
	return s;
}

function setPlaceholder(title: string, sub: string, withSpinner = false): void {
	els.img.hidden = true;
	els.placeholder.hidden = false;
	const children: Node[] = [];
	if (withSpinner) { children.push(spinner()); }
	children.push(span("ph-title", title), span("ph-sub", sub));
	els.placeholder.replaceChildren(...children);
}

function spinner(): HTMLDivElement {
	const d = document.createElement("div");
	d.className = "spinner";
	return d;
}

// ── playback ───────────────────────────────────────────────────────────

function play(): void {
	if (state.frames.length === 0) { return; }
	state.playing = true;
	els.playPath.setAttribute("d", PATH_PAUSE);
	els.playBtn.setAttribute("aria-label", "Pause");
	scheduleNextTick();
}

function pause(): void {
	state.playing = false;
	if (state.timer !== null) {
		window.clearTimeout(state.timer);
		state.timer = null;
	}
	els.playPath.setAttribute("d", PATH_PLAY);
	els.playBtn.setAttribute("aria-label", "Play");
}

function scheduleNextTick(): void {
	state.timer = window.setTimeout(() => {
		if (!state.playing) { return; }
		const next = state.current + 1;
		if (next >= state.frames.length) {
			pause();
			return;
		}
		showFrame(next);
		scheduleNextTick();
	}, state.frameMs);
}

// ── formatters ─────────────────────────────────────────────────────────

function formatBytes(n: number): string {
	if (n < 1024) { return `${n} B`; }
	if (n < 1024 ** 2) { return `${(n / 1024).toFixed(1)} KB`; }
	if (n < 1024 ** 3) { return `${(n / 1024 ** 2).toFixed(1)} MB`; }
	return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function formatTimestamp(ns: string): string {
	try {
		const ms = Number(BigInt(ns) / 1_000_000n);
		const d = new Date(ms);
		if (isNaN(d.getTime())) { return ns; }
		return d.toISOString().replace("T", " ").replace("Z", "");
	} catch {
		return ns;
	}
}

function formatDuration(frames: readonly FrameRecord[]): string {
	if (frames.length < 2) { return ""; }
	const span = safeSpanNs(frames);
	if (span === null) { return ""; }
	const sec = Number(span) / 1e9;
	if (!isFinite(sec) || sec <= 0) { return ""; }
	if (sec < 60) { return `${sec.toFixed(1)}s`; }
	return `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`;
}

function deriveFrameMs(frames: readonly FrameRecord[]): number {
	if (frames.length < 2) { return FALLBACK_FRAME_MS; }
	const span = safeSpanNs(frames);
	if (span === null) { return FALLBACK_FRAME_MS; }
	const ms = Number(span) / (frames.length - 1) / 1e6;
	if (!isFinite(ms) || ms <= 0 || ms > 10000) { return FALLBACK_FRAME_MS; }
	return ms;
}

function safeSpanNs(frames: readonly FrameRecord[]): bigint | null {
	try {
		const first = BigInt(frames[0].timestampNs);
		const last = BigInt(frames[frames.length - 1].timestampNs);
		const span = last - first;
		return span > 0n ? span : null;
	} catch {
		return null;
	}
}

// ── event wiring ───────────────────────────────────────────────────────

function wireEvents(): void {
	els.playBtn.addEventListener("click", () => state.playing ? pause() : play());

	els.slider.addEventListener("input", (e) => {
		pause();
		showFrame(Number((e.target as HTMLInputElement).value));
	});

	document.addEventListener("keydown", (e) => {
		if (e.target instanceof HTMLInputElement) { return; }
		if (e.key === "ArrowLeft") {
			pause();
			showFrame(state.current - 1);
		} else if (e.key === "ArrowRight") {
			pause();
			showFrame(state.current + 1);
		} else if (e.code === "Space") {
			e.preventDefault();
			state.playing ? pause() : play();
		}
	});

	window.addEventListener("message", (e: MessageEvent<HostToWebview>) => {
		const msg = e.data;
		if (!msg) { return; }
		switch (msg.type) {
			case "init":  handleInit(msg);  break;
			case "frame": handleFrame(msg); break;
		}
	});
}

function handleInit(msg: InitMessage): void {
	state.frames = [...msg.frames];
	state.frameMs = deriveFrameMs(state.frames);

	els.fileName.textContent = msg.fileName || "—";
	els.fileSize.textContent = msg.fileSize ? formatBytes(msg.fileSize) : "";
	els.frameCount.textContent = state.frames.length
		? `${state.frames.length.toLocaleString()} frames`
		: "";
	els.duration.textContent = formatDuration(state.frames);
	els.strategy.textContent = msg.strategy ?? "";
	els.parseError.textContent = msg.parseError ?? "";

	if (state.frames.length > 0) {
		els.slider.max = String(state.frames.length - 1);
		els.slider.disabled = false;
		els.playBtn.disabled = false;
		// Keep the spinner visible while the first frame's JPEG is being
		// extracted by the host; showImage() will hide it on arrival.
		setPlaceholder("Loading first frame…", "Decoding JPEG", true);
		showFrame(0);
		return;
	}
	setPlaceholder(
		msg.parseError ? "Could not parse file" : "No frames found",
		msg.parseError
			? "See the badge above for details."
			: "The file contains no recognizable RawMessage entries.",
	);
}

function handleFrame(msg: FrameMessage): void {
	state.pending.delete(msg.index);
	if (msg.ok) {
		cacheFrame(msg.index, msg.dataUrl);
		if (msg.index === state.current) {
			showImage(msg.dataUrl);
			renderMeta(state.frames[msg.index], {
				width: msg.width,
				height: msg.height,
				jpegBytes: msg.byteLength,
			});
		}
		return;
	}
	if (msg.index === state.current) {
		setPlaceholder("Metadata only", msg.error);
		renderMeta(state.frames[msg.index], { error: msg.error });
	}
}
