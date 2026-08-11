import type { ImportHistoryRecord } from "@knowledge/shared";

const RETRYABLE_STATUSES = new Set([
    "failed",
    "awaiting-ai",
    "cancelled"
]);
const REANALYZABLE_STATUSES = new Set([
    "completed",
    "review-required"
]);

export function canRetryHistoryStatus(status: string): boolean {
    return RETRYABLE_STATUSES.has(status);
}

export function canReanalyzeHistory(
    entry: Pick<ImportHistoryRecord, "mode" | "status">
): boolean {
    return (
        entry.mode === "local-and-codex" &&
        REANALYZABLE_STATUSES.has(entry.status)
    );
}
