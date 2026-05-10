// Render the static HTML shell for the webview. The interactive logic lives
// in src/webview/main.ts and is loaded as an external bundled script with a
// per-render CSP nonce.

import * as crypto from "node:crypto";
import * as vscode from "vscode";

export function renderWebviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
	const nonce = crypto.randomBytes(16).toString("base64");
	const scriptUri = webview.asWebviewUri(
		vscode.Uri.joinPath(extensionUri, "dist", "webview.js"),
	);
	const csp = [
		`default-src 'none'`,
		`img-src ${webview.cspSource} data:`,
		`style-src ${webview.cspSource} 'unsafe-inline'`,
		`script-src 'nonce-${nonce}'`,
	].join("; ");

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<title>FB Video Viewer</title>
<style>${STYLES}</style>
</head>
<body>
${BODY}
<script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
}

const STYLES = `
*, *::before, *::after { box-sizing: border-box; }

html, body {
	height: 100%;
	margin: 0;
	padding: 0;
	font-family: var(--vscode-font-family);
	color: var(--vscode-foreground);
	background: var(--vscode-editor-background);
	font-size: 13px;
	letter-spacing: -0.01em;
}
body { display: flex; flex-direction: column; overflow: hidden; }

/* ─── header ─── */
.app-header {
	display: flex; align-items: center; gap: 14px;
	padding: 18px 24px 14px 24px;
	flex-wrap: wrap;
}
.app-header .filename {
	font-size: 17px;
	font-weight: 700;
	letter-spacing: -0.02em;
	max-width: 60%;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.badges { display: flex; gap: 6px; flex-wrap: wrap; }
.badge {
	display: inline-flex; align-items: center;
	height: 24px;
	padding: 4px 10px;
	border-radius: 999px;
	background: var(--vscode-badge-background, rgba(127, 127, 127, 0.15));
	color: var(--vscode-badge-foreground, var(--vscode-foreground));
	font-size: 11px;
	font-weight: 600;
	font-variant-numeric: tabular-nums;
}
.badge:empty { display: none; }
.badge-error {
	background: color-mix(in srgb, var(--vscode-errorForeground) 18%, transparent);
	color: var(--vscode-errorForeground);
}

/* ─── main grid ─── */
main {
	flex: 1; min-height: 0;
	display: grid;
	grid-template-columns: minmax(0, 1fr) 320px;
	gap: 16px;
	padding: 4px 24px 16px 24px;
}

.stage {
	position: relative;
	display: flex; align-items: center; justify-content: center;
	background: var(--vscode-editorWidget-background, rgba(127, 127, 127, 0.06));
	border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.2));
	border-radius: 16px;
	overflow: hidden;
	min-height: 0;
}
.stage img {
	max-width: 100%; max-height: 100%;
	display: block;
	border-radius: 6px;
	transition: opacity 120ms ease;
}
.stage img.loading { opacity: 0.4; }
.stage img[hidden] { display: none; }

.placeholder {
	text-align: center;
	padding: 32px;
	color: var(--vscode-descriptionForeground);
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 6px;
}
.placeholder[hidden] { display: none; }
.placeholder .ph-title {
	font-size: 15px;
	font-weight: 600;
	color: var(--vscode-foreground);
	letter-spacing: -0.01em;
}
.placeholder .ph-sub { font-size: 12px; }

.spinner {
	width: 36px;
	height: 36px;
	margin-bottom: 10px;
	border-radius: 50%;
	border: 3px solid color-mix(in srgb, currentColor 12%, transparent);
	border-top-color: var(--vscode-button-background);
	animation: fb-spin 0.8s linear infinite;
}
@keyframes fb-spin {
	to { transform: rotate(360deg); }
}

/* ─── meta sidebar ─── */
.meta-card {
	background: var(--vscode-editorWidget-background, rgba(127, 127, 127, 0.06));
	border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.2));
	border-radius: 16px;
	padding: 18px 20px;
	overflow: auto;
	min-height: 0;
}
.meta-card h3 {
	margin: 0 0 14px 0;
	font-size: 11px;
	font-weight: 700;
	text-transform: uppercase;
	letter-spacing: 0.06em;
	color: var(--vscode-descriptionForeground);
}
.meta-row {
	display: flex; flex-direction: column;
	gap: 4px;
	padding: 12px 0;
	border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent);
}
.meta-row:first-of-type { border-top: none; padding-top: 4px; }
.meta-row .k {
	font-size: 10px;
	font-weight: 600;
	text-transform: uppercase;
	letter-spacing: 0.05em;
	color: var(--vscode-descriptionForeground);
}
.meta-row .v {
	font-family: var(--vscode-editor-font-family);
	font-size: 12px;
	font-variant-numeric: tabular-nums;
	word-break: break-all;
	line-height: 1.45;
}

/* ─── controls ─── */
.controls {
	padding: 16px 24px 22px 24px;
	display: flex; flex-direction: column; gap: 10px;
	border-top: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.15));
}
.controls-row { display: flex; align-items: center; gap: 16px; }

.play-btn {
	width: 44px; height: 44px;
	flex: 0 0 44px;
	border: none;
	border-radius: 999px;
	background: var(--vscode-button-background);
	color: var(--vscode-button-foreground);
	cursor: pointer;
	display: inline-flex; align-items: center; justify-content: center;
	transition: transform 120ms ease, background 150ms ease, opacity 150ms ease;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
}
.play-btn:hover:not(:disabled) {
	background: var(--vscode-button-hoverBackground);
	transform: translateY(-1px);
}
.play-btn:active:not(:disabled) { transform: scale(0.94); }
.play-btn:disabled { opacity: 0.35; cursor: default; box-shadow: none; }
.play-btn svg { width: 18px; height: 18px; fill: currentColor; display: block; }

.slider {
	flex: 1;
	-webkit-appearance: none; appearance: none;
	height: 4px;
	background: linear-gradient(to right,
		var(--vscode-button-background) var(--progress, 0%),
		color-mix(in srgb, var(--vscode-foreground) 12%, transparent) var(--progress, 0%));
	border-radius: 999px;
	cursor: pointer;
	outline: none;
	transition: height 120ms ease;
}
.slider:hover:not(:disabled) { height: 6px; }
.slider::-webkit-slider-thumb {
	-webkit-appearance: none;
	width: 16px; height: 16px;
	border-radius: 50%;
	background: var(--vscode-button-background);
	cursor: pointer;
	border: 3px solid var(--vscode-editor-background);
	box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
	transition: transform 100ms ease;
}
.slider::-webkit-slider-thumb:hover { transform: scale(1.15); }
.slider:disabled { opacity: 0.4; cursor: default; }
.slider:disabled::-webkit-slider-thumb { display: none; }

.tag-row {
	display: flex; align-items: baseline; gap: 14px;
	padding-left: 60px;
	font-variant-numeric: tabular-nums;
}
.tag-frame { font-size: 13px; font-weight: 700; letter-spacing: -0.01em; }
.tag-frame .total {
	color: var(--vscode-descriptionForeground);
	font-weight: 500;
	margin-left: 4px;
}
.tag-ts {
	font-family: var(--vscode-editor-font-family);
	font-size: 11px;
	color: var(--vscode-descriptionForeground);
	flex: 1;
	text-align: right;
}

/* ─── scrollbar (subtle) ─── */
.meta-card::-webkit-scrollbar { width: 6px; }
.meta-card::-webkit-scrollbar-thumb {
	background: color-mix(in srgb, currentColor 18%, transparent);
	border-radius: 3px;
}
`;

const BODY = `
<header class="app-header">
	<span class="filename" id="fileName">—</span>
	<div class="badges">
		<span class="badge" id="fileSize"></span>
		<span class="badge" id="frameCount"></span>
		<span class="badge" id="duration"></span>
		<span class="badge" id="strategy"></span>
		<span class="badge badge-error" id="parseError"></span>
	</div>
</header>
<main>
	<div class="stage">
		<img id="frameImg" alt="frame" hidden />
		<div class="placeholder" id="placeholder">
			<div class="spinner"></div>
			<span class="ph-title">Loading…</span>
			<span class="ph-sub">Reading FlatBuffer messages</span>
		</div>
	</div>
	<aside class="meta-card">
		<h3>Frame metadata</h3>
		<div id="meta"></div>
	</aside>
</main>
<footer class="controls">
	<div class="controls-row">
		<button class="play-btn" id="playBtn" disabled aria-label="Play">
			<svg viewBox="0 0 24 24"><path id="playPath" d="M8 5v14l11-7z"/></svg>
		</button>
		<input type="range" class="slider" id="slider" min="0" max="0" value="0" disabled />
	</div>
	<div class="tag-row">
		<span class="tag-frame" id="frameInfo">— <span class="total">/ —</span></span>
		<span class="tag-ts" id="tsLabel"></span>
	</div>
</footer>
`;
