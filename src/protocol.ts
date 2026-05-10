// Wire protocol between the extension host and the webview.
// Both sides import this module; mismatched shapes are a compile error.

export interface FrameRecord {
	readonly index: number;
	/** bigint serialized to string — JS number can't hold full ns precision. */
	readonly timestampNs: string;
	readonly topic: string;
	readonly msgType: string;
	readonly dataLength: number;
}

export interface InitMessage {
	readonly type: "init";
	readonly fileName: string;
	readonly fileSize: number;
	readonly strategy?: string;
	readonly parseError?: string;
	readonly frames: ReadonlyArray<FrameRecord>;
}

export type FrameMessage =
	| {
		readonly type: "frame";
		readonly ok: true;
		readonly index: number;
		readonly dataUrl: string;
		readonly byteLength: number;
		readonly width?: number;
		readonly height?: number;
	}
	| {
		readonly type: "frame";
		readonly ok: false;
		readonly index: number;
		readonly error: string;
	};

export type HostToWebview = InitMessage | FrameMessage;

export type WebviewToHost =
	| { readonly type: "ready" }
	| { readonly type: "requestFrame"; readonly index: number };
