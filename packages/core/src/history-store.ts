import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync, type StatementResultingChanges } from "node:sqlite";
import type {
    ImportHistoryRecord,
    ImportMode,
    ImportStatus,
    MarkdownConflictPolicy,
    SourceConflictPolicy
} from "@knowledge/shared";

interface CreateJobInput {
    jobId: string;
    batchId: string;
    originalPath: string;
    fileName: string;
    extension: string;
    projectPath: string;
    mode: ImportMode;
    sourceConflictPolicy: SourceConflictPolicy;
    markdownConflictPolicy: MarkdownConflictPolicy;
    retryCount?: number;
    retryOfJobId?: string;
    sourceKind?: "file" | "public-url";
    requestedUrl?: string;
    finalUrl?: string;
    fetchedAt?: string;
    contentType?: string;
    redirectCount?: number;
}

export interface JobUpdate {
    copiedSourcePath?: string | null;
    markdownPath?: string | null;
    extractionPath?: string | null;
    fileSize?: number;
    sourceHash?: string | null;
    completedAt?: string | null;
    status?: ImportStatus;
    error?: string | null;
    retryCount?: number;
    codexThreadId?: string | null;
    converter?: string | null;
    documentStatus?: string | null;
    fileName?: string;
    sourceKind?: "file" | "public-url";
    requestedUrl?: string | null;
    finalUrl?: string | null;
    fetchedAt?: string | null;
    contentType?: string | null;
    redirectCount?: number;
}

type DatabaseRow = Record<string, string | number | null>;

const TRANSIENT_STATUSES: ImportStatus[] = [
    "queued",
    "fetching",
    "copying",
    "extracting",
    "preparing-ai",
    "analyzing",
    "generating-markdown",
    "saving"
];

function rowToRecord(row: DatabaseRow): ImportHistoryRecord {
    return {
        jobId: String(row.job_id),
        batchId: String(row.batch_id),
        originalPath: String(row.original_path),
        ...(row.copied_source_path ? { copiedSourcePath: String(row.copied_source_path) } : {}),
        ...(row.markdown_path ? { markdownPath: String(row.markdown_path) } : {}),
        ...(row.extraction_path ? { extractionPath: String(row.extraction_path) } : {}),
        fileName: String(row.file_name),
        extension: String(row.extension),
        fileSize: Number(row.file_size),
        ...(row.source_hash ? { sourceHash: String(row.source_hash) } : {}),
        projectPath: String(row.project_path),
        startedAt: String(row.started_at),
        ...(row.completed_at ? { completedAt: String(row.completed_at) } : {}),
        status: String(row.status) as ImportStatus,
        ...(row.error ? { error: String(row.error) } : {}),
        retryCount: Number(row.retry_count),
        ...(row.retry_of_job_id ? { retryOfJobId: String(row.retry_of_job_id) } : {}),
        ...(row.codex_thread_id ? { codexThreadId: String(row.codex_thread_id) } : {}),
        ...(row.converter ? { converter: String(row.converter) } : {}),
        ...(row.document_status ? { documentStatus: String(row.document_status) } : {}),
        sourceKind: row.source_kind === "public-url" ? "public-url" : "file",
        ...(row.requested_url ? { requestedUrl: String(row.requested_url) } : {}),
        ...(row.final_url ? { finalUrl: String(row.final_url) } : {}),
        ...(row.fetched_at ? { fetchedAt: String(row.fetched_at) } : {}),
        ...(row.content_type ? { contentType: String(row.content_type) } : {}),
        ...(row.redirect_count !== null && row.redirect_count !== undefined
            ? { redirectCount: Number(row.redirect_count) }
            : {}),
        mode: String(row.mode) as ImportMode,
        sourceConflictPolicy: String(row.source_conflict_policy) as SourceConflictPolicy,
        markdownConflictPolicy: String(row.markdown_conflict_policy) as MarkdownConflictPolicy
    };
}

export class ImportHistoryStore {
    private readonly database: DatabaseSync;

    private constructor(databasePath: string) {
        this.database = new DatabaseSync(databasePath);
        this.database.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            CREATE TABLE IF NOT EXISTS import_jobs (
                job_id TEXT PRIMARY KEY,
                batch_id TEXT NOT NULL,
                original_path TEXT NOT NULL,
                copied_source_path TEXT,
                markdown_path TEXT,
                extraction_path TEXT,
                file_name TEXT NOT NULL,
                extension TEXT NOT NULL,
                file_size INTEGER NOT NULL DEFAULT 0,
                source_hash TEXT,
                project_path TEXT NOT NULL,
                started_at TEXT NOT NULL,
                completed_at TEXT,
                status TEXT NOT NULL,
                error TEXT,
                retry_count INTEGER NOT NULL DEFAULT 0,
                retry_of_job_id TEXT,
                codex_thread_id TEXT,
                converter TEXT,
                document_status TEXT,
                source_kind TEXT NOT NULL DEFAULT 'file',
                requested_url TEXT,
                final_url TEXT,
                fetched_at TEXT,
                content_type TEXT,
                redirect_count INTEGER,
                mode TEXT NOT NULL,
                source_conflict_policy TEXT NOT NULL,
                markdown_conflict_policy TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_import_jobs_project_hash
                ON import_jobs(project_path, source_hash);
            CREATE INDEX IF NOT EXISTS idx_import_jobs_started_at
                ON import_jobs(started_at DESC);
        `);
        this.ensureColumns();
    }

    private ensureColumns(): void {
        const existing = new Set(
            (this.database.prepare("PRAGMA table_info(import_jobs)").all() as DatabaseRow[])
                .map((row) => String(row.name))
        );
        const additions: Record<string, string> = {
            source_kind: "TEXT NOT NULL DEFAULT 'file'",
            requested_url: "TEXT",
            final_url: "TEXT",
            fetched_at: "TEXT",
            content_type: "TEXT",
            redirect_count: "INTEGER"
        };
        for (const [column, definition] of Object.entries(additions)) {
            if (!existing.has(column)) {
                this.database.exec(
                    `ALTER TABLE import_jobs ADD COLUMN ${column} ${definition}`
                );
            }
        }
    }

    public static async open(databasePath: string): Promise<ImportHistoryStore> {
        await mkdir(path.dirname(databasePath), { recursive: true });
        return new ImportHistoryStore(databasePath);
    }

    public close(): void {
        this.database.close();
    }

    public createJob(input: CreateJobInput): void {
        const now = new Date().toISOString();
        this.database.prepare(`
            INSERT INTO import_jobs (
                job_id, batch_id, original_path, file_name, extension,
                project_path, started_at, status, retry_count, retry_of_job_id,
                source_kind, requested_url, final_url, fetched_at, content_type,
                redirect_count, mode, source_conflict_policy,
                markdown_conflict_policy, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            input.jobId,
            input.batchId,
            input.originalPath,
            input.fileName,
            input.extension,
            input.projectPath,
            now,
            "queued",
            input.retryCount ?? 0,
            input.retryOfJobId ?? null,
            input.sourceKind ?? "file",
            input.requestedUrl ?? null,
            input.finalUrl ?? null,
            input.fetchedAt ?? null,
            input.contentType ?? null,
            input.redirectCount ?? null,
            input.mode,
            input.sourceConflictPolicy,
            input.markdownConflictPolicy,
            now
        );
    }

    public updateJob(jobId: string, update: JobUpdate): void {
        const entries = Object.entries(update);
        if (entries.length === 0) {
            return;
        }
        const columnNames: Record<keyof JobUpdate, string> = {
            copiedSourcePath: "copied_source_path",
            markdownPath: "markdown_path",
            extractionPath: "extraction_path",
            fileSize: "file_size",
            sourceHash: "source_hash",
            completedAt: "completed_at",
            status: "status",
            error: "error",
            retryCount: "retry_count",
            codexThreadId: "codex_thread_id",
            converter: "converter",
            documentStatus: "document_status",
            fileName: "file_name",
            sourceKind: "source_kind",
            requestedUrl: "requested_url",
            finalUrl: "final_url",
            fetchedAt: "fetched_at",
            contentType: "content_type",
            redirectCount: "redirect_count"
        };
        const assignments = entries.map(([key]) => `${columnNames[key as keyof JobUpdate]} = ?`);
        const values = entries.map(([, value]) => value ?? null);
        this.database.prepare(`
            UPDATE import_jobs
            SET ${assignments.join(", ")}, updated_at = ?
            WHERE job_id = ?
        `).run(...values, new Date().toISOString(), jobId);
    }

    public getJob(jobId: string): ImportHistoryRecord | undefined {
        const row = this.database.prepare(
            "SELECT * FROM import_jobs WHERE job_id = ?"
        ).get(jobId) as DatabaseRow | undefined;
        return row ? rowToRecord(row) : undefined;
    }

    public listJobs(limit = 100): ImportHistoryRecord[] {
        const safeLimit = Math.max(1, Math.min(Math.floor(limit), 500));
        const rows = this.database.prepare(
            "SELECT * FROM import_jobs ORDER BY started_at DESC LIMIT ?"
        ).all(safeLimit) as DatabaseRow[];
        return rows.map(rowToRecord);
    }

    public findCompletedHash(
        projectPath: string,
        sourceHash: string
    ): ImportHistoryRecord | undefined {
        const row = this.database.prepare(`
            SELECT * FROM import_jobs
            WHERE project_path = ?
                AND source_hash = ?
                AND status IN ('completed', 'review-required')
            ORDER BY started_at DESC
            LIMIT 1
        `).get(projectPath, sourceHash) as DatabaseRow | undefined;
        return row ? rowToRecord(row) : undefined;
    }

    public markInterruptedJobs(): StatementResultingChanges {
        const placeholders = TRANSIENT_STATUSES.map(() => "?").join(", ");
        const now = new Date().toISOString();
        return this.database.prepare(`
            UPDATE import_jobs
            SET status = 'failed',
                error = '앱이 종료되어 완료되지 않은 작업입니다. 다시 시도할 수 있습니다.',
                completed_at = ?,
                updated_at = ?
            WHERE status IN (${placeholders})
        `).run(now, now, ...TRANSIENT_STATUSES);
    }
}
