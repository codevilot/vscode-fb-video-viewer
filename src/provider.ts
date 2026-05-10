import * as vscode from "vscode";
import { parseFb, ParseResult, FrameMeta } from "./parser";
import { extractJpeg, readJpegDimensions } from "./jpeg";
import { renderWebviewHtml } from "./html";
import {
	FrameRecord,
	HostToWebview,
	WebviewToHost,
} from "./protocol";

export class FbVideoViewerProvider implements vscode.CustomReadonlyEditorProvider<FbDocument> {
	static readonly viewType = "fbVideoViewer.viewer";

	constructor(private readonly extensionUri: vscode.Uri) {}

	async openCustomDocument(uri: vscode.Uri): Promise<FbDocument> {
		const data = await vscode.workspace.fs.readFile(uri);
		const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
		return new FbDocument(uri, buf, parseFb(buf));
	}

	resolveCustomEditor(doc: FbDocument, panel: vscode.WebviewPanel): void {
		panel.webview.options = {
			enableScripts: true,
			localResourceRoots: [this.extensionUri],
		};
		panel.webview.html = renderWebviewHtml(panel.webview, this.extensionUri);
		panel.webview.onDidReceiveMessage((msg: WebviewToHost) => {
			respondTo(doc, panel.webview, msg);
		});
	}
}

export class FbDocument implements vscode.CustomDocument {
	constructor(
		readonly uri: vscode.Uri,
		readonly buffer: Uint8Array,
		readonly parse: ParseResult,
	) {}

	get frames(): readonly FrameMeta[] {
		return this.parse.ok ? this.parse.frames : EMPTY_FRAMES;
	}

	dispose(): void {
		// Buffer becomes eligible for GC once the document is dropped.
	}
}

const EMPTY_FRAMES: readonly FrameMeta[] = [];

function respondTo(doc: FbDocument, webview: vscode.Webview, msg: WebviewToHost): void {
	switch (msg.type) {
		case "ready":
			webview.postMessage(buildInit(doc));
			return;
		case "requestFrame":
			webview.postMessage(buildFrame(doc, msg.index));
			return;
	}
}

function buildInit(doc: FbDocument): HostToWebview {
	const records: FrameRecord[] = doc.frames.map(toRecord);
	return {
		type: "init",
		fileName: basename(doc.uri.path),
		fileSize: doc.buffer.byteLength,
		strategy: doc.parse.ok ? doc.parse.strategy : undefined,
		parseError: doc.parse.ok ? undefined : doc.parse.error,
		frames: records,
	};
}

function buildFrame(doc: FbDocument, index: number): HostToWebview {
	const frame = doc.frames[index];
	if (!frame) {
		return { type: "frame", ok: false, index, error: "frame index out of range" };
	}
	const slice = doc.buffer.subarray(frame.dataStart, frame.dataStart + frame.dataLength);
	const jpeg = extractJpeg(slice, frame.msgType);
	if (!jpeg) {
		return { type: "frame", ok: false, index, error: "no JPEG in payload" };
	}
	const dims = readJpegDimensions(jpeg);
	return {
		type: "frame",
		ok: true,
		index,
		dataUrl: `data:image/jpeg;base64,${Buffer.from(jpeg).toString("base64")}`,
		byteLength: jpeg.byteLength,
		width: dims?.width,
		height: dims?.height,
	};
}

function toRecord(f: FrameMeta): FrameRecord {
	return {
		index: f.index,
		timestampNs: f.timestampNs.toString(),
		topic: f.topic,
		msgType: f.msgType,
		dataLength: f.dataLength,
	};
}

function basename(path: string): string {
	const i = path.lastIndexOf("/");
	return i < 0 ? path : path.substring(i + 1);
}
