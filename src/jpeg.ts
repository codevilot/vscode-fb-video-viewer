// Extract a JPEG payload from a RawMessage.data buffer and read its dimensions.
//
// Primary path: parse the buffer as ROS2 sensor_msgs/CompressedImage CDR,
// stripping the header/stamp/frame_id/format prefix to land on the JPEG.
// Fallback: scan for SOI/EOI markers — works for unknown wrappers.

export interface JpegDimensions {
	readonly width: number;
	readonly height: number;
}

const CDR_HEADER_BYTES = 4;
const MARKER_PREFIX = 0xff;
const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;

/** Returns the JPEG payload, or null if none can be found. */
export function extractJpeg(data: Uint8Array, msgType: string): Uint8Array | null {
	if (msgType.includes("CompressedImage")) {
		const cdr = decodeCompressedImage(data);
		if (cdr && hasSoiEoi(cdr)) { return cdr; }
	}
	return scanForJpeg(data);
}

/**
 * Walk JPEG marker segments looking for any Start-of-Frame marker. The SOF
 * payload begins with a 1-byte sample-precision, then big-endian uint16
 * height and width.
 */
export function readJpegDimensions(jpeg: Uint8Array): JpegDimensions | null {
	if (jpeg.length < 4 || jpeg[0] !== MARKER_PREFIX || jpeg[1] !== SOI) { return null; }

	let i = 2;
	while (i + 1 < jpeg.length) {
		if (jpeg[i] !== MARKER_PREFIX) { return null; }
		while (i < jpeg.length && jpeg[i] === MARKER_PREFIX) { i++; }  // skip fill bytes
		if (i >= jpeg.length) { return null; }
		const marker = jpeg[i++];

		if (isStandaloneMarker(marker)) { continue; }
		if (i + 1 >= jpeg.length) { return null; }

		if (isSofMarker(marker)) {
			if (i + 6 >= jpeg.length) { return null; }
			const height = (jpeg[i + 3] << 8) | jpeg[i + 4];
			const width = (jpeg[i + 5] << 8) | jpeg[i + 6];
			return { width, height };
		}

		// Start-of-Scan: entropy-coded data follows; no SOF will appear after.
		if (marker === SOS) { return null; }

		i += (jpeg[i] << 8) | jpeg[i + 1];
	}
	return null;
}

// ── CDR (sensor_msgs/CompressedImage) ──────────────────────────────────

/**
 * Layout (after the 4-byte CDR header):
 *   int32   Header.stamp.sec
 *   uint32  Header.stamp.nanosec
 *   string  Header.frame_id    (uint32 length, then UTF-8 bytes incl. NUL)
 *   string  format             (aligned to 4 bytes)
 *   uint8[] data               (aligned to 4 bytes) — the JPEG payload
 */
function decodeCompressedImage(data: Uint8Array): Uint8Array | null {
	if (data.length < CDR_HEADER_BYTES + 12) { return null; }
	const littleEndian = data[1] === 0x01;
	const view = new DataView(
		data.buffer, data.byteOffset + CDR_HEADER_BYTES, data.length - CDR_HEADER_BYTES,
	);

	let pos = 0;
	pos = skipFixed(pos, 4, view.byteLength);        // sec
	pos = skipFixed(pos, 4, view.byteLength);        // nanosec
	pos = skipString(view, pos, littleEndian);       // frame_id
	pos = skipString(view, pos, littleEndian);       // format
	if (pos < 0) { return null; }

	pos = align4(pos);
	if (pos + 4 > view.byteLength) { return null; }
	const dataLen = view.getUint32(pos, littleEndian);
	pos += 4;
	if (pos + dataLen > view.byteLength) { return null; }

	return new Uint8Array(view.buffer, view.byteOffset + pos, dataLen);
}

function skipFixed(pos: number, bytes: number, max: number): number {
	if (pos < 0) { return -1; }
	const aligned = align4(pos);
	return aligned + bytes <= max ? aligned + bytes : -1;
}

function skipString(view: DataView, pos: number, littleEndian: boolean): number {
	if (pos < 0) { return -1; }
	const aligned = align4(pos);
	if (aligned + 4 > view.byteLength) { return -1; }
	const len = view.getUint32(aligned, littleEndian);
	const next = aligned + 4 + len;
	return next <= view.byteLength ? next : -1;
}

function align4(pos: number): number {
	return (pos + 3) & ~3;
}

// ── JPEG marker helpers ────────────────────────────────────────────────

function hasSoiEoi(buf: Uint8Array): boolean {
	const n = buf.length;
	return n >= 4
		&& buf[0] === MARKER_PREFIX && buf[1] === SOI
		&& buf[n - 2] === MARKER_PREFIX && buf[n - 1] === EOI;
}

function scanForJpeg(data: Uint8Array): Uint8Array | null {
	for (let i = 0; i + 1 < data.length; i++) {
		if (data[i] !== MARKER_PREFIX || data[i + 1] !== SOI) { continue; }
		for (let j = i + 2; j + 1 < data.length; j++) {
			if (data[j] === MARKER_PREFIX && data[j + 1] === EOI) {
				return data.subarray(i, j + 2);
			}
		}
		return null;
	}
	return null;
}

function isStandaloneMarker(marker: number): boolean {
	// SOI, EOI, and the eight RSTn markers carry no length / no payload.
	return marker === SOI || marker === EOI || (marker >= 0xd0 && marker <= 0xd7);
}

function isSofMarker(marker: number): boolean {
	// SOF0..SOF15, excluding DHT (0xc4), JPG (0xc8), DAC (0xcc).
	return (marker >= 0xc0 && marker <= 0xc3)
		|| (marker >= 0xc5 && marker <= 0xc7)
		|| (marker >= 0xc9 && marker <= 0xcb)
		|| (marker >= 0xcd && marker <= 0xcf);
}
