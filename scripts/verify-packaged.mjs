import { createHash } from "node:crypto";
import {
    access,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    stat,
    writeFile
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { extractFile } from "@electron/asar";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const workspace = process.cwd();
const unpacked = path.join(workspace, "release", "win-unpacked");
const installer = path.join(workspace, "release", "Knowledge Importer Setup 0.1.0.exe");
const wrapper = path.join(unpacked, "knowledge-mcp.cmd");
const resources = path.join(unpacked, "resources");
const appAsar = path.join(resources, "app.asar");
const bundledMcpServer = path.join(resources, "mcp-server.cjs");
const desktopPackagePath = path.join(
    workspace,
    "apps",
    "desktop",
    "package.json"
);
const installerInclude = path.join(
    workspace,
    "apps",
    "desktop",
    "resources",
    "installer.nsh"
);
const electronNodeRuntime = path.join(
    workspace,
    "node_modules",
    "electron",
    "dist",
    "electron.exe"
);
const packagedElectronRuntime = path.join(
    unpacked,
    "Knowledge Importer.exe"
);
const sourceMcpServer = path.join(
    workspace,
    "apps",
    "mcp-server",
    "dist",
    "server.cjs"
);
const requiredPaths = [
    installer,
    path.join(unpacked, "Knowledge Importer.exe"),
    wrapper,
    appAsar,
    bundledMcpServer,
    installerInclude,
    electronNodeRuntime,
    sourceMcpServer,
    path.join(
        resources,
        "app.asar.unpacked",
        "node_modules",
        "@openai",
        "codex",
        "bin",
        "codex.js"
    ),
    path.join(
        resources,
        "app.asar.unpacked",
        "node_modules",
        "@openai",
        "codex-win32-x64",
        "vendor",
        "x86_64-pc-windows-msvc",
        "bin",
        "codex.exe"
    ),
    path.join(
        resources,
        "app.asar.unpacked",
        "node_modules",
        "@napi-rs",
        "canvas-win32-x64-msvc",
        "skia.win32-x64-msvc.node"
    )
];

for (const requiredPath of requiredPaths) {
    await access(requiredPath);
}
const installerStats = await stat(installer);
if (!installerStats.isFile() || installerStats.size < 10 * 1024 * 1024) {
    throw new Error("Windows 설치 파일 크기가 비정상적입니다.");
}
const desktopPackage = JSON.parse(await readFile(desktopPackagePath, "utf8"));
if (desktopPackage.build?.nsis?.include !== "resources/installer.nsh") {
    throw new Error("NSIS 사용자 정의 설치 스크립트가 패키지 설정에 없습니다.");
}
const installerIncludeSource = await readFile(installerInclude, "utf8");
if (
    !installerIncludeSource.includes("!macro customInstall") ||
    !installerIncludeSource.includes(
        'StrCpy $launchLink "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"'
    )
) {
    throw new Error("NSIS 설치 후 직접 실행 보강이 없습니다.");
}

const hashFile = async (filePath) => createHash("sha256")
    .update(await readFile(filePath))
    .digest("hex");
const sourceMcpHash = await hashFile(sourceMcpServer);
const packagedMcpHash = await hashFile(bundledMcpServer);
if (sourceMcpHash !== packagedMcpHash) {
    throw new Error("소스와 패키지 MCP bundle hash가 다릅니다.");
}

const desktopDist = path.join(workspace, "apps", "desktop", "dist");
const listFilesRecursively = async (directory) => {
    const entries = await readdir(directory, {
        withFileTypes: true
    });
    const nested = await Promise.all(entries.map(async (entry) => {
        const entryPath = path.join(directory, entry.name);
        return entry.isDirectory()
            ? listFilesRecursively(entryPath)
            : [entryPath];
    }));
    return nested.flat();
};
const desktopDistFiles = await listFilesRecursively(desktopDist);
if (desktopDistFiles.length === 0) {
    throw new Error("Desktop production bundle이 비어 있습니다.");
}
for (const sourceFile of desktopDistFiles) {
    const relativePath = path.relative(desktopDist, sourceFile);
    const packagedFile = extractFile(
        appAsar,
        path.join("dist", relativePath)
    );
    const [sourceHash, packagedHash] = await Promise.all([
        hashFile(sourceFile),
        Promise.resolve(createHash("sha256")
            .update(packagedFile)
            .digest("hex"))
    ]);
    if (sourceHash !== packagedHash) {
        throw new Error(
            `소스와 패키지 Desktop bundle hash가 다릅니다: ${relativePath}`
        );
    }
}
const packagedPdfWorker = extractFile(
    appAsar,
    path.join(
        "node_modules",
        "pdfjs-dist",
        "legacy",
        "build",
        "pdf.worker.mjs"
    )
);
if (packagedPdfWorker.length < 1024 * 1024) {
    throw new Error("패키지의 PDF.js worker가 없거나 비정상적으로 작습니다.");
}
const desktopMainBundle = await readFile(
    path.join(desktopDist, "main", "index.cjs"),
    "utf8"
);
if (!desktopMainBundle.includes("pdfjs-dist/legacy/build/pdf.mjs")) {
    throw new Error("Desktop main bundle이 패키지 PDF.js 모듈을 참조하지 않습니다.");
}
const productionIndex = await readFile(
    path.join(desktopDist, "renderer", "index.html"),
    "utf8"
);
const requiredCspDirectives = [
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
];
for (const directive of requiredCspDirectives) {
    if (!productionIndex.includes(directive)) {
        throw new Error(`production CSP 지시어가 없습니다: ${directive}`);
    }
}
if (
    productionIndex.includes("__CONNECT_SOURCE__") ||
    /connect-src[^;]*(?:ws:|file:|127\.0\.0\.1)/i.test(productionIndex)
) {
    throw new Error("production CSP에 개발 또는 file 연결 source가 남아 있습니다.");
}

const verificationBase = "C:\\knowledge\\runtime-verification";
await mkdir(verificationBase, {
    recursive: true
});
const verificationRoot = await mkdtemp(
    path.join(verificationBase, "packaged-mcp-")
);
const project = path.join(verificationRoot, "공통");
await Promise.all([
    mkdir(path.join(project, "source"), {
        recursive: true
    }),
    mkdir(path.join(project, "document"), {
        recursive: true
    })
]);
await writeFile(
    path.join(project, "source", "메모.txt"),
    "synthetic package verification",
    "utf8"
);
await writeFile(
    path.join(project, "document", "메모.md"),
    [
        "---",
        "title: 패키지 합성 메모",
        "document_type: 테스트",
        "source: ../source/메모.txt",
        "tags:",
        "  - packaged",
        "---",
        "",
        "# 패키지 합성 메모",
        "",
        "패키지 MCP 검색 키워드"
    ].join("\n"),
    "utf8"
);
await writeFile(
    path.join(project, "document", "관련.md"),
    [
        "---",
        "title: 패키지 관련 문서",
        "tags:",
        "  - packaged",
        "---",
        "",
        "# 패키지 관련 문서",
        "",
        "합성 메모와 관련된 내용"
    ].join("\n"),
    "utf8"
);

const expectedTools = [
    "check_source_exists",
    "find_related_notes",
    "get_note_metadata",
    "list_notes",
    "list_projects",
    "read_note",
    "search_by_tag",
    "search_notes"
];
const calls = [
    ["list_projects", {}],
    ["list_notes", { project: "공통" }],
    ["search_notes", { query: "검색 키워드" }],
    ["read_note", { relativePath: "공통/document/메모.md" }],
    ["get_note_metadata", { relativePath: "공통/document/메모.md" }],
    ["search_by_tag", { tag: "packaged" }],
    ["find_related_notes", { relativePath: "공통/document/메모.md" }],
    ["check_source_exists", { relativePath: "공통/document/메모.md" }]
];

const verifyRuntime = async ({ command, env, name }) => {
    const client = new Client({
        name: `knowledge-packaged-verifier-${name}`,
        version: "0.1.0"
    });
    const transport = new StdioClientTransport({
        command,
        args: [
            bundledMcpServer,
            "--root",
            verificationRoot
        ],
        cwd: unpacked,
        env,
        stderr: "pipe"
    });

    try {
        await client.connect(transport);
        const tools = await client.listTools();
        const actualTools = tools.tools.map((tool) => tool.name).sort();
        if (JSON.stringify(actualTools) !== JSON.stringify(expectedTools)) {
            throw new Error(`패키지 MCP 도구가 예상과 다릅니다: ${actualTools.join(", ")}`);
        }
        const results = [];
        for (const [toolName, args] of calls) {
            const result = await client.callTool({
                name: toolName,
                arguments: args
            });
            if (result.isError || result.content.length === 0) {
                throw new Error(`패키지 MCP ${toolName} 호출이 실패했습니다.`);
            }
            results.push(result);
        }
        return {
            callsVerified: results.length,
            toolCount: tools.tools.length
        };
    } finally {
        await client.close();
    }
};

try {
    const nodeRuntime = await verifyRuntime({
        command: process.execPath,
        env: process.env,
        name: "node"
    });
    const electronRuntime = await verifyRuntime({
        command: electronNodeRuntime,
        env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: "1"
        },
        name: "electron-node"
    });
    const packagedElectronRuntimeResult = await verifyRuntime({
        command: packagedElectronRuntime,
        env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: "1"
        },
        name: "packaged-electron-node"
    });
    process.stdout.write(`${JSON.stringify({
        installerBytes: installerStats.size,
        mcpToolCount: nodeRuntime.toolCount,
        mcpCallsVerified: nodeRuntime.callsVerified,
        electronNodeMcpToolCount: electronRuntime.toolCount,
        electronNodeMcpCallsVerified: electronRuntime.callsVerified,
        packagedElectronNodeMcpToolCount:
            packagedElectronRuntimeResult.toolCount,
        packagedElectronNodeMcpCallsVerified:
            packagedElectronRuntimeResult.callsVerified,
        desktopBundleFilesVerified: desktopDistFiles.length,
        pdfWorkerBytes: packagedPdfWorker.length,
        bundleSha256: packagedMcpHash.toUpperCase()
    }, null, 2)}\n`);
} finally {
    const resolvedVerification = path.resolve(verificationRoot);
    const resolvedBase = path.resolve(verificationBase);
    if (
        resolvedVerification !== resolvedBase &&
        resolvedVerification.startsWith(`${resolvedBase}${path.sep}`)
    ) {
        await rm(resolvedVerification, {
            recursive: true,
            force: true
        });
    }
}
