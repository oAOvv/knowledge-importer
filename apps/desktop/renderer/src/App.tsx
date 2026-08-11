import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useState,
    type DragEvent
} from "react";
import type {
    CodexAccountState,
    CodexRateLimits,
    DeviceLoginStart,
    FileCandidate,
    ImportHistoryRecord,
    ImportMode,
    ImportProgress,
    ImportResult,
    MarkdownConflictPolicy,
    SourceConflictPolicy
} from "@knowledge/shared";
import {
    canReanalyzeHistory,
    canRetryHistoryStatus
} from "./history-actions";
import {
    summarizeBatchProgress,
    type BatchProgressItem
} from "./batch-progress";
import {
    nextTheme,
    resolveInitialTheme,
    THEME_STORAGE_KEY,
    type Theme
} from "./theme";

const STATUS_LABELS: Record<string, string> = {
    queued: "대기",
    fetching: "가져오는 중",
    copying: "복사 중",
    extracting: "추출 중",
    "preparing-ai": "AI 분석 준비",
    analyzing: "분석 중",
    "generating-markdown": "Markdown 생성 중",
    saving: "저장 중",
    completed: "완료",
    "review-required": "검토 필요",
    "awaiting-ai": "AI 분석 대기",
    failed: "실패",
    cancelled: "취소됨"
};

function formatBytes(value: number): string {
    if (value < 1024) {
        return `${value} B`;
    }
    if (value < 1024 * 1024) {
        return `${(value / 1024).toFixed(1)} KB`;
    }
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function displayProject(root: string, project: string): string {
    const normalizedRoot = root.replace(/[\\/]+$/, "");
    return project.slice(normalizedRoot.length).replace(/^[\\/]/, "").replace(/[\\/]/g, " › ");
}

function projectTreeItem(root: string, project: string): {
    depth: number;
    label: string;
    relativePath: string;
} {
    const relativePath = displayProject(root, project);
    const segments = relativePath.split(" › ").filter(Boolean);
    return {
        depth: Math.max(0, segments.length - 1),
        label: segments.at(-1) ?? relativePath,
        relativePath
    };
}

function accountLabel(account: CodexAccountState | null): string {
    if (!account || account.authMode !== "chatgpt") {
        return "로그인 필요";
    }
    return [
        "ChatGPT",
        account.account?.email,
        account.planType ?? "플랜 확인 불가"
    ].filter(Boolean).join(" · ");
}

function parentPath(filePath: string): string {
    return filePath.replace(/[\\/][^\\/]+$/, "");
}

function normalizedPublicUrl(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) {
        throw new Error("URL을 입력해 주세요.");
    }
    let url: URL;
    try {
        url = new URL(trimmed);
    } catch {
        throw new Error("올바른 URL 형식이 아닙니다.");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("http 또는 https URL만 추가할 수 있습니다.");
    }
    if (url.username || url.password) {
        throw new Error("사용자 정보가 포함된 URL은 추가할 수 없습니다.");
    }
    if (
        (url.protocol === "http:" && url.port && url.port !== "80") ||
        (url.protocol === "https:" && url.port && url.port !== "443")
    ) {
        throw new Error("기본 포트(HTTP 80, HTTPS 443)만 사용할 수 있습니다.");
    }
    url.hash = "";
    return url.href;
}

interface IconProps {
    className?: string;
}

function BrandIcon({ className }: IconProps) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path d="M7 3.75h7.25L18 7.5v12.75H7V3.75Z" />
            <path d="M14 3.75V8h4" />
            <path d="m9.5 13 1.65 1.65L14.75 11" />
        </svg>
    );
}

function RefreshIcon({ className }: IconProps) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path d="M19 8.5V4.75l-1.5 1.5A7.5 7.5 0 1 0 19.2 14" />
            <path d="M19 4.75h-3.75" />
        </svg>
    );
}

function PlusIcon({ className }: IconProps) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path d="M12 5v14M5 12h14" />
        </svg>
    );
}

function FolderIcon({ className }: IconProps) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path d="M3.75 6.5h6l1.5 2h9v9.75H3.75V6.5Z" />
        </svg>
    );
}

function CloseIcon({ className }: IconProps) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path d="m7 7 10 10M17 7 7 17" />
        </svg>
    );
}

function MoonIcon({ className }: IconProps) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path d="M19.25 14.75A7.75 7.75 0 0 1 9.25 4.5a7.75 7.75 0 1 0 10 10.25Z" />
        </svg>
    );
}

function SunIcon({ className }: IconProps) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <circle cx="12" cy="12" r="3.5" />
            <path d="M12 2.75v2M12 19.25v2M21.25 12h-2M4.75 12h-2M18.54 5.46l-1.42 1.42M6.88 17.12l-1.42 1.42M18.54 18.54l-1.42-1.42M6.88 6.88 5.46 5.46" />
        </svg>
    );
}

function initialTheme(): Theme {
    const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    try {
        return resolveInitialTheme(
            window.localStorage.getItem(THEME_STORAGE_KEY),
            prefersDark
        );
    } catch {
        return resolveInitialTheme(null, prefersDark);
    }
}

interface RefreshButtonProps {
    disabled?: boolean;
    label: string;
    onRefresh: () => Promise<void>;
}

function RefreshButton({
    disabled = false,
    label,
    onRefresh
}: RefreshButtonProps) {
    const [refreshing, setRefreshing] = useState(false);

    const handleRefresh = async () => {
        if (refreshing) {
            return;
        }
        setRefreshing(true);
        try {
            await Promise.all([
                onRefresh(),
                new Promise<void>((resolve) => window.setTimeout(resolve, 420))
            ]);
        } finally {
            setRefreshing(false);
        }
    };

    return (
        <button
            className={`icon-button refresh-button${refreshing ? " is-refreshing" : ""}`}
            onClick={() => void handleRefresh()}
            disabled={disabled || refreshing}
            title={refreshing ? `${label} 중` : label}
            aria-label={refreshing ? `${label} 중` : label}
            aria-busy={refreshing}
        >
            <RefreshIcon className="button-icon" />
        </button>
    );
}

export function App() {
    const [theme, setTheme] = useState<Theme>(initialTheme);
    const [knowledgeRoot, setKnowledgeRoot] = useState("C:\\knowledge");
    const [projects, setProjects] = useState<string[]>([]);
    const [selectedProject, setSelectedProject] = useState("");
    const [files, setFiles] = useState<FileCandidate[]>([]);
    const [urlInput, setUrlInput] = useState("");
    const [urls, setUrls] = useState<string[]>([]);
    const [urlError, setUrlError] = useState("");
    const [mode, setMode] = useState<ImportMode>("local-only");
    const [sourcePolicy, setSourcePolicy] = useState<SourceConflictPolicy>("skip-if-identical");
    const [markdownPolicy, setMarkdownPolicy] = useState<MarkdownConflictPolicy>("new-version");
    const [account, setAccount] = useState<CodexAccountState | null>(null);
    const [rateLimits, setRateLimits] = useState<CodexRateLimits | null>(null);
    const [progress, setProgress] = useState<Record<string, ImportProgress>>({});
    const [batchItems, setBatchItems] = useState<BatchProgressItem[]>([]);
    const [batchState, setBatchState] = useState<"idle" | "running" | "finished">("idle");
    const [results, setResults] = useState<ImportResult[]>([]);
    const [preview, setPreview] = useState("");
    const [logs, setLogs] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [aiConsent, setAiConsent] = useState(false);
    const [forceReanalyze, setForceReanalyze] = useState(false);
    const [activeBatchId, setActiveBatchId] = useState("");
    const [history, setHistory] = useState<ImportHistoryRecord[]>([]);
    const [deviceLogin, setDeviceLogin] = useState<DeviceLoginStart | null>(null);
    const [activeLoginId, setActiveLoginId] = useState("");

    useLayoutEffect(() => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.colorScheme = theme;
        try {
            window.localStorage.setItem(THEME_STORAGE_KEY, theme);
        } catch {
            // 테마 저장이 차단돼도 현재 실행 중인 화면 전환은 유지한다.
        }
    }, [theme]);

    const appendLog = useCallback((message: string) => {
        setLogs((current) => [
            ...current.slice(-199),
            `${new Date().toLocaleTimeString("ko-KR")}  ${message}`
        ]);
    }, []);

    const refreshProjects = useCallback(async () => {
        try {
            const nextProjects = await window.knowledgeApi.listProjects();
            setProjects(nextProjects);
            setSelectedProject((current) => (
                nextProjects.includes(current) ? current : nextProjects[0] ?? ""
            ));
        } catch (error) {
            appendLog(`프로젝트 목록 실패: ${String(error)}`);
            setProjects([]);
            setSelectedProject("");
        }
    }, [appendLog]);

    const refreshAccount = useCallback(async () => {
        try {
            const nextAccount = await window.knowledgeApi.getAccount();
            setAccount(nextAccount);
            if (nextAccount.authMode === "chatgpt") {
                setRateLimits(await window.knowledgeApi.getRateLimits());
            } else {
                setRateLimits(null);
            }
        } catch (error) {
            appendLog(`Codex 상태 확인 실패: ${String(error)}`);
            setAccount(null);
            setRateLimits(null);
        }
    }, [appendLog]);

    const refreshHistory = useCallback(async () => {
        try {
            setHistory(await window.knowledgeApi.listHistory(40));
        } catch (error) {
            appendLog(`작업 이력 조회 실패: ${String(error)}`);
        }
    }, [appendLog]);

    useEffect(() => {
        void window.knowledgeApi.getSettings().then((nextSettings) => {
            setKnowledgeRoot(nextSettings.knowledgeRoot);
            return refreshProjects();
        });
        void refreshAccount();
        void refreshHistory();
        return window.knowledgeApi.onImportProgress((event) => {
            setProgress((current) => ({
                ...current,
                [event.sourcePath]: event
            }));
            appendLog(`${STATUS_LABELS[event.status] ?? event.status}: ${event.message ?? event.error ?? event.sourcePath}`);
        });
    }, [appendLog, refreshAccount, refreshHistory, refreshProjects]);

    const mergeFiles = useCallback((nextFiles: FileCandidate[]) => {
        setFiles((current) => {
            const byPath = new Map(current.map((entry) => [entry.path, entry]));
            for (const entry of nextFiles) {
                byPath.set(entry.path, entry);
            }
            return [...byPath.values()];
        });
    }, []);

    const chooseRoot = async () => {
        try {
            const selected = await window.knowledgeApi.chooseKnowledgeRoot();
            if (!selected) {
                return;
            }
            setKnowledgeRoot(selected);
            appendLog(`Knowledge 루트 변경: ${selected}`);
            await refreshProjects();
        } catch (error) {
            appendLog(`Knowledge 루트 변경 실패: ${String(error)}`);
        }
    };

    const chooseFiles = async () => {
        try {
            mergeFiles(await window.knowledgeApi.chooseFiles());
        } catch (error) {
            appendLog(`파일 선택 실패: ${String(error)}`);
        }
    };

    const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        if (busy) {
            return;
        }
        try {
            mergeFiles(await window.knowledgeApi.inspectDroppedFiles(
                Array.from(event.dataTransfer.files)
            ));
        } catch (error) {
            appendLog(`드래그 앤 드롭 파일 확인 실패: ${String(error)}`);
        }
    };

    const addUrl = () => {
        try {
            const nextUrl = normalizedPublicUrl(urlInput);
            if (urls.length >= 50 && !urls.includes(nextUrl)) {
                throw new Error("URL은 한 번에 최대 50개까지 추가할 수 있습니다.");
            }
            setUrls((current) => {
                if (current.includes(nextUrl)) {
                    return current;
                }
                return [...current, nextUrl];
            });
            setUrlInput("");
            setUrlError("");
        } catch (error) {
            setUrlError(error instanceof Error ? error.message : String(error));
        }
    };

    const login = async () => {
        setBusy(true);
        try {
            appendLog("ChatGPT 브라우저 로그인을 시작합니다.");
            const loginInfo = await window.knowledgeApi.startBrowserLogin();
            setActiveLoginId(loginInfo.loginId);
            await window.knowledgeApi.waitForLogin(loginInfo.loginId);
            await refreshAccount();
            appendLog("ChatGPT 로그인이 완료되었습니다.");
        } catch (error) {
            appendLog(`로그인 실패: ${String(error)}`);
        } finally {
            setActiveLoginId("");
            setBusy(false);
        }
    };

    const loginWithDeviceCode = async () => {
        setBusy(true);
        try {
            appendLog("ChatGPT 디바이스 코드 로그인을 시작합니다.");
            const loginInfo = await window.knowledgeApi.startDeviceLogin();
            setDeviceLogin(loginInfo);
            setActiveLoginId(loginInfo.loginId);
            await window.knowledgeApi.waitForLogin(loginInfo.loginId);
            await refreshAccount();
            setDeviceLogin(null);
            appendLog("ChatGPT 디바이스 코드 로그인이 완료되었습니다.");
        } catch (error) {
            appendLog(`디바이스 코드 로그인 실패: ${String(error)}`);
        } finally {
            setActiveLoginId("");
            setDeviceLogin(null);
            setBusy(false);
        }
    };

    const cancelLogin = async () => {
        if (!activeLoginId) {
            return;
        }
        try {
            await window.knowledgeApi.cancelLogin(activeLoginId);
            appendLog("ChatGPT 로그인을 취소했습니다.");
        } catch (error) {
            appendLog(`로그인 취소 실패: ${String(error)}`);
        } finally {
            setActiveLoginId("");
            setDeviceLogin(null);
            setBusy(false);
            await refreshAccount();
        }
    };

    const logout = async () => {
        setBusy(true);
        try {
            await window.knowledgeApi.logout();
            await refreshAccount();
            appendLog("로그아웃했습니다.");
        } catch (error) {
            appendLog(`로그아웃 실패: ${String(error)}`);
        } finally {
            setBusy(false);
        }
    };

    const runImport = async () => {
        if (!selectedProject || (files.length === 0 && urls.length === 0)) {
            return;
        }
        const nextBatchItems = [
            ...files.map((file) => ({
                key: file.path,
                label: file.name
            })),
            ...urls.map((url) => ({
                key: url,
                label: url
            }))
        ];
        const nextBatchKeys = new Set(nextBatchItems.map((item) => item.key));
        setBatchItems(nextBatchItems);
        setBatchState("running");
        setProgress((current) => Object.fromEntries(
            Object.entries(current).filter(([key]) => !nextBatchKeys.has(key))
        ));
        setBusy(true);
        setResults([]);
        setPreview("");
        try {
            const nextResults: ImportResult[] = [];
            if (files.length > 0) {
                const fileBatchId = crypto.randomUUID();
                setActiveBatchId(fileBatchId);
                nextResults.push(...await window.knowledgeApi.importFiles({
                    batchId: fileBatchId,
                    sourcePaths: files.map((entry) => entry.path),
                    projectPath: selectedProject,
                    mode,
                    aiConsent,
                    sourceConflictPolicy: sourcePolicy,
                    markdownConflictPolicy: markdownPolicy,
                    forceReanalyze
                }));
            }
            if (
                urls.length > 0 &&
                !nextResults.some((entry) => entry.status === "cancelled")
            ) {
                const urlBatchId = crypto.randomUUID();
                setActiveBatchId(urlBatchId);
                nextResults.push(...await window.knowledgeApi.importPublicUrls({
                    batchId: urlBatchId,
                    urls,
                    projectPath: selectedProject,
                    mode,
                    aiConsent,
                    sourceConflictPolicy: sourcePolicy,
                    markdownConflictPolicy: markdownPolicy,
                    forceReanalyze
                }));
            }
            setResults(nextResults);
            for (const result of nextResults) {
                if (result.error) {
                    appendLog(`${result.sourcePath}: ${result.error}`);
                }
                for (const warning of result.warnings ?? []) {
                    appendLog(`${result.sourcePath} · 검토: ${warning}`);
                }
            }
            const firstMarkdown = nextResults.find((entry) => entry.markdownPath)?.markdownPath;
            if (firstMarkdown) {
                setPreview(await window.knowledgeApi.readMarkdown(firstMarkdown));
            } else if (nextResults[0]?.comparison) {
                setPreview(nextResults[0].comparison);
            }
            await refreshHistory();
        } catch (error) {
            appendLog(`가져오기 실행 실패: ${String(error)}`);
        } finally {
            setActiveBatchId("");
            setBatchState("finished");
            setBusy(false);
        }
    };

    const retryJobs = async (jobIds: string[]) => {
        setBatchItems([]);
        setBatchState("idle");
        setBusy(true);
        const batchId = crypto.randomUUID();
        setActiveBatchId(batchId);
        try {
            const nextResults = await window.knowledgeApi.retryHistory({
                batchId,
                jobIds,
                aiConsent,
                sourceConflictPolicy: sourcePolicy,
                markdownConflictPolicy: markdownPolicy
            });
            setResults(nextResults);
            for (const result of nextResults) {
                if (result.error) {
                    appendLog(`${result.sourcePath}: ${result.error}`);
                }
                for (const warning of result.warnings ?? []) {
                    appendLog(`${result.sourcePath} · 검토: ${warning}`);
                }
            }
            const firstMarkdown = nextResults.find((entry) => entry.markdownPath)?.markdownPath;
            if (firstMarkdown) {
                setPreview(await window.knowledgeApi.readMarkdown(firstMarkdown));
            }
            appendLog(`${jobIds.length}개 작업을 다시 실행했습니다.`);
            await refreshHistory();
        } catch (error) {
            appendLog(`재시도 실패: ${String(error)}`);
        } finally {
            setActiveBatchId("");
            setBusy(false);
        }
    };

    const showExtraction = async (filePath: string) => {
        try {
            setPreview(await window.knowledgeApi.readExtraction(filePath));
        } catch (error) {
            appendLog(`로컬 추출 결과 읽기 실패: ${String(error)}`);
        }
    };

    const openKnowledgePath = async (filePath: string) => {
        try {
            const error = await window.knowledgeApi.openPath(filePath);
            if (error) {
                appendLog(`경로 열기 실패: ${error}`);
            }
        } catch (error) {
            appendLog(`경로 열기 실패: ${String(error)}`);
        }
    };

    const cancelImport = async () => {
        if (!activeBatchId) {
            return;
        }
        try {
            await window.knowledgeApi.cancelImport(activeBatchId);
            appendLog("작업 취소를 요청했습니다.");
        } catch (error) {
            appendLog(`작업 취소 요청 실패: ${String(error)}`);
        }
    };

    const usageLabel = useMemo(() => {
        if (!rateLimits) {
            return "사용량 정보 없음";
        }
        const formatWindow = (
            label: string,
            window: CodexRateLimits["primary"]
        ): string | null => {
            if (!window) {
                return null;
            }
            const reset = new Date(window.resetsAt * 1000).toLocaleString("ko-KR");
            return `${label} ${window.usedPercent}% · ${reset} 초기화`;
        };
        const parts = [
            rateLimits.rateLimitReachedType
                ? `한도 도달: ${rateLimits.rateLimitReachedType}`
                : null,
            formatWindow("기본", rateLimits.primary),
            formatWindow("보조", rateLimits.secondary)
        ].filter((entry): entry is string => Boolean(entry));
        return parts.length > 0 ? parts.join(" / ") : "사용량 정보 없음";
    }, [rateLimits]);

    const canRun = Boolean(
        selectedProject &&
        (files.length > 0 || urls.length > 0) &&
        !busy &&
        (mode !== "local-and-codex" || (
            aiConsent && account?.authMode === "chatgpt"
        ))
    );
    const batchProgress = useMemo(
        () => summarizeBatchProgress(batchItems, progress),
        [batchItems, progress]
    );
    const batchAttentionCount = batchProgress.reviewRequired + batchProgress.awaitingAi;
    const batchFinishedAll = batchProgress.total > 0 && (
        batchProgress.processed === batchProgress.total
    );
    const batchStateLabel = batchState === "running"
        ? "처리 중"
        : batchFinishedAll ? "작업 완료" : "작업 종료";
    const batchCurrentText = batchProgress.activeItem && batchProgress.activeStatus
        ? `현재: ${batchProgress.activeItem.label} · ${
            STATUS_LABELS[batchProgress.activeStatus] ?? batchProgress.activeStatus
        }`
        : batchState === "running" && !batchFinishedAll
            ? "다음 항목을 준비하고 있습니다."
            : batchFinishedAll
                ? "선택한 항목 처리가 끝났습니다."
                : "일부 항목을 처리하지 못한 채 작업이 종료되었습니다.";

    return (
        <main className="app-shell">
            <header className="topbar">
                <div className="brand">
                    <span className="brand-mark">
                        <BrandIcon className="brand-icon" />
                    </span>
                    <div>
                        <h1>Knowledge Importer</h1>
                        <p>파일과 웹페이지를 정리된 Markdown으로 바꿔요</p>
                    </div>
                </div>
                <div className="root-control">
                    <span className="eyebrow">저장 위치</span>
                    <button className="path-button" onClick={chooseRoot}>
                        {knowledgeRoot}
                    </button>
                </div>
                <div className="account-panel">
                    <div className="account-copy">
                        <strong>{accountLabel(account)}</strong>
                        <span>{usageLabel}</span>
                    </div>
                    <button
                        className="icon-button theme-toggle"
                        onClick={() => setTheme((current) => nextTheme(current))}
                        title={theme === "dark" ? "라이트 모드로 전환" : "다크 모드로 전환"}
                        aria-label={theme === "dark" ? "라이트 모드로 전환" : "다크 모드로 전환"}
                        aria-pressed={theme === "dark"}
                    >
                        {theme === "dark" ? (
                            <SunIcon className="button-icon theme-icon" />
                        ) : (
                            <MoonIcon className="button-icon theme-icon" />
                        )}
                    </button>
                    <RefreshButton
                        onRefresh={refreshAccount}
                        disabled={busy}
                        label="계정과 사용량 새로고침"
                    />
                    {account?.authMode === "chatgpt" ? (
                        <button className="quiet-button" onClick={logout} disabled={busy}>로그아웃</button>
                    ) : (
                        <div className="login-actions">
                            <button className="primary-small" onClick={login} disabled={busy}>브라우저 로그인</button>
                            <button className="quiet-button" onClick={loginWithDeviceCode} disabled={busy}>디바이스 코드</button>
                        </div>
                    )}
                </div>
            </header>

            {activeLoginId && (
                <section className="device-login-banner" role="status">
                    <strong>
                        {deviceLogin
                            ? "ChatGPT 디바이스 코드"
                            : "ChatGPT 브라우저 로그인 대기 중"}
                    </strong>
                    {deviceLogin && (
                        <>
                            <code>{deviceLogin.userCode}</code>
                            <span>열린 브라우저의 {deviceLogin.verificationUrl}에서 이 코드를 입력하세요.</span>
                        </>
                    )}
                    <button className="quiet-button" onClick={cancelLogin}>
                        로그인 취소
                    </button>
                </section>
            )}

            <section className="workspace">
                <aside className="sidebar panel">
                    <div className="panel-heading">
                        <div>
                            <span className="eyebrow">프로젝트</span>
                            <h2>저장할 곳</h2>
                        </div>
                        <RefreshButton
                            onRefresh={refreshProjects}
                            label="프로젝트 새로고침"
                        />
                    </div>
                    <div className="project-list">
                        {projects.length === 0 ? (
                            <p className="empty-copy">Knowledge 루트에 프로젝트 폴더가 없습니다.</p>
                        ) : projects.map((project) => {
                            const treeItem = projectTreeItem(knowledgeRoot, project);
                            return (
                                <button
                                    key={project}
                                    className={project === selectedProject ? "project active" : "project"}
                                    onClick={() => setSelectedProject(project)}
                                    style={{
                                        paddingLeft: `${14 + treeItem.depth * 18}px`
                                    }}
                                    title={treeItem.relativePath}
                                >
                                    <FolderIcon className="folder-icon" />
                                    {treeItem.label}
                                </button>
                            );
                        })}
                    </div>
                    <div className="selected-path">
                        <span>선택 위치</span>
                        <code>{selectedProject || "선택되지 않음"}</code>
                    </div>
                </aside>

                <section className="main-column">
                    {batchState !== "idle" && batchProgress.total > 0 && (
                        <section
                            className={`batch-progress panel ${
                                batchState === "running"
                                    ? "is-running"
                                    : batchFinishedAll ? "is-complete" : "is-stopped"
                            }`}
                            aria-labelledby="batch-progress-title"
                        >
                            <div className="batch-progress-heading">
                                <div>
                                    <span className="eyebrow">전체 진행</span>
                                    <h2 id="batch-progress-title">
                                        <strong>{batchProgress.processed}</strong>
                                        {` / ${batchProgress.total}개 · ${batchProgress.percentage}%`}
                                    </h2>
                                </div>
                                <span className="batch-progress-state">{batchStateLabel}</span>
                            </div>
                            <div
                                className="batch-progress-track"
                                role="progressbar"
                                aria-label="전체 가져오기 진행률"
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={batchProgress.percentage}
                                aria-valuetext={
                                    `${batchProgress.total}개 중 ${batchProgress.processed}개 처리, ` +
                                    `${batchProgress.percentage}%`
                                }
                            >
                                <span style={{ width: `${batchProgress.percentage}%` }} />
                            </div>
                            <div className="batch-progress-details" aria-live="polite">
                                <span className="batch-progress-current" title={batchCurrentText}>
                                    {batchCurrentText}
                                </span>
                                <span className="batch-progress-counts">
                                    완료 {batchProgress.completed}
                                    {` · 검토/대기 ${batchAttentionCount}`}
                                    {` · 실패 ${batchProgress.failed}`}
                                    {` · 취소 ${batchProgress.cancelled}`}
                                    {` · 남음 ${batchProgress.remaining}`}
                                </span>
                            </div>
                        </section>
                    )}
                    <div
                        className={busy ? "drop-zone panel is-disabled" : "drop-zone panel"}
                        onDragOver={(event) => {
                            event.preventDefault();
                            event.dataTransfer.dropEffect = busy ? "none" : "copy";
                        }}
                        onDrop={handleDrop}
                    >
                        <div className="drop-icon">
                            <PlusIcon className="drop-icon-svg" />
                        </div>
                        <div>
                            <h2>가져올 파일을 추가해 주세요</h2>
                            <p>원래 파일은 변경하지 않고 선택한 프로젝트의 source 폴더에 복사합니다.</p>
                        </div>
                        <button className="secondary-button" onClick={chooseFiles} disabled={busy}>
                            <PlusIcon className="button-icon" />
                            파일 선택
                        </button>
                    </div>

                    <div className="url-panel panel">
                        <div className="panel-heading">
                            <div>
                                <span className="eyebrow">웹페이지 URL</span>
                                <h2><em>{urls.length}개</em> 추가됨</h2>
                            </div>
                            {urls.length > 0 && (
                                <button
                                    className="quiet-button"
                                    onClick={() => setUrls([])}
                                    disabled={busy}
                                >
                                    목록 비우기
                                </button>
                            )}
                        </div>
                        <form
                            className="url-entry"
                            onSubmit={(event) => {
                                event.preventDefault();
                                addUrl();
                            }}
                        >
                            <input
                                type="url"
                                value={urlInput}
                                onChange={(event) => {
                                    setUrlInput(event.target.value);
                                    setUrlError("");
                                }}
                                placeholder="https://example.com/page"
                                aria-label="가져올 공개 웹페이지 URL"
                                aria-invalid={Boolean(urlError)}
                                disabled={busy}
                            />
                            <button
                                className="secondary-button"
                                type="submit"
                                disabled={busy || !urlInput.trim()}
                            >
                                URL 추가
                            </button>
                        </form>
                        {urlError && <p className="url-error" role="alert">{urlError}</p>}
                        <p className="url-help">
                            로그인 없는 공개 HTML 페이지만 지원합니다. 내부 주소·로컬 주소·특수 포트와 파일 다운로드는 안전상 차단합니다.
                        </p>
                        {urls.length > 0 && (
                            <div className="url-list">
                                {urls.map((url) => {
                                    const urlProgress = progress[url];
                                    return (
                                        <div className="url-row" key={url}>
                                            <span className="url-name" title={url}>{url}</span>
                                            <span
                                                className={
                                                    urlProgress?.status === "failed" ||
                                                    urlProgress?.status === "cancelled"
                                                        ? "status unsupported"
                                                        : "status supported"
                                                }
                                                title={urlProgress?.error}
                                            >
                                                {urlProgress
                                                    ? STATUS_LABELS[urlProgress.status] ?? urlProgress.status
                                                    : "준비"}
                                            </span>
                                            <button
                                                className="remove-button"
                                                type="button"
                                                onClick={() => setUrls((current) => (
                                                    current.filter((entry) => entry !== url)
                                                ))}
                                                aria-label={`${url} 제거`}
                                                disabled={busy}
                                            >
                                                <CloseIcon className="button-icon" />
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div className="file-panel panel">
                        <div className="panel-heading">
                            <div>
                                <span className="eyebrow">가져올 파일</span>
                                <h2><em>{files.length}개</em> 선택됨</h2>
                            </div>
                            {files.length > 0 && (
                                <button
                                    className="quiet-button"
                                    onClick={() => setFiles([])}
                                    disabled={busy}
                                >
                                    목록 비우기
                                </button>
                            )}
                        </div>
                        <div className="file-table">
                            <div className="file-row header-row">
                                <span>파일</span>
                                <span>형식</span>
                                <span>크기</span>
                                <span>상태</span>
                                <span />
                            </div>
                            {files.length === 0 ? (
                                <p className="empty-copy table-empty">
                                    아직 추가한 파일이 없어요. 위에서 파일을 선택해 주세요.
                                </p>
                            ) : files.map((file) => {
                                const fileProgress = progress[file.path];
                                return (
                                    <div className="file-row" key={file.path}>
                                        <span className="file-name" title={file.path}>{file.name}</span>
                                        <span>{file.extension || "—"}</span>
                                        <span>{formatBytes(file.size)}</span>
                                        <span
                                            className={file.supported ? "status supported" : "status unsupported"}
                                            title={fileProgress?.error}
                                        >
                                            {fileProgress
                                                ? STATUS_LABELS[fileProgress.status] ?? fileProgress.status
                                                : file.supported ? "지원" : "미지원"}
                                        </span>
                                        <button
                                            className="remove-button"
                                            onClick={() => setFiles((current) => current.filter((entry) => entry.path !== file.path))}
                                            aria-label={`${file.name} 제거`}
                                            disabled={busy}
                                        >
                                            <CloseIcon className="button-icon" />
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="options-panel panel">
                        <div className="options-heading">
                            <span className="eyebrow">가져오기 설정</span>
                            <h2>처리 방법을 정해 주세요</h2>
                            <p>저장 방식과 같은 이름의 파일을 처리하는 방법을 선택할 수 있어요.</p>
                        </div>
                        <div className="options-grid">
                            <div className="option-group">
                                <label htmlFor="mode">처리 방식</label>
                                <select id="mode" value={mode} onChange={(event) => setMode(event.target.value as ImportMode)}>
                                    <option value="copy-only">원본만 복사</option>
                                    <option value="local-only">로컬 변환만 수행</option>
                                    <option value="local-and-codex">로컬 변환 후 Codex 분석</option>
                                </select>
                            </div>
                            <div className="option-group">
                                <label htmlFor="source-policy">같은 원본 이름</label>
                                <select id="source-policy" value={sourcePolicy} onChange={(event) => setSourcePolicy(event.target.value as SourceConflictPolicy)}>
                                    <option value="skip-if-identical">해시가 같으면 건너뛰기</option>
                                    <option value="new-version">새 버전으로 저장</option>
                                    <option value="overwrite">기존 원본 덮어쓰기</option>
                                    <option value="cancel">취소</option>
                                </select>
                            </div>
                            <div className="option-group">
                                <label htmlFor="markdown-policy">같은 Markdown 이름</label>
                                <select id="markdown-policy" value={markdownPolicy} onChange={(event) => setMarkdownPolicy(event.target.value as MarkdownConflictPolicy)}>
                                    <option value="new-version">새 버전 생성</option>
                                    <option value="overwrite">기존 문서 덮어쓰기</option>
                                    <option value="compare">변경점 비교 필요</option>
                                    <option value="merge">기존 문서와 병합</option>
                                    <option value="cancel">취소</option>
                                </select>
                            </div>
                        </div>
                        <label className="consent compact-consent">
                            <input
                                type="checkbox"
                                checked={forceReanalyze}
                                onChange={(event) => setForceReanalyze(event.target.checked)}
                            />
                            <span>동일 해시 이력이 있어도 다시 분석</span>
                        </label>
                        {(mode === "local-and-codex" || history.some(
                            (entry) => (
                                entry.mode === "local-and-codex" &&
                                (
                                    canRetryHistoryStatus(entry.status) ||
                                    canReanalyzeHistory(entry)
                                )
                            )
                        )) && (
                            <label className="consent">
                                <input
                                    type="checkbox"
                                    checked={aiConsent}
                                    onChange={(event) => setAiConsent(event.target.checked)}
                                />
                                <span>
                                    선택 문서와 AI 작업 재시도·재분석의 추출 내용이 현재 로그인한 ChatGPT 워크스페이스의 Codex 처리에 사용될 수 있음을 확인했습니다.
                                    Codex에는 요청에 포함한 추출 데이터와 명시적인 이미지 입력만 전달하며 로컬 실행 환경·셸·파일 도구는 제공하지 않습니다.
                                </span>
                            </label>
                        )}
                        {activeBatchId ? (
                            <button className="run-button cancel" onClick={cancelImport}>
                                작업 취소
                            </button>
                        ) : (
                            <button
                                className="run-button"
                                disabled={!canRun}
                                onClick={runImport}
                                aria-label="가져오기 및 Markdown 생성"
                            >
                                {busy ? "처리 중…" : "가져오기 시작"}
                            </button>
                        )}
                    </div>
                </section>

                <aside className="inspector panel">
                    <div className="panel-heading compact">
                        <div>
                            <span className="eyebrow">결과</span>
                            <h2>Markdown 미리보기</h2>
                        </div>
                    </div>
                    <pre className={`preview${preview ? "" : " is-empty"}`}>
                        {preview || "가져오기가 끝나면 생성된 Markdown을 확인할 수 있어요."}
                    </pre>
                    <div className="result-actions">
                        {results.map((entry) => (
                            <div className="result-action-group" key={entry.jobId}>
                                {entry.error && (
                                    <p className="result-message error">
                                        {entry.error}
                                    </p>
                                )}
                                {(entry.warnings ?? []).map((warning, index) => (
                                    <p
                                        className="result-message warning"
                                        key={`${index}-${warning}`}
                                    >
                                        {warning}
                                    </p>
                                ))}
                                {entry.copiedSourcePath && (
                                    <button className="quiet-button" onClick={() => openKnowledgePath(entry.copiedSourcePath!)}>
                                        원본 열기
                                    </button>
                                )}
                                {entry.markdownPath && (
                                    <>
                                        <button className="quiet-button" onClick={() => openKnowledgePath(entry.markdownPath!)}>
                                            결과 열기
                                        </button>
                                        <button className="quiet-button" onClick={() => openKnowledgePath(parentPath(entry.markdownPath!))}>
                                            결과 폴더
                                        </button>
                                    </>
                                )}
                                {entry.extractionPath && (
                                    <button className="quiet-button" onClick={() => showExtraction(entry.extractionPath!)}>
                                        로컬 추출
                                    </button>
                                )}
                                {entry.comparison && (
                                    <button className="quiet-button" onClick={() => setPreview(entry.comparison!)}>
                                        변경점 비교
                                    </button>
                                )}
                                {canRetryHistoryStatus(entry.status) && (
                                    <button className="quiet-button" onClick={() => retryJobs([entry.jobId])} disabled={busy}>
                                        다시 시도
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                    <div className="log-heading">
                        <span className="eyebrow">진행 상황</span>
                        <h2>처리 로그</h2>
                    </div>
                    <div className="log-view">
                        {logs.length === 0 ? (
                            <span>아직 작업이 없습니다.</span>
                        ) : logs.map((entry, index) => <div key={`${index}-${entry}`}>{entry}</div>)}
                    </div>
                    <div className="history-heading">
                        <div>
                            <span className="eyebrow">작업 기록</span>
                            <h2>최근 작업</h2>
                        </div>
                        <RefreshButton
                            onRefresh={refreshHistory}
                            label="이력 새로고침"
                        />
                    </div>
                    <div className="history-list">
                        {history.length === 0 ? (
                            <span className="history-empty">저장된 작업 이력이 없습니다.</span>
                        ) : history.map((entry) => (
                            <article className="history-item" key={entry.jobId}>
                                <div>
                                    <strong title={entry.originalPath}>{entry.fileName}</strong>
                                    <span>{new Date(entry.startedAt).toLocaleString("ko-KR")}</span>
                                </div>
                                <span className={`history-status ${entry.status}`}>
                                    {STATUS_LABELS[entry.status] ?? entry.status}
                                </span>
                                {entry.error && (
                                    <p
                                        className="history-error"
                                        title={entry.error}
                                    >
                                        {entry.error}
                                    </p>
                                )}
                                {entry.extractionPath && (
                                    <button onClick={() => showExtraction(entry.extractionPath!)}>추출</button>
                                )}
                                {canRetryHistoryStatus(entry.status) && (
                                    <button
                                        onClick={() => retryJobs([entry.jobId])}
                                        disabled={busy || (
                                            entry.mode === "local-and-codex" &&
                                            !aiConsent
                                        )}
                                        title={
                                            entry.mode === "local-and-codex" && !aiConsent
                                                ? "AI 처리 동의가 필요합니다."
                                                : undefined
                                        }
                                    >
                                        재시도
                                    </button>
                                )}
                                {canReanalyzeHistory(entry) && (
                                    <button
                                        onClick={() => retryJobs([entry.jobId])}
                                        disabled={
                                            busy ||
                                            !aiConsent ||
                                            account?.authMode !== "chatgpt"
                                        }
                                        title={
                                            account?.authMode !== "chatgpt"
                                                ? "ChatGPT 로그인이 필요합니다."
                                                : !aiConsent
                                                    ? "AI 처리 동의가 필요합니다."
                                                    : undefined
                                        }
                                    >
                                        AI 다시 분석
                                    </button>
                                )}
                            </article>
                        ))}
                    </div>
                </aside>
            </section>
        </main>
    );
}
