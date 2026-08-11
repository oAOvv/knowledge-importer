import { describe, expect, it } from "vitest";
import {
    createMarkdownDocument,
    stripOuterCodeFence,
    validateMarkdownDocument
} from "./index";

describe("Markdown 문서", () => {
    it("필수 Frontmatter와 본문을 생성한다", () => {
        const markdown = createMarkdownDocument({
            title: "코딩 규칙",
            documentType: "코딩 규칙",
            project: "공통",
            source: "../source/코딩규칙.docx",
            sourceType: ".docx",
            sourceHash: "abc123",
            importedAt: "2026-07-24T12:00:00.000Z",
            status: "generated",
            tags: ["공통", "코딩 규칙"]
        }, "# 코딩 규칙\n\n내용");

        const validation = validateMarkdownDocument(markdown);

        expect(validation.valid).toBe(true);
        expect(validation.metadata?.source).toBe("../source/코딩규칙.docx");
        expect(markdown).toContain("generated_by: Codex");
    });

    it("빈 본문을 거부한다", () => {
        expect(() => createMarkdownDocument({
            title: "빈 문서",
            source: "../source/empty.txt",
            sourceType: ".txt",
            sourceHash: "abc123",
            importedAt: "2026-07-24T12:00:00.000Z",
            status: "generated"
        }, "  ")).toThrow("비어");
    });

    it("응답 전체를 감싼 코드 펜스를 제거한다", () => {
        expect(stripOuterCodeFence("```markdown\n# 제목\n\n본문\n```")).toBe("# 제목\n\n본문");
    });
});
