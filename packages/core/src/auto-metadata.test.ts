import {
    mkdtemp,
    mkdir,
    rm,
    symlink,
    writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
    appendObsidianRelatedLinks,
    createRelatedMarkdownIndex,
    deriveContentTags,
    findRelatedMarkdownNotes
} from "./auto-metadata";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});

describe("automatic metadata", () => {
    it("제목과 본문에서 최대 10개의 내용 태그를 안정적으로 고른다", () => {
        const tags = deriveContentTags({
            title: "Kubernetes 배포 운영 가이드",
            content: [
                "# Kubernetes 배포 운영 가이드",
                "",
                "## Ingress 설정",
                "Kubernetes 클러스터의 Ingress 설정과 배포 절차를 설명합니다.",
                "배포 전 readiness probe와 rollback 정책을 확인합니다."
            ].join("\n"),
            excludedTags: ["운영", "텍스트"]
        });

        expect(tags.length).toBeLessThanOrEqual(10);
        expect(tags).toContain("Kubernetes");
        expect(tags).toContain("Ingress 설정");
        expect(tags).toContain("배포");
        expect(tags).not.toContain("운영");
        expect(new Set(tags.map((entry) => entry.toLocaleLowerCase())).size)
            .toBe(tags.length);
    });

    it("Knowledge 전체에서 관련 문서를 찾고 무관한 문서는 제외한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-related-"));
        temporaryRoots.push(root);
        const relatedDirectory = path.join(root, "resume", "document");
        const unrelatedDirectory = path.join(root, "finance", "document");
        await Promise.all([
            mkdir(relatedDirectory, { recursive: true }),
            mkdir(unrelatedDirectory, { recursive: true })
        ]);
        await Promise.all([
            writeFile(path.join(relatedDirectory, "배포.md"), [
                "---",
                "title: 서비스 배포 안내",
                "---",
                "",
                "# 서비스 배포 안내",
                "",
                "Kubernetes 배포 절차와 Ingress 설정, rollback 정책을 정리합니다."
            ].join("\n"), "utf8"),
            writeFile(path.join(unrelatedDirectory, "예산.md"), [
                "# 월간 예산",
                "",
                "교통비와 식비 지출을 정리합니다."
            ].join("\n"), "utf8"),
            writeFile(path.join(relatedDirectory, "배포#초안.md"), [
                "# 배포 초안",
                "",
                "Kubernetes 배포 절차와 Ingress 설정, rollback 정책을 정리합니다."
            ].join("\n"), "utf8"),
            writeFile(
                path.join(relatedDirectory, "잘못된 UTF-8.md"),
                Buffer.from([0xc3, 0x28])
            )
        ]);

        const content = "Kubernetes 배포 절차와 Ingress 설정, rollback 정책을 확인합니다.";
        const contentTags = deriveContentTags({
            title: "배포 계획",
            content,
            excludedTags: ["study", "ai", "텍스트"]
        });
        const notes = await findRelatedMarkdownNotes({
            knowledgeRoot: root,
            targetMarkdownPath: path.join(root, "study", "ai", "document", "배포 계획.md"),
            title: "배포 계획",
            content,
            contentTags,
            folderTags: ["study", "ai"]
        });

        expect(notes).toHaveLength(1);
        expect(notes[0]).toMatchObject({
            relativePath: "resume/document/배포.md",
            title: "서비스 배포 안내"
        });
    });

    it("Obsidian 그래프가 인식하는 vault 상대 위키 링크를 추가한다", () => {
        const markdown = appendObsidianRelatedLinks("# 새 문서\n\n본문", [
            {
                path: "C:\\knowledge\\resume\\document\\배포.md",
                relativePath: "resume/document/배포.md",
                title: "서비스 배포 안내",
                relevance: 24
            },
            {
                path: "C:\\knowledge\\study\\document\\배포.md",
                relativePath: "study/document/배포.md",
                title: "배포 안내 [학습]",
                relevance: 20
            }
        ]);

        expect(markdown).toContain("## 관련 문서");
        expect(markdown).toContain(
            "[[resume/document/배포|서비스 배포 안내]]"
        );
        expect(markdown).toContain(
            "[[study/document/배포|배포 안내 학습]]"
        );
        expect(markdown.match(/knowledge-importer:related:v1:start/g)).toHaveLength(1);
    });

    it("자동 링크 블록과 코드·URL·위키 링크를 다음 태그 분석에서 제외한다", () => {
        const tags = deriveContentTags({
            title: "실제 주제",
            content: [
                "실제본문용어 실제본문용어",
                "`코드전용어`",
                "https://example.com/URL전용어",
                "<!-- knowledge-importer:related:v1:start -->",
                "## 관련 문서",
                "- [[archive/document/연결전용어|연결전용어]]",
                "<!-- knowledge-importer:related:v1:end -->"
            ].join("\n")
        });

        expect(tags).toContain("실제본문용어");
        expect(tags).not.toContain("코드전용어");
        expect(tags).not.toContain("URL전용어");
        expect(tags).not.toContain("연결전용어");
    });

    it("기존 자동 링크 블록을 중복 없이 교체하고 망가진 블록은 건드리지 않는다", () => {
        const first = appendObsidianRelatedLinks("# 문서\n\n본문", [{
            path: "C:\\knowledge\\a\\document\\첫째.md",
            relativePath: "a/document/첫째.md",
            title: "첫째",
            relevance: 10
        }]);
        const replaced = appendObsidianRelatedLinks(first, [{
            path: "C:\\knowledge\\b\\document\\둘째.md",
            relativePath: "b/document/둘째.md",
            title: "둘째",
            relevance: 12
        }]);

        expect(replaced.match(/knowledge-importer:related:v1:start/g)).toHaveLength(1);
        expect(replaced).not.toContain("a/document/첫째");
        expect(replaced).toContain("b/document/둘째");

        const malformed = "# 문서\n\n<!-- knowledge-importer:related:v1:start -->\n사용자 본문";
        expect(appendObsidianRelatedLinks(malformed, [{
            path: "C:\\knowledge\\c\\document\\셋째.md",
            relativePath: "c/document/셋째.md",
            title: "셋째",
            relevance: 12
        }])).toBe(malformed);
    });

    it("일반 제목 단어 하나만 같은 문서는 연결하지 않는다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-one-term-"));
        temporaryRoots.push(root);
        const documentDirectory = path.join(root, "archive", "document");
        await mkdir(documentDirectory, { recursive: true });
        await writeFile(
            path.join(documentDirectory, "체크리스트.md"),
            "# 배포 체크리스트\n\n배포 일정",
            "utf8"
        );
        const content = "배포 담당자";
        const notes = await findRelatedMarkdownNotes({
            knowledgeRoot: root,
            targetMarkdownPath: path.join(root, "study", "document", "계획.md"),
            title: "배포 계획",
            content,
            contentTags: deriveContentTags({ title: "배포 계획", content }),
            folderTags: ["study"]
        });

        expect(notes).toEqual([]);
    });

    it("강한 후보가 6개여도 경로 순서가 안정적인 상위 5개만 고른다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-top-five-"));
        temporaryRoots.push(root);
        const documentDirectory = path.join(root, "archive", "document");
        await mkdir(documentDirectory, { recursive: true });
        const sourceTerms: string[] = [];
        for (let index = 1; index <= 6; index += 1) {
            const first = `alpha${index}`;
            const second = `beta${index}`;
            sourceTerms.push(first, second);
            await writeFile(
                path.join(documentDirectory, `0${index}.md`),
                `# 후보 ${index}\n\n${first} ${second}`,
                "utf8"
            );
        }
        const content = sourceTerms.join(" ");
        const index = await createRelatedMarkdownIndex(root);
        const notes = index.find({
            targetMarkdownPath: path.join(root, "study", "document", "통합.md"),
            title: "통합 계획",
            content,
            contentTags: deriveContentTags({ title: "통합 계획", content }),
            folderTags: ["study"]
        });

        expect(notes.map((note) => note.relativePath)).toEqual([
            "archive/document/01.md",
            "archive/document/02.md",
            "archive/document/03.md",
            "archive/document/04.md",
            "archive/document/05.md"
        ]);

        const withoutBatchTarget = index.find({
            targetMarkdownPath: path.join(root, "study", "document", "통합.md"),
            title: "통합 계획",
            content,
            contentTags: deriveContentTags({ title: "통합 계획", content }),
            folderTags: ["study"],
            excludedMarkdownPaths: [path.join(documentDirectory, "01.md")]
        });
        expect(withoutBatchTarget.map((note) => note.relativePath)).toEqual([
            "archive/document/02.md",
            "archive/document/03.md",
            "archive/document/04.md",
            "archive/document/05.md",
            "archive/document/06.md"
        ]);
    });

    it("Knowledge 루트 밖을 가리키는 junction 문서는 검색하지 않는다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-related-root-"));
        const outside = await mkdtemp(path.join(tmpdir(), "knowledge-related-outside-"));
        temporaryRoots.push(root, outside);
        const outsideDocument = path.join(outside, "document");
        await mkdir(outsideDocument, { recursive: true });
        await writeFile(path.join(outsideDocument, "외부.md"), [
            "# 외부 배포 문서",
            "",
            "Kubernetes Ingress 배포 rollback"
        ].join("\n"), "utf8");
        try {
            await symlink(outside, path.join(root, "linked-outside"), "junction");
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "EPERM") {
                return;
            }
            throw error;
        }

        const content = "Kubernetes Ingress 배포 rollback";
        const notes = await findRelatedMarkdownNotes({
            knowledgeRoot: root,
            targetMarkdownPath: path.join(root, "study", "document", "새 문서.md"),
            title: "새 배포 문서",
            content,
            contentTags: deriveContentTags({ title: "새 배포 문서", content }),
            folderTags: ["study"]
        });

        expect(notes).toEqual([]);
    });

    it("5 MiB를 넘는 문서는 관련 문서 후보로 읽지 않는다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-large-note-"));
        temporaryRoots.push(root);
        const documentDirectory = path.join(root, "archive", "document");
        await mkdir(documentDirectory, { recursive: true });
        await writeFile(
            path.join(documentDirectory, "대용량.md"),
            "Kubernetes Ingress 배포 ".padEnd(5 * 1024 * 1024 + 1, "x"),
            "utf8"
        );
        const content = "Kubernetes Ingress 배포 rollback";
        const notes = await findRelatedMarkdownNotes({
            knowledgeRoot: root,
            targetMarkdownPath: path.join(root, "study", "document", "새 문서.md"),
            title: "새 배포 문서",
            content,
            contentTags: deriveContentTags({ title: "새 배포 문서", content }),
            folderTags: ["study"]
        });

        expect(notes).toEqual([]);
    });

    it("관련 문서가 없으면 본문을 바꾸지 않는다", () => {
        expect(appendObsidianRelatedLinks("# 문서\n", []))
            .toBe("# 문서");
    });
});
