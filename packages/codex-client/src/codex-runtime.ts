import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export const KNOWLEDGE_PERMISSION_PROFILE = "knowledge_importer_read";

export interface CodexLaunch {
    command: string;
    args: string[];
    env: NodeJS.ProcessEnv;
    source: "configured" | "local-package" | "path";
}

export type CodexLaunchSummary = Omit<CodexLaunch, "env">;

const NATIVE_CODEX_TARGETS: Record<string, {
    packageName: string;
    targetTriple: string;
}> = {
    "darwin-arm64": {
        packageName: "codex-darwin-arm64",
        targetTriple: "aarch64-apple-darwin"
    },
    "darwin-x64": {
        packageName: "codex-darwin-x64",
        targetTriple: "x86_64-apple-darwin"
    },
    "linux-arm64": {
        packageName: "codex-linux-arm64",
        targetTriple: "aarch64-unknown-linux-musl"
    },
    "linux-x64": {
        packageName: "codex-linux-x64",
        targetTriple: "x86_64-unknown-linux-musl"
    },
    "win32-arm64": {
        packageName: "codex-win32-arm64",
        targetTriple: "aarch64-pc-windows-msvc"
    },
    "win32-x64": {
        packageName: "codex-win32-x64",
        targetTriple: "x86_64-pc-windows-msvc"
    }
};

const BLOCKED_CODEX_ENVIRONMENT_KEYS = new Set([
    "AZURE_OPENAI_API_KEY",
    "AZURE_OPENAI_DEPLOYMENT",
    "AZURE_OPENAI_ENDPOINT",
    "CODEX_API_KEY",
    "CODEX_HOME",
    "KNOWLEDGE_CODEX_PATH",
    "OPENAI_API_BASE",
    "OPENAI_API_KEY",
    "OPENAI_API_KEY_FILE",
    "OPENAI_BASE_URL",
    "OPENAI_ORG_ID",
    "OPENAI_PROJECT_ID"
]);

export function sanitizeCodexEnvironment(
    environment: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
    return Object.fromEntries(
        Object.entries(environment).filter(([key]) => (
            !BLOCKED_CODEX_ENVIRONMENT_KEYS.has(
                key.toLocaleUpperCase("en-US")
            )
        ))
    );
}

function localPackageCandidates(): string[] {
    const electronProcess = process as NodeJS.Process & {
        defaultApp?: boolean;
        resourcesPath?: string;
    };
    const electronResourcesPath = electronProcess.resourcesPath;
    const packagedCandidates = electronResourcesPath
        ? [
            path.join(
                electronResourcesPath,
                "app.asar.unpacked",
                "node_modules",
                "@openai",
                "codex",
                "bin",
                "codex.js"
            ),
            path.join(
                electronResourcesPath,
                "node_modules",
                "@openai",
                "codex",
                "bin",
                "codex.js"
            )
        ]
        : [];
    const developmentCandidates = [
        path.join(process.cwd(), "node_modules", "@openai", "codex", "bin", "codex.js"),
        path.join(process.cwd(), "..", "..", "node_modules", "@openai", "codex", "bin", "codex.js")
    ];
    const packagedElectron = Boolean(
        process.versions.electron &&
        !electronProcess.defaultApp
    );
    const candidates = packagedElectron
        ? packagedCandidates
        : [
            ...packagedCandidates,
            ...developmentCandidates
        ];
    return [...new Set(candidates.map((candidate) => path.resolve(candidate)))];
}

export function nativeCodexExecutableForScript(
    scriptPath: string,
    platform = process.platform,
    architecture = process.arch
): string | undefined {
    const target = NATIVE_CODEX_TARGETS[`${platform}-${architecture}`];
    if (!target) {
        return undefined;
    }
    return path.resolve(
        path.dirname(scriptPath),
        "..",
        "..",
        target.packageName,
        "vendor",
        target.targetTriple,
        "bin",
        platform === "win32" ? "codex.exe" : "codex"
    );
}

function isPackagedElectronRuntime(): boolean {
    const electronProcess = process as NodeJS.Process & {
        defaultApp?: boolean;
    };
    return Boolean(
        process.versions.electron &&
        !electronProcess.defaultApp
    );
}

function permissionProfileArgs(): string[] {
    return [
        "-c",
        `default_permissions="${KNOWLEDGE_PERMISSION_PROFILE}"`,
        "-c",
        `permissions.${KNOWLEDGE_PERMISSION_PROFILE}={` +
            ` description = "Data-only analysis with local execution environments disabled.",` +
            ` filesystem = { ":root" = "deny", ":minimal" = "read" },` +
            ` network = { enabled = false }` +
        " }"
    ];
}

function launchEnvironment(codexHome?: string): NodeJS.ProcessEnv {
    const env = sanitizeCodexEnvironment(process.env);

    if (process.versions.electron) {
        env.ELECTRON_RUN_AS_NODE = "1";
    }
    if (codexHome) {
        mkdirSync(codexHome, { recursive: true });
        env.CODEX_HOME = codexHome;
    }

    return env;
}

function nodeScriptLaunch(
    scriptPath: string,
    source: CodexLaunch["source"],
    codexHome?: string
): CodexLaunch {
    const env = launchEnvironment(codexHome);

    return {
        command: process.execPath,
        args: [
            scriptPath,
            ...permissionProfileArgs(),
            "app-server"
        ],
        env,
        source
    };
}

export function resolveCodexLaunch(
    configuredPath?: string,
    codexHome?: string
): CodexLaunch {
    const requestedPath = configuredPath;

    if (requestedPath) {
        const resolved = path.resolve(requestedPath);
        if (!existsSync(resolved)) {
            throw new Error(`설정된 Codex 실행 파일이 없습니다: ${resolved}`);
        }

        if (resolved.endsWith(".js") || resolved.endsWith(".mjs") || resolved.endsWith(".cjs")) {
            return nodeScriptLaunch(
                resolved,
                "configured",
                codexHome
            );
        }

        return {
            command: resolved,
            args: [
                ...permissionProfileArgs(),
                "app-server"
            ],
            env: launchEnvironment(codexHome),
            source: "configured"
        };
    }

    const localCandidates = localPackageCandidates();
    const localNative = localCandidates
        .map((candidate) => nativeCodexExecutableForScript(candidate))
        .find((candidate): candidate is string => Boolean(
            candidate &&
            existsSync(candidate)
        ));
    if (localNative) {
        return {
            command: localNative,
            args: [
                ...permissionProfileArgs(),
                "app-server"
            ],
            env: launchEnvironment(codexHome),
            source: "local-package"
        };
    }

    const localPackage = localCandidates.find((candidate) => existsSync(candidate));
    if (localPackage) {
        return nodeScriptLaunch(
            localPackage,
            "local-package",
            codexHome
        );
    }

    if (isPackagedElectronRuntime()) {
        throw new Error(
            "패키지에 포함된 Codex runtime을 찾을 수 없습니다. " +
            "작업 디렉터리나 PATH의 실행 파일로 대체하지 않습니다."
        );
    }

    return {
        command: "codex",
        args: [
            ...permissionProfileArgs(),
            "app-server"
        ],
        env: launchEnvironment(codexHome),
        source: "path"
    };
}

export function spawnCodexAppServer(
    configuredPath?: string,
    codexHome?: string
): {
    process: ChildProcessWithoutNullStreams;
    launch: CodexLaunch;
} {
    const launch = resolveCodexLaunch(
        configuredPath,
        codexHome
    );
    const child = spawn(launch.command, launch.args, {
        env: launch.env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true
    });

    return {
        process: child,
        launch
    };
}
