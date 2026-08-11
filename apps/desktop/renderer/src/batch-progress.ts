import type {
    ImportProgress,
    ImportStatus
} from "@knowledge/shared";

export interface BatchProgressItem {
    key: string;
    label: string;
}

export interface BatchProgressSummary {
    total: number;
    processed: number;
    percentage: number;
    remaining: number;
    completed: number;
    reviewRequired: number;
    awaitingAi: number;
    failed: number;
    cancelled: number;
    activeItem?: BatchProgressItem;
    activeStatus?: ImportStatus;
}

const TERMINAL_STATUSES = new Set<ImportStatus>([
    "completed",
    "review-required",
    "awaiting-ai",
    "failed",
    "cancelled"
]);

export function isTerminalImportStatus(status: ImportStatus | undefined): boolean {
    return status !== undefined && TERMINAL_STATUSES.has(status);
}

export function summarizeBatchProgress(
    items: BatchProgressItem[],
    progress: Record<string, ImportProgress>
): BatchProgressSummary {
    let completed = 0;
    let reviewRequired = 0;
    let awaitingAi = 0;
    let failed = 0;
    let cancelled = 0;
    let activeItem: BatchProgressItem | undefined;
    let activeStatus: ImportStatus | undefined;

    for (const item of items) {
        const status = progress[item.key]?.status;
        if (status === "completed") {
            completed += 1;
        } else if (status === "review-required") {
            reviewRequired += 1;
        } else if (status === "awaiting-ai") {
            awaitingAi += 1;
        } else if (status === "failed") {
            failed += 1;
        } else if (status === "cancelled") {
            cancelled += 1;
        } else if (status && !activeItem) {
            activeItem = item;
            activeStatus = status;
        }
    }

    const total = items.length;
    const processed = completed + reviewRequired + awaitingAi + failed + cancelled;
    const percentage = total === 0
        ? 0
        : Math.min(100, Math.round((processed / total) * 100));

    return {
        total,
        processed,
        percentage,
        remaining: Math.max(0, total - processed),
        completed,
        reviewRequired,
        awaitingAi,
        failed,
        cancelled,
        ...(activeItem ? { activeItem } : {}),
        ...(activeStatus ? { activeStatus } : {})
    };
}
