export const SUPPORTED_EXTENSIONS = [
    ".txt",
    ".md",
    ".csv",
    ".docx",
    ".xlsx",
    ".pptx",
    ".pdf",
    ".jpg",
    ".jpeg",
    ".png",
    ".webp"
] as const;

export type SupportedExtension = typeof SUPPORTED_EXTENSIONS[number];

export const IMPORT_MODES = [
    "copy-only",
    "local-only",
    "local-and-codex"
] as const;

export type ImportMode = typeof IMPORT_MODES[number];

export const IMPORT_STATUSES = [
    "queued",
    "fetching",
    "copying",
    "extracting",
    "preparing-ai",
    "analyzing",
    "generating-markdown",
    "saving",
    "completed",
    "review-required",
    "awaiting-ai",
    "failed",
    "cancelled"
] as const;

export type ImportStatus = typeof IMPORT_STATUSES[number];

export const SOURCE_CONFLICT_POLICIES = [
    "cancel",
    "overwrite",
    "new-version",
    "skip-if-identical"
] as const;

export type SourceConflictPolicy = typeof SOURCE_CONFLICT_POLICIES[number];

export const MARKDOWN_CONFLICT_POLICIES = [
    "cancel",
    "overwrite",
    "new-version",
    "compare",
    "merge"
] as const;

export type MarkdownConflictPolicy = typeof MARKDOWN_CONFLICT_POLICIES[number];

export interface FileCandidate {
    path: string;
    name: string;
    extension: string;
    size: number;
    supported: boolean;
}

export interface ImportRequest {
    batchId: string;
    sourcePaths: string[];
    projectPath: string;
    mode: ImportMode;
    aiConsent?: boolean;
    sourceConflictPolicy: SourceConflictPolicy;
    markdownConflictPolicy: MarkdownConflictPolicy;
    forceReanalyze?: boolean;
    retryOfJobId?: string;
    retryCount?: number;
}

export interface PublicUrlImportRequest {
    batchId: string;
    urls: string[];
    projectPath: string;
    mode: ImportMode;
    aiConsent?: boolean;
    sourceConflictPolicy: SourceConflictPolicy;
    markdownConflictPolicy: MarkdownConflictPolicy;
    forceReanalyze?: boolean;
    retryOfJobId?: string;
    retryCount?: number;
}

export interface ImportProgress {
    jobId: string;
    sourcePath: string;
    status: ImportStatus;
    message?: string;
    error?: string;
}

export interface ImportResult {
    jobId: string;
    sourcePath: string;
    copiedSourcePath?: string;
    markdownPath?: string;
    extractionPath?: string;
    sourceHash?: string;
    threadId?: string;
    converter?: string;
    warnings?: string[];
    comparison?: string;
    duplicateOfJobId?: string;
    sourceKind?: "file" | "public-url";
    requestedUrl?: string;
    finalUrl?: string;
    status: ImportStatus;
    error?: string;
}

export interface ImportHistoryRecord {
    jobId: string;
    batchId: string;
    originalPath: string;
    copiedSourcePath?: string;
    markdownPath?: string;
    extractionPath?: string;
    fileName: string;
    extension: string;
    fileSize: number;
    sourceHash?: string;
    projectPath: string;
    startedAt: string;
    completedAt?: string;
    status: ImportStatus;
    error?: string;
    retryCount: number;
    retryOfJobId?: string;
    codexThreadId?: string;
    converter?: string;
    documentStatus?: string;
    sourceKind?: "file" | "public-url";
    requestedUrl?: string;
    finalUrl?: string;
    fetchedAt?: string;
    contentType?: string;
    redirectCount?: number;
    mode: ImportMode;
    sourceConflictPolicy: SourceConflictPolicy;
    markdownConflictPolicy: MarkdownConflictPolicy;
}

export interface ChatGptAccount {
    type: "chatgpt";
    email?: string;
    planType?: string;
}

export interface CodexAccountState {
    account: ChatGptAccount | null;
    requiresOpenaiAuth: boolean;
    authMode: "chatgpt" | null;
    planType?: string | null;
}

export interface RateLimitWindow {
    usedPercent: number;
    windowDurationMins: number;
    resetsAt: number;
}

export interface CodexRateLimits {
    primary: RateLimitWindow | null;
    secondary: RateLimitWindow | null;
    rateLimitReachedType: string | null;
}

export interface BrowserLoginStart {
    type: "chatgpt";
    loginId: string;
    authUrl: string;
}

export interface DeviceLoginStart {
    type: "chatgptDeviceCode";
    loginId: string;
    verificationUrl: string;
    userCode: string;
}

export interface KnowledgeSettings {
    knowledgeRoot: string;
}

export interface HistoryRetryRequest {
    batchId: string;
    jobIds: string[];
    aiConsent?: boolean;
    sourceConflictPolicy: SourceConflictPolicy;
    markdownConflictPolicy: MarkdownConflictPolicy;
}

export interface DesktopApi {
    getSettings(): Promise<KnowledgeSettings>;
    chooseKnowledgeRoot(): Promise<string | null>;
    listProjects(): Promise<string[]>;
    getAccount(): Promise<CodexAccountState>;
    startBrowserLogin(): Promise<BrowserLoginStart>;
    startDeviceLogin(): Promise<DeviceLoginStart>;
    waitForLogin(loginId: string): Promise<void>;
    cancelLogin(loginId: string): Promise<void>;
    getRateLimits(): Promise<CodexRateLimits | null>;
    logout(): Promise<void>;
    chooseFiles(): Promise<FileCandidate[]>;
    inspectDroppedFiles(files: File[]): Promise<FileCandidate[]>;
    importFiles(request: ImportRequest): Promise<ImportResult[]>;
    importPublicUrls(request: PublicUrlImportRequest): Promise<ImportResult[]>;
    cancelImport(batchId: string): Promise<void>;
    listHistory(limit?: number): Promise<ImportHistoryRecord[]>;
    retryHistory(request: HistoryRetryRequest): Promise<ImportResult[]>;
    readExtraction(filePath: string): Promise<string>;
    readMarkdown(filePath: string): Promise<string>;
    openPath(filePath: string): Promise<string>;
    onImportProgress(listener: (progress: ImportProgress) => void): () => void;
}
