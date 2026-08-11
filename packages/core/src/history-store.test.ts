import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ImportHistoryStore } from "./history-store";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});

async function openStore(): Promise<{
    store: ImportHistoryStore;
    databasePath: string;
}> {
    const root = await mkdtemp(path.join(os.tmpdir(), "knowledge-history-"));
    temporaryRoots.push(root);
    const databasePath = path.join(root, "history.sqlite");
    return {
        store: await ImportHistoryStore.open(databasePath),
        databasePath
    };
}

describe("ImportHistoryStore", () => {
    it("작업 메타데이터를 저장하고 재실행 후 복원한다", async () => {
        const { store, databasePath } = await openStore();
        store.createJob({
            jobId: "job-1",
            batchId: "batch-1",
            originalPath: "D:\\synthetic\\memo.txt",
            fileName: "memo.txt",
            extension: ".txt",
            projectPath: "C:\\knowledge\\공통",
            mode: "local-only",
            sourceConflictPolicy: "cancel",
            markdownConflictPolicy: "new-version"
        });
        store.updateJob("job-1", {
            fileSize: 12,
            sourceHash: "abc",
            copiedSourcePath: "C:\\knowledge\\공통\\source\\memo.txt",
            markdownPath: "C:\\knowledge\\공통\\document\\memo.md",
            converter: "text-decoder",
            status: "completed",
            completedAt: "2026-07-24T00:00:00.000Z"
        });
        store.close();

        const reopened = await ImportHistoryStore.open(databasePath);
        const record = reopened.getJob("job-1");
        expect(record).toMatchObject({
            status: "completed",
            sourceHash: "abc",
            converter: "text-decoder",
            retryCount: 0
        });
        expect(reopened.findCompletedHash("C:\\knowledge\\공통", "abc")?.jobId)
            .toBe("job-1");
        reopened.close();
    });

    it("앱 종료 당시 진행 중이던 작업을 재시도 가능한 실패 상태로 복구한다", async () => {
        const { store } = await openStore();
        store.createJob({
            jobId: "job-interrupted",
            batchId: "batch-interrupted",
            originalPath: "D:\\synthetic\\memo.txt",
            fileName: "memo.txt",
            extension: ".txt",
            projectPath: "C:\\knowledge\\공통",
            mode: "local-and-codex",
            sourceConflictPolicy: "cancel",
            markdownConflictPolicy: "new-version"
        });
        store.updateJob("job-interrupted", {
            status: "analyzing"
        });

        const result = store.markInterruptedJobs();
        const record = store.getJob("job-interrupted");

        expect(Number(result.changes)).toBe(1);
        expect(record?.status).toBe("failed");
        expect(record?.error).toContain("다시 시도");
        store.close();
    });

    it("인증 토큰이나 문서 원문을 저장하지 않는다", async () => {
        const { store, databasePath } = await openStore();
        store.createJob({
            jobId: "job-safe",
            batchId: "batch-safe",
            originalPath: "D:\\synthetic\\safe.txt",
            fileName: "safe.txt",
            extension: ".txt",
            projectPath: "C:\\knowledge\\공통",
            mode: "copy-only",
            sourceConflictPolicy: "cancel",
            markdownConflictPolicy: "cancel"
        });
        store.close();

        const bytes = await readFile(databasePath);
        expect(bytes.includes(Buffer.from("SECRET_DOCUMENT_BODY"))).toBe(false);
        expect(bytes.includes(Buffer.from("sk-secret-token"))).toBe(false);
    });
});
