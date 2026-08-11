import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { atomicWriteUtf8 } from "./atomic-file";
import { hashFile } from "./hash";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});
describe("원자적 파일 저장", () => {
    it("새 UTF-8 파일을 저장한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-atomic-"));
        temporaryRoots.push(root);
        const destination = path.join(root, "결과.md");

        await atomicWriteUtf8(destination, "# 결과\n");

        expect(await readFile(destination, "utf8")).toBe("# 결과\n");
    });

    it("승인 없는 기존 파일 덮어쓰기를 거부한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-atomic-"));
        temporaryRoots.push(root);
        const destination = path.join(root, "결과.md");
        await writeFile(destination, "사용자 내용", "utf8");

        await expect(atomicWriteUtf8(destination, "새 내용")).rejects.toThrow("승인");
        expect(await readFile(destination, "utf8")).toBe("사용자 내용");
    });

    it("기존 해시가 일치할 때만 교체한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-atomic-"));
        temporaryRoots.push(root);
        const destination = path.join(root, "결과.md");
        await writeFile(destination, "이전 내용", "utf8");
        const existingHash = await hashFile(destination);

        await atomicWriteUtf8(destination, "새 내용", {
            expectedExistingHash: existingHash
        });

        expect(await readFile(destination, "utf8")).toBe("새 내용");
    });
});
