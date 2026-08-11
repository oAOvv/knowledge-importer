import {
    describe,
    expect,
    it
} from "vitest";
import {
    canReanalyzeHistory,
    canRetryHistoryStatus
} from "./history-actions";

describe("history actions", () => {
    it("offers retry only for incomplete terminal states", () => {
        expect(canRetryHistoryStatus("failed")).toBe(true);
        expect(canRetryHistoryStatus("awaiting-ai")).toBe(true);
        expect(canRetryHistoryStatus("cancelled")).toBe(true);
        expect(canRetryHistoryStatus("completed")).toBe(false);
    });

    it("offers AI reanalysis for completed Codex jobs", () => {
        expect(canReanalyzeHistory({
            mode: "local-and-codex",
            status: "completed"
        })).toBe(true);
        expect(canReanalyzeHistory({
            mode: "local-and-codex",
            status: "review-required"
        })).toBe(true);
    });

    it("does not label local-only or incomplete jobs as AI reanalysis", () => {
        expect(canReanalyzeHistory({
            mode: "local-only",
            status: "completed"
        })).toBe(false);
        expect(canReanalyzeHistory({
            mode: "local-and-codex",
            status: "failed"
        })).toBe(false);
    });
});
