import path from "node:path";
import { describe, expect, it } from "vitest";
import {
    assertExtractionPreviewPath,
    assertMarkdownPreviewPath,
    assertOpenableKnowledgePath
} from "./path-policy";

describe("Desktop 결과 경로 정책", () => {
    const root = path.resolve("C:\\knowledge");

    it("Importer extraction JSON만 미리보게 한다", () => {
        expect(() => assertExtractionPreviewPath(
            root,
            path.join(
                root,
                "공통",
                ".knowledge-importer",
                "extractions",
                "job.json"
            )
        )).not.toThrow();
        expect(() => assertExtractionPreviewPath(
            root,
            path.join(root, "공통", "private.json")
        )).toThrow("Importer가 생성한");
    });

    it("document 폴더와 기존 문서 폴더의 Markdown만 미리보게 한다", () => {
        expect(() => assertMarkdownPreviewPath(
            root,
            path.join(root, "공통", "document", "메모.md")
        )).not.toThrow();
        expect(() => assertMarkdownPreviewPath(
            root,
            path.join(root, "기존", "문서", "메모.md")
        )).not.toThrow();
        expect(() => assertMarkdownPreviewPath(
            root,
            path.join(root, ".obsidian", "plugin.md")
        )).toThrow("document Markdown");
        expect(() => assertMarkdownPreviewPath(
            root,
            path.join(root, "공통", "source", "메모.md")
        )).toThrow("document Markdown");
    });

    it("지원 원본·문서 파일과 디렉터리만 열게 한다", () => {
        expect(() => assertOpenableKnowledgePath(
            root,
            path.join(root, "공통", "source", "메모.txt"),
            false
        )).not.toThrow();
        expect(() => assertOpenableKnowledgePath(
            root,
            path.join(root, "공통", "document"),
            true
        )).not.toThrow();
        expect(() => assertOpenableKnowledgePath(
            root,
            path.join(root, "기존", "원본", "메모.txt"),
            false
        )).not.toThrow();
        expect(() => assertOpenableKnowledgePath(
            root,
            path.join(root, ".obsidian"),
            true
        )).toThrow("결과 document 폴더");
        expect(() => assertOpenableKnowledgePath(
            root,
            path.join(root, "공통", "source", "실행.exe"),
            false
        )).toThrow("문서·이미지 형식");
        expect(() => assertOpenableKnowledgePath(
            root,
            path.join(root, "공통", "source", "보존문서.hwp"),
            false
        )).not.toThrow();
        expect(() => assertOpenableKnowledgePath(
            root,
            path.join(root, ".knowledge-importer", "debug.log"),
            false
        )).toThrow("source 또는 document");
    });
});
