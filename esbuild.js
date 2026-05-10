const esbuild = require("esbuild");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

const problemMatcher = {
	name: "esbuild-problem-matcher",
	setup(build) {
		build.onStart(() => console.log("[watch] build started"));
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`);
				if (location) {
					console.error(`    ${location.file}:${location.line}:${location.column}:`);
				}
			});
			console.log("[watch] build finished");
		});
	},
};

const shared = {
	bundle: true,
	minify: production,
	sourcemap: !production,
	sourcesContent: false,
	logLevel: "silent",
	plugins: [problemMatcher],
};

async function main() {
	const extension = await esbuild.context({
		...shared,
		entryPoints: ["src/extension.ts"],
		platform: "node",
		format: "cjs",
		external: ["vscode"],
		outfile: "dist/extension.js",
	});

	const webview = await esbuild.context({
		...shared,
		entryPoints: ["src/webview/main.ts"],
		platform: "browser",
		format: "iife",
		outfile: "dist/webview.js",
	});

	const contexts = [extension, webview];

	if (watch) {
		await Promise.all(contexts.map((c) => c.watch()));
		return;
	}

	await Promise.all(contexts.map((c) => c.rebuild()));
	await Promise.all(contexts.map((c) => c.dispose()));
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
