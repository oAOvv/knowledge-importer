import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
    chunkText,
    extractFile,
    UnsupportedFileFormatError
} from "./extract";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});

async function temporaryFile(name: string, contents: string): Promise<string> {
    const root = await mkdtemp(path.join(tmpdir(), "knowledge-converter-"));
    temporaryRoots.push(root);
    const filePath = path.join(root, name);
    await writeFile(filePath, contents, "utf8");
    return filePath;
}

describe("로컬 변환기", () => {
    it("대용량 텍스트를 지정 길이 이하의 의미 단위로 분할한다", () => {
        const text = Array.from({
            length: 30
        }, (_, index) => `문단 ${index + 1}\n${"내용 ".repeat(8)}`).join("\n\n");
        const chunks = chunkText(text, 120);

        expect(chunks.length).toBeGreaterThan(1);
        expect(chunks.every((chunk) => chunk.length <= 120)).toBe(true);
        expect(chunks.join("\n\n")).toContain("문단 1");
        expect(chunks.join("\n\n")).toContain("문단 30");
    });

    it("TXT의 원문을 Markdown 구조로 보존한다", async () => {
        const filePath = await temporaryFile("규칙.txt", "첫 문단\n\n둘째 문단");
        const result = await extractFile(filePath);

        expect(result.documentType).toBe("텍스트");
        expect(result.content).toContain("# 규칙");
        expect(result.content).toContain("첫 문단");
    });

    it("기존 Markdown 문법을 보존한다", async () => {
        const filePath = await temporaryFile("기존.md", "# 기존\n\n- 항목");
        const result = await extractFile(filePath);

        expect(result.content).toBe("# 기존\n\n- 항목");
    });

    it("CSV를 표본과 통계로 변환한다", async () => {
        const filePath = await temporaryFile(
            "사용자.csv",
            "이름,점수\n가나다,10\n라마바,20\n"
        );
        const result = await extractFile(filePath);

        expect(result.content).toContain("- 열 수: 2");
        expect(result.content).toContain("- 데이터 행 수: 2");
        expect(result.content).toContain("| 가나다 | 10 |");
    });

    it("CSV의 세미콜론 구분자를 감지한다", async () => {
        const filePath = await temporaryFile(
            "유럽형.csv",
            "이름;점수\n가나다;10\n라마바;20\n"
        );
        const result = await extractFile(filePath);

        expect(result.content).toContain("감지한 구분자: 세미콜론 (;)");
        expect(result.content).toContain("| 가나다 | 10 |");
    });

    it("지원하지 않는 형식을 성공 처리하지 않는다", async () => {
        const filePath = await temporaryFile("문서.hwp", "not-a-hwp");

        await expect(extractFile(filePath)).rejects.toBeInstanceOf(UnsupportedFileFormatError);
    });
});
