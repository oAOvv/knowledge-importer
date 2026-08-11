import {
    describe,
    expect,
    it
} from "vitest";
import { selectRetrySource } from "./history-retry";

const record = {
    copiedSourcePath: "C:\\knowledge\\프로젝트\\source\\문서.txt",
    fileName: "문서.txt",
    originalPath: "D:\\외부\\문서.txt"
};

describe("history retry source", () => {
    it("prefers the preserved Knowledge source copy", async () => {
        const selected = await selectRetrySource(
            record,
            async () => true
        );

        expect(selected).toBe(record.copiedSourcePath);
    });

    it("falls back to the original path only when no copy is available", async () => {
        const selected = await selectRetrySource(
            record,
            async (filePath) => filePath === record.originalPath
        );

        expect(selected).toBe(record.originalPath);
    });

    it("fails clearly when neither source exists", async () => {
        await expect(selectRetrySource(
            record,
            async () => false
        )).rejects.toThrow("재시도할 원본 파일");
    });
});
