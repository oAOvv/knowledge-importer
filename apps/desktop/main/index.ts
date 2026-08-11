import { constants } from "node:fs";
import {
    access,
    mkdir,
    readFile,
    realpath,
    stat
} from "node:fs/promises";
import path from "node:path";
import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    shell
} from "electron";
import { z } from "zod";
import { AppServerClient } from "@knowledge/codex-client";
import {
    analysisWorkspacePath,
    assertRealPathInside,
    assertSelectableProjectPath,
    DEFAULT_KNOWLEDGE_ROOT,
    ensureDirectoryInside,
    ImportHistoryStore,
    ImportService,
    listProjectPaths
} from "@knowledge/core";
import {
    IMPORT_MODES,
    MARKDOWN_CONFLICT_POLICIES,
    SOURCE_CONFLICT_POLICIES,
    SUPPORTED_EXTENSIONS,
    type FileCandidate,
    type ImportRequest,
    type KnowledgeSettings,
    type PublicUrlImportRequest
} from "@knowledge/shared";
import { extractHtmlInUtilityProcess } from "./html-extractor";
import {
    assertExtractionPreviewPath,
    assertMarkdownPreviewPath,
    assertOpenableKnowledgePath
} from "./path-policy";
import {
    loadKnowledgeSettings,
    saveKnowledgeSettings
} from "./settings-store";
import { selectRetrySource } from "./history-retry";

const importRequestSchema = z.object({
    batchId: z.string().min(1).max(100),
    sourcePaths: z.array(z.string().min(1).max(32_767)).min(1).max(500),
    projectPath: z.string().min(1).max(32_767),
    mode: z.enum(IMPORT_MODES),
    aiConsent: z.boolean().optional(),
    sourceConflictPolicy: z.enum(SOURCE_CONFLICT_POLICIES),
    markdownConflictPolicy: z.enum(MARKDOWN_CONFLICT_POLICIES),
    forceReanalyze: z.boolean().optional(),
    retryOfJobId: z.string().min(1).max(100).optional(),
    retryCount: z.number().int().min(0).optional()
});
const publicUrlImportRequestSchema = z.object({
    batchId: z.string().min(1).max(100),
    urls: z.array(z.string().trim().min(1).max(4_096)).min(1).max(50),
    projectPath: z.string().min(1).max(32_767),
    mode: z.enum(IMPORT_MODES),
    aiConsent: z.boolean().optional(),
    sourceConflictPolicy: z.enum(SOURCE_CONFLICT_POLICIES),
    markdownConflictPolicy: z.enum(MARKDOWN_CONFLICT_POLICIES),
    forceReanalyze: z.boolean().optional(),
    retryOfJobId: z.string().min(1).max(100).optional(),
    retryCount: z.number().int().min(0).optional()
});
const pathsSchema = z.array(z.string().min(1).max(32_767)).max(500);
const historyRetrySchema = z.object({
    batchId: z.string().min(1).max(100),
    jobIds: z.array(z.string().min(1).max(100)).min(1).max(50),
    aiConsent: z.boolean().optional(),
    sourceConflictPolicy: z.enum(SOURCE_CONFLICT_POLICIES),
    markdownConflictPolicy: z.enum(MARKDOWN_CONFLICT_POLICIES)
});

let mainWindow: BrowserWindow | undefined;
let historyStore: ImportHistoryStore | undefined;
let settings: KnowledgeSettings = {
    knowledgeRoot: DEFAULT_KNOWLEDGE_ROOT
};
let codexClient: AppServerClient;
let codexHome: string;
const activeImports = new Map<string, AbortController>();

function settingsPath(): string {
    return path.join(app.getPath("userData"), "settings.json");
}

async function loadSettings(): Promise<void> {
    settings = await loadKnowledgeSettings(settingsPath());
}

async function saveSettings(nextSettings: KnowledgeSettings): Promise<void> {
    await saveKnowledgeSettings(settingsPath(), nextSettings);
    settings = nextSettings;
}

async function inspectFiles(filePaths: string[]): Promise<FileCandidate[]> {
    const candidates: FileCandidate[] = [];

    for (const filePath of filePaths) {
        const fileStats = await stat(filePath);
        if (!fileStats.isFile()) {
            continue;
        }
        const extension = path.extname(filePath).toLocaleLowerCase("en-US");
        candidates.push({
            path: filePath,
            name: path.basename(filePath),
            extension,
            size: fileStats.size,
            supported: SUPPORTED_EXTENSIONS.includes(extension as typeof SUPPORTED_EXTENSIONS[number])
        });
    }

    return candidates;
}

async function pathExists(filePath: string): Promise<boolean> {
    try {
        await access(filePath);
        return true;
    } catch {
        return false;
    }
}

async function openHttpsExternal(rawUrl: string): Promise<void> {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") {
        throw new Error(`HTTPS 외부 주소만 열 수 있습니다: ${url.protocol}`);
    }
    await shell.openExternal(url.toString());
}

function requireHistoryStore(): ImportHistoryStore {
    if (!historyStore) {
        throw new Error("작업 이력 데이터베이스가 준비되지 않았습니다.");
    }
    return historyStore;
}

function projectCodexClient(permissionRoot: string): AppServerClient {
    return new AppServerClient({
        clientVersion: app.getVersion(),
        codexHome,
        permissionRoot
    });
}

function normalizeImportRequest(input: unknown): ImportRequest {
    const parsed = importRequestSchema.parse(input);
    return {
        batchId: parsed.batchId,
        sourcePaths: parsed.sourcePaths,
        projectPath: parsed.projectPath,
        mode: parsed.mode,
        ...(parsed.aiConsent !== undefined
            ? { aiConsent: parsed.aiConsent }
            : {}),
        sourceConflictPolicy: parsed.sourceConflictPolicy,
        markdownConflictPolicy: parsed.markdownConflictPolicy,
        ...(parsed.forceReanalyze !== undefined
            ? { forceReanalyze: parsed.forceReanalyze }
            : {}),
        ...(parsed.retryOfJobId ? { retryOfJobId: parsed.retryOfJobId } : {}),
        ...(parsed.retryCount !== undefined ? { retryCount: parsed.retryCount } : {})
    };
}

function normalizePublicUrlImportRequest(input: unknown): PublicUrlImportRequest {
    const parsed = publicUrlImportRequestSchema.parse(input);
    return {
        batchId: parsed.batchId,
        urls: parsed.urls,
        projectPath: parsed.projectPath,
        mode: parsed.mode,
        ...(parsed.aiConsent !== undefined ? { aiConsent: parsed.aiConsent } : {}),
        sourceConflictPolicy: parsed.sourceConflictPolicy,
        markdownConflictPolicy: parsed.markdownConflictPolicy,
        ...(parsed.forceReanalyze !== undefined
            ? { forceReanalyze: parsed.forceReanalyze }
            : {}),
        ...(parsed.retryOfJobId ? { retryOfJobId: parsed.retryOfJobId } : {}),
        ...(parsed.retryCount !== undefined ? { retryCount: parsed.retryCount } : {})
    };
}

function registerIpc(): void {
    ipcMain.handle("settings:get", () => settings);
    ipcMain.handle("settings:choose-root", async () => {
        const result = await dialog.showOpenDialog(mainWindow!, {
            title: "Knowledge 루트 선택",
            defaultPath: settings.knowledgeRoot,
            properties: ["openDirectory", "createDirectory"]
        });
        const selected = result.filePaths[0];
        if (result.canceled || !selected) {
            return null;
        }
        await access(selected, constants.R_OK | constants.W_OK);
        const nextSettings = {
            knowledgeRoot: await realpath(selected)
        };
        await saveSettings(nextSettings);
        return nextSettings.knowledgeRoot;
    });
    ipcMain.handle("projects:list", async () => {
        await access(settings.knowledgeRoot);
        return listProjectPaths(settings.knowledgeRoot);
    });
    ipcMain.handle("account:get", async () => {
        await codexClient.start();
        return codexClient.getAccount();
    });
    ipcMain.handle("account:login-browser", async () => {
        await codexClient.start();
        const login = await codexClient.startBrowserLogin();
        await openHttpsExternal(login.authUrl);
        return login;
    });
    ipcMain.handle("account:login-device", async () => {
        await codexClient.start();
        const login = await codexClient.startDeviceLogin();
        await openHttpsExternal(login.verificationUrl);
        return login;
    });
    ipcMain.handle("account:login-wait", async (_event, input: unknown) => {
        const loginId = z.string().min(1).max(200).parse(input);
        await codexClient.waitForLogin(loginId);
    });
    ipcMain.handle("account:login-cancel", async (_event, input: unknown) => {
        const loginId = z.string().min(1).max(200).parse(input);
        await codexClient.cancelLogin(loginId);
    });
    ipcMain.handle("account:rate-limits", async () => {
        await codexClient.start();
        const account = await codexClient.getAccount();
        return account.authMode === "chatgpt" ? codexClient.getRateLimits() : null;
    });
    ipcMain.handle("account:logout", async () => {
        await codexClient.start();
        await codexClient.logout();
    });
    ipcMain.handle("files:choose", async () => {
        const result = await dialog.showOpenDialog(mainWindow!, {
            title: "가져올 문서와 이미지 선택",
            properties: ["openFile", "multiSelections"],
            filters: [{
                name: "지원 파일",
                extensions: SUPPORTED_EXTENSIONS.map((entry) => entry.slice(1))
            }, {
                name: "모든 파일",
                extensions: ["*"]
            }]
        });
        return result.canceled ? [] : inspectFiles(result.filePaths);
    });
    ipcMain.handle("files:inspect", (_event, input: unknown) => {
        return inspectFiles(pathsSchema.parse(input));
    });
    ipcMain.handle("import:run", async (event, input: unknown) => {
        const request = normalizeImportRequest(input);
        if (
            request.mode === "local-and-codex" &&
            request.aiConsent !== true
        ) {
            throw new Error(
                "AI 분석 전에 현재 ChatGPT 워크스페이스에서 " +
                "문서가 처리될 수 있음에 동의해야 합니다."
            );
        }
        const realProject = await assertSelectableProjectPath(
            settings.knowledgeRoot,
            request.projectPath
        );
        if (activeImports.has(request.batchId)) {
            throw new Error(`이미 실행 중인 가져오기 묶음입니다: ${request.batchId}`);
        }
        const controller = new AbortController();
        const analysisRoot = request.mode === "local-and-codex"
            ? await ensureDirectoryInside(
                realProject,
                analysisWorkspacePath(realProject, request.batchId)
            )
            : undefined;
        const analysisClient = analysisRoot
            ? projectCodexClient(analysisRoot)
            : undefined;
        activeImports.set(request.batchId, controller);
        try {
            const service = new ImportService({
                knowledgeRoot: settings.knowledgeRoot,
                ...(analysisClient ? { codexClient: analysisClient } : {}),
                historyStore: requireHistoryStore(),
                signal: controller.signal,
                onProgress(progress) {
                    if (!event.sender.isDestroyed()) {
                        event.sender.send("import:progress", progress);
                    }
                }
            });
            return await service.importFiles({
                ...request,
                projectPath: realProject
            });
        } finally {
            await analysisClient?.stop();
            activeImports.delete(request.batchId);
        }
    });
    ipcMain.handle("import:urls", async (event, input: unknown) => {
        const request = normalizePublicUrlImportRequest(input);
        if (
            request.mode === "local-and-codex" &&
            request.aiConsent !== true
        ) {
            throw new Error(
                "AI 분석 전에 현재 ChatGPT 워크스페이스에서 " +
                "문서가 처리될 수 있음에 동의해야 합니다."
            );
        }
        const realProject = await assertSelectableProjectPath(
            settings.knowledgeRoot,
            request.projectPath
        );
        if (activeImports.has(request.batchId)) {
            throw new Error(`이미 실행 중인 가져오기 묶음입니다: ${request.batchId}`);
        }
        const controller = new AbortController();
        const analysisRoot = request.mode === "local-and-codex"
            ? await ensureDirectoryInside(
                realProject,
                analysisWorkspacePath(realProject, request.batchId)
            )
            : undefined;
        const analysisClient = analysisRoot
            ? projectCodexClient(analysisRoot)
            : undefined;
        activeImports.set(request.batchId, controller);
        try {
            const service = new ImportService({
                knowledgeRoot: settings.knowledgeRoot,
                ...(analysisClient ? { codexClient: analysisClient } : {}),
                historyStore: requireHistoryStore(),
                signal: controller.signal,
                htmlExtractor: (htmlInput) => extractHtmlInUtilityProcess(
                    htmlInput,
                    controller.signal
                ),
                onProgress(progress) {
                    if (!event.sender.isDestroyed()) {
                        event.sender.send("import:progress", progress);
                    }
                }
            });
            return await service.importPublicUrls({
                ...request,
                projectPath: realProject
            });
        } finally {
            await analysisClient?.stop();
            activeImports.delete(request.batchId);
        }
    });
    ipcMain.handle("import:cancel", (_event, input: unknown) => {
        const batchId = z.string().min(1).max(100).parse(input);
        activeImports.get(batchId)?.abort();
    });
    ipcMain.handle("history:list", (_event, input: unknown) => {
        const limit = z.number().int().min(1).max(500).optional().parse(input);
        return historyStore?.listJobs(limit ?? 100) ?? [];
    });
    ipcMain.handle("history:retry", async (event, input: unknown) => {
        if (!historyStore) {
            throw new Error("작업 이력 데이터베이스가 준비되지 않았습니다.");
        }
        const retryRequest = historyRetrySchema.parse(input);
        const jobIds = retryRequest.jobIds;
        const batchId = retryRequest.batchId;
        if (activeImports.has(batchId)) {
            throw new Error(`이미 실행 중인 가져오기 묶음입니다: ${batchId}`);
        }
        const controller = new AbortController();
        activeImports.set(batchId, controller);
        const results = [];
        try {
            for (const jobId of jobIds) {
                const previous = historyStore.getJob(jobId);
                if (!previous) {
                    throw new Error(`작업 이력을 찾을 수 없습니다: ${jobId}`);
                }
                const realProject = await assertSelectableProjectPath(
                    settings.knowledgeRoot,
                    previous.projectPath
                );
                const sourcePath = await selectRetrySource(
                    previous,
                    pathExists
                );
                if (
                    previous.mode === "local-and-codex" &&
                    retryRequest.aiConsent !== true
                ) {
                    throw new Error(
                        "AI 분석 재시도 전에 현재 ChatGPT 워크스페이스에서 " +
                        "문서가 처리될 수 있음에 동의해야 합니다."
                    );
                }
                const analysisClient = previous.mode === "local-and-codex"
                    ? projectCodexClient(await ensureDirectoryInside(
                        realProject,
                        analysisWorkspacePath(realProject, batchId)
                    ))
                    : undefined;
                try {
                    const service = new ImportService({
                        knowledgeRoot: settings.knowledgeRoot,
                        ...(analysisClient ? { codexClient: analysisClient } : {}),
                        historyStore,
                        signal: controller.signal,
                        ...(previous.sourceKind === "public-url" ? {
                            htmlExtractor: (htmlInput) => extractHtmlInUtilityProcess(
                                htmlInput,
                                controller.signal
                            )
                        } : {}),
                        onProgress(progress) {
                            if (!event.sender.isDestroyed()) {
                                event.sender.send("import:progress", progress);
                            }
                        }
                    });
                    if (previous.sourceKind === "public-url") {
                        const requestedUrl = previous.requestedUrl ?? previous.originalPath;
                        results.push(...await service.importPublicUrlSnapshot({
                            batchId,
                            snapshotPath: sourcePath,
                            requestedUrl,
                            finalUrl: previous.finalUrl ?? requestedUrl,
                            fetchedAt: previous.fetchedAt ?? previous.startedAt,
                            contentType: previous.contentType ?? "text/html; charset=utf-8",
                            redirectCount: previous.redirectCount ?? 0,
                            projectPath: realProject,
                            mode: previous.mode,
                            ...(retryRequest.aiConsent !== undefined
                                ? { aiConsent: retryRequest.aiConsent }
                                : {}),
                            sourceConflictPolicy: retryRequest.sourceConflictPolicy,
                            markdownConflictPolicy: retryRequest.markdownConflictPolicy,
                            forceReanalyze: true,
                            retryOfJobId: previous.jobId,
                            retryCount: previous.retryCount + 1
                        }));
                    } else {
                        results.push(...await service.importFiles({
                            batchId,
                            sourcePaths: [sourcePath],
                            projectPath: realProject,
                            mode: previous.mode,
                            ...(retryRequest.aiConsent !== undefined
                                ? { aiConsent: retryRequest.aiConsent }
                                : {}),
                            sourceConflictPolicy: retryRequest.sourceConflictPolicy,
                            markdownConflictPolicy: retryRequest.markdownConflictPolicy,
                            forceReanalyze: true,
                            retryOfJobId: previous.jobId,
                            retryCount: previous.retryCount + 1
                        }));
                    }
                } finally {
                    await analysisClient?.stop();
                }
            }
            return results;
        } finally {
            activeImports.delete(batchId);
        }
    });
    ipcMain.handle("extraction:read", async (_event, input: unknown) => {
        const filePath = z.string().min(1).max(32_767).parse(input);
        const realFile = await assertRealPathInside(settings.knowledgeRoot, filePath);
        assertExtractionPreviewPath(settings.knowledgeRoot, realFile);
        const fileStats = await stat(realFile);
        if (fileStats.size > 10 * 1024 * 1024) {
            throw new Error("10MB를 초과하는 로컬 추출 결과는 앱에서 미리 볼 수 없습니다.");
        }
        const parsed = JSON.parse(await readFile(realFile, "utf8")) as {
            content?: unknown;
            warnings?: unknown;
        };
        const content = typeof parsed.content === "string" ? parsed.content : "";
        const warnings = Array.isArray(parsed.warnings)
            ? parsed.warnings.filter((entry): entry is string => typeof entry === "string")
            : [];
        return [
            content,
            ...(warnings.length > 0 ? ["", "## 변환 경고", "", ...warnings.map((warning) => `- ${warning}`)] : [])
        ].join("\n");
    });
    ipcMain.handle("markdown:read", async (_event, input: unknown) => {
        const filePath = z.string().min(1).max(32_767).parse(input);
        const realFile = await assertRealPathInside(settings.knowledgeRoot, filePath);
        assertMarkdownPreviewPath(settings.knowledgeRoot, realFile);
        const fileStats = await stat(realFile);
        if (fileStats.size > 5 * 1024 * 1024) {
            throw new Error("5MB를 초과하는 Markdown은 앱에서 미리볼 수 없습니다.");
        }
        return readFile(realFile, "utf8");
    });
    ipcMain.handle("path:open", async (_event, input: unknown) => {
        const filePath = z.string().min(1).max(32_767).parse(input);
        const realFile = await assertRealPathInside(settings.knowledgeRoot, filePath);
        const fileStats = await stat(realFile);
        assertOpenableKnowledgePath(
            settings.knowledgeRoot,
            realFile,
            fileStats.isDirectory()
        );
        return shell.openPath(realFile);
    });
}

async function createWindow(): Promise<void> {
    mainWindow = new BrowserWindow({
        width: 1480,
        height: 920,
        minWidth: 1120,
        minHeight: 700,
        title: "Knowledge Importer",
        backgroundColor: "#f4f1ea",
        show: false,
        webPreferences: {
            preload: path.join(__dirname, "..", "preload", "index.cjs"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true
        }
    });
    mainWindow.once("ready-to-show", () => {
        mainWindow?.show();
    });
    mainWindow.webContents.setWindowOpenHandler(() => {
        return { action: "deny" };
    });

    const developmentUrl = process.env.VITE_DEV_SERVER_URL;
    if (developmentUrl) {
        await mainWindow.loadURL(developmentUrl);
    } else {
        await mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
    }
    mainWindow.webContents.on("will-navigate", (event) => {
        event.preventDefault();
    });
}

app.whenReady().then(async () => {
    codexHome = path.join(app.getPath("userData"), "codex-home");
    codexClient = new AppServerClient({
        clientVersion: app.getVersion(),
        codexHome
    });
    await loadSettings();
    if (
        path.resolve(settings.knowledgeRoot).toLocaleLowerCase("en-US") ===
        path.resolve(DEFAULT_KNOWLEDGE_ROOT).toLocaleLowerCase("en-US")
    ) {
        try {
            await mkdir(settings.knowledgeRoot, {
                recursive: true
            });
        } catch {
            // 제한된 PC에서도 앱을 열어 사용자가 쓰기 가능한 다른 루트를 선택할 수 있게 한다.
        }
    }
    historyStore = await ImportHistoryStore.open(
        path.join(app.getPath("userData"), "import-history.sqlite")
    );
    historyStore.markInterruptedJobs();
    registerIpc();
    await createWindow();

    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            void createWindow();
        }
    });
}).catch((error) => {
    dialog.showErrorBox(
        "Knowledge Importer 시작 실패",
        error instanceof Error ? error.stack ?? error.message : String(error)
    );
    app.quit();
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});

app.on("before-quit", () => {
    for (const controller of activeImports.values()) {
        controller.abort();
    }
    historyStore?.close();
    historyStore = undefined;
    void codexClient?.stop();
});
