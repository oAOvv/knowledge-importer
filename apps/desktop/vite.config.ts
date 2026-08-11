import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const directory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    base: "./",
    root: path.join(directory, "renderer"),
    plugins: [
        react(),
        {
            name: "knowledge-renderer-csp",
            transformIndexHtml: {
                order: "pre",
                handler(html, context) {
                    const connectSource = context.server
                        ? "connect-src 'self' ws://127.0.0.1:5173"
                        : "connect-src 'self'";
                    return html.replace("__CONNECT_SOURCE__", connectSource);
                }
            }
        }
    ],
    server: {
        host: "127.0.0.1",
        port: 5173,
        strictPort: true
    },
    build: {
        outDir: path.join(directory, "dist", "renderer"),
        emptyOutDir: true
    }
});
