import * as vscode from "vscode";
import { FbVideoViewerProvider } from "./provider";

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.window.registerCustomEditorProvider(
			FbVideoViewerProvider.viewType,
			new FbVideoViewerProvider(context.extensionUri),
			{
				supportsMultipleEditorsPerDocument: false,
				webviewOptions: { retainContextWhenHidden: true },
			},
		),
	);
}

export function deactivate(): void {}
