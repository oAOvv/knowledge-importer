import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { context } from "esbuild";
import { createServer } from "vite";

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function watchElectronEntry(entry, outfile) {
    const buildContext = await context({
        entryPoints: [path.join(directory, entry)],
        outfile: path.join(directory, outfile),
        bundle: true,
        platform: "node",
        format: "cjs",
        target: "node24",
        sourcemap: true,
        external: [
            "@napi-rs/canvas",
            "electron"
        ]
    });
    await buildContext.watch();
    return buildContext;
}

const [mainContext, preloadContext] = await Promise.all([
    watchElectronEntry("main/index.ts", "dist/main/index.cjs"),
    watchElectronEntry("preload/index.ts", "dist/preload/index.cjs")
]);
const vite = await createServer({
    configFile: path.join(directory, "vite.config.ts")
});
await vite.listen();

const electron = spawn(electronPath, [directory], {
    env: {
        ...process.env,
        VITE_DEV_SERVER_URL: "http://127.0.0.1:5173"
    },
    stdio: "inherit",
    windowsHide: false
});

async function shutdown(exitCode = 0) {
    electron.kill();
    await Promise.all([
        mainContext.dispose(),
        preloadContext.dispose(),
        vite.close()
    ]);
    process.exit(exitCode);
}

electron.once("exit", (code) => {
    void shutdown(code ?? 0);
});
process.once("SIGINT", () => {
    void shutdown(0);
});
process.once("SIGTERM", () => {
    void shutdown(0);
});
