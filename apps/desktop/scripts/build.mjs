import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function buildElectronEntry(entry, outfile, additionalExternals = []) {
    await esbuild({
        entryPoints: [path.join(directory, entry)],
        outfile: path.join(directory, outfile),
        bundle: true,
        platform: "node",
        format: "cjs",
        target: "node24",
        sourcemap: true,
        external: [
            "@napi-rs/canvas",
            "electron",
            "pdfjs-dist",
            ...additionalExternals
        ]
    });
}

await Promise.all([
    buildElectronEntry("main/index.ts", "dist/main/index.cjs"),
    buildElectronEntry(
        "main/html-parser-worker.ts",
        "dist/main/html-parser-worker.cjs",
        ["jsdom"]
    ),
    buildElectronEntry("preload/index.ts", "dist/preload/index.cjs"),
    viteBuild({
        configFile: path.join(directory, "vite.config.ts")
    })
]);
