import {
    describe,
    expect,
    it
} from "vitest";
import {
    nativeCodexExecutableForScript,
    sanitizeCodexEnvironment
} from "./codex-runtime";

describe("Codex launch environment", () => {
    it("removes API credentials, custom endpoints and inherited Codex home", () => {
        const sanitized = sanitizeCodexEnvironment({
            PATH: "C:\\Windows\\System32",
            OPENAI_API_KEY: "must-not-leak",
            OpenAI_Base_Url: "https://untrusted.example",
            AZURE_OPENAI_API_KEY: "must-not-leak",
            CODEX_API_KEY: "must-not-leak",
            CODEX_HOME: "C:\\Users\\user\\.codex",
            KNOWLEDGE_CODEX_PATH: "C:\\untrusted\\codex.exe"
        });

        expect(sanitized).toEqual({
            PATH: "C:\\Windows\\System32"
        });
    });

    it("resolves the bundled Windows native binary beside the JavaScript launcher", () => {
        const executable = nativeCodexExecutableForScript(
            "C:\\app\\resources\\app.asar.unpacked\\node_modules\\@openai\\codex\\bin\\codex.js",
            "win32",
            "x64"
        );

        expect(executable).toBe(
            "C:\\app\\resources\\app.asar.unpacked\\node_modules\\@openai\\codex-win32-x64\\" +
            "vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe"
        );
    });
});
