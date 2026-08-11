import type { ImportProgress } from "@knowledge/shared";
import {
    describe,
    expect,
    it
} from "vitest";
import {
    isTerminalImportStatus,
    summarizeBatchProgress,
    type BatchProgressItem
} from "./batch-progress";

const ITEMS: BatchProgressItem[] = [
    { key: "a", label: "a.txt" },
    { key: "b", label: "b.pdf" },
    { key: "c", label: "c.jpg" },
    { key: "d", label: "d.docx" }
];

function event(sourcePath: string, status: ImportProgress["status"]): ImportProgress {
    return {
        jobId: `job-${sourcePath}`,
        sourcePath,
        status
    };
}

describe("batch progress", () => {
    it("counts only terminal items as processed", () => {
        const summary = summarizeBatchProgress(ITEMS, {
            a: event("a", "completed"),
            b: event("b", "analyzing")
        });

        expect(summary).toMatchObject({
            total: 4,
            processed: 1,
            percentage: 25,
            remaining: 3,
            completed: 1,
            activeItem: ITEMS[1],
            activeStatus: "analyzing"
        });
    });

    it("separates review, AI wait, failure, and cancellation outcomes", () => {
        const summary = summarizeBatchProgress(ITEMS, {
            a: event("a", "review-required"),
            b: event("b", "awaiting-ai"),
            c: event("c", "failed"),
            d: event("d", "cancelled")
        });

        expect(summary).toMatchObject({
            total: 4,
            processed: 4,
            percentage: 100,
            remaining: 0,
            reviewRequired: 1,
            awaitingAi: 1,
            failed: 1,
            cancelled: 1
        });
    });

    it("treats intermediate states as non-terminal", () => {
        expect(isTerminalImportStatus("saving")).toBe(false);
        expect(isTerminalImportStatus("analyzing")).toBe(false);
        expect(isTerminalImportStatus("completed")).toBe(true);
        expect(isTerminalImportStatus("review-required")).toBe(true);
        expect(isTerminalImportStatus("failed")).toBe(true);
    });

    it("returns a safe empty summary", () => {
        expect(summarizeBatchProgress([], {})).toEqual({
            total: 0,
            processed: 0,
            percentage: 0,
            remaining: 0,
            completed: 0,
            reviewRequired: 0,
            awaitingAi: 0,
            failed: 0,
            cancelled: 0
        });
    });
});
