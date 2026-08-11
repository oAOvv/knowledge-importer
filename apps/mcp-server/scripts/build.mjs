import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await build({
    entryPoints: [path.join(directory, "src", "server.ts")],
    outfile: path.join(directory, "dist", "server.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    banner: {
        js: "#!/usr/bin/env node"
    },
    sourcemap: true
});
