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
    analysisWorkspacePath,
    assertPathInside,
    assertSelectableProjectPath,
    deriveProjectMetadata,
    ensureProjectDirectories,
    escapeMarkdownLabel,
    extractMarkdownLinks,
    isPathInside,
    listProjectPaths,
    sanitizeFileName,
    toPosixRelativeLink,
    validateLocalMarkdownLinks
} from "./paths";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});

describe("Knowledge 경로", () => {
    it("루트 내부와 외부를 구분한다", () => {
        const root = path.resolve("C:\\knowledge");

        expect(isPathInside(root, path.join(root, "회사", "프로젝트"))).toBe(true);
        expect(isPathInside(root, path.resolve(root, "..", "outside"))).toBe(false);
        expect(() => assertPathInside(root, path.resolve(root, "..", "outside"))).toThrow("루트 밖");
    });

    it("AI 분석 작업영역은 batch ID 내용과 무관하게 프로젝트 내부에 만든다", () => {
        const project = path.resolve("C:\\knowledge", "회사", "프로젝트");
        const first = analysisWorkspacePath(project, "../../outside");
        const second = analysisWorkspacePath(project, "../../outside");

        expect(first).toBe(second);
        expect(first).toContain(
            path.join(project, ".knowledge-importer", "analysis")
        );
        expect(first).not.toContain("outside");
        expect(assertPathInside(project, first)).toBe(first);
    });

    it("프로젝트 내부 폴더를 생성한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-core-"));
        temporaryRoots.push(root);
        const project = path.join(root, "회사", "A회사", "프로젝트");
        await mkdir(project, { recursive: true });

        const directories = await ensureProjectDirectories(root, project);

        expect(directories.sources).toBe(path.join(project, "source"));
        expect(directories.documents).toBe(path.join(project, "document"));
    });

    it("내부 관리 폴더와 그 하위 경로를 프로젝트로 선택하지 못하게 한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-core-"));
        temporaryRoots.push(root);
        const project = path.join(root, "프로젝트");
        const internal = path.join(project, "document", "중첩");
        await mkdir(internal, {
            recursive: true
        });

        await expect(assertSelectableProjectPath(
            root,
            internal
        )).rejects.toThrow("내부 관리 폴더");
        await expect(ensureProjectDirectories(
            root,
            internal
        )).rejects.toThrow("내부 관리 폴더");
    });

    it("프로젝트 내부 쓰기 폴더의 외부 junction을 생성 전에 차단한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-core-"));
        const outside = await mkdtemp(path.join(tmpdir(), "knowledge-outside-"));
        temporaryRoots.push(root, outside);
        const project = path.join(root, "프로젝트");
        await mkdir(project, { recursive: true });
        try {
            await symlink(outside, path.join(project, "source"), "junction");
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "EPERM") {
                return;
            }
            throw error;
        }

        await expect(
            ensureProjectDirectories(root, project)
        ).rejects.toThrow("루트 밖");
    });

    it("파일명을 정제하고 Windows 예약 이름을 거부한다", () => {
        expect(sanitizeFileName("규칙:초안?.docx")).toBe("규칙_초안_.docx");
        expect(() => sanitizeFileName("CON.txt")).toThrow("예약");
        expect(() => sanitizeFileName("..")).toThrow("유효");
    });

    it("Markdown 링크 label의 대괄호와 줄바꿈을 안전하게 이스케이프한다", () => {
        expect(escapeMarkdownLabel("문서[최종]\\검토\n완료.txt"))
            .toBe("문서\\[최종\\]\\\\검토 완료.txt");
    });

    it("표준 Markdown 상대 링크를 만든다", () => {
        const documents = path.join("C:\\knowledge", "공통", "document");
        const source = path.join("C:\\knowledge", "공통", "source", "코딩 규칙 #1?.docx");

        expect(toPosixRelativeLink(documents, source)).toBe("../source/%EC%BD%94%EB%94%A9%20%EA%B7%9C%EC%B9%99%20%231%3F.docx");
    });

    it("명시적인 회사 경로에서만 프로젝트 메타데이터를 만든다", () => {
        const root = path.resolve("C:\\knowledge");

        expect(deriveProjectMetadata(
            root,
            path.join(root, "회사", "A회사", "프로젝트")
        )).toEqual({
            project: "프로젝트",
            company: "A회사",
            tags: ["회사", "A회사", "프로젝트"]
        });
        expect(deriveProjectMetadata(
            root,
            path.join(root, "공통", "운영")
        )).toEqual({
            project: "운영",
            tags: ["공통", "운영"]
        });
        expect(deriveProjectMetadata(
            root,
            path.join(root, "company", "korea")
        )).toEqual({
            project: "korea",
            tags: ["company", "korea"]
        });
        expect(deriveProjectMetadata(
            root,
            path.join(root, "study", "ai")
        )).toEqual({
            project: "ai",
            tags: ["study", "ai"]
        });
    });

    it("코드 블록을 제외하고 괄호가 있는 Markdown 링크를 찾는다", () => {
        const markdown = [
            "![이미지](assets/구성도_(최종).png)",
            "[원본](../source/문서.txt)",
            "`[코드](missing.txt)`",
            "```md",
            "[예시](missing.md)",
            "```"
        ].join("\n");

        expect(extractMarkdownLinks(markdown)).toEqual([
            {
                destination: "assets/구성도_(최종).png",
                image: true
            },
            {
                destination: "../source/문서.txt",
                image: false
            }
        ]);
    });

    it("프로젝트 안의 실제 로컬 링크만 허용한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-links-"));
        temporaryRoots.push(root);
        const project = path.join(root, "회사", "A회사", "프로젝트");
        const documents = path.join(project, "document");
        const sources = path.join(project, "source");
        const assets = path.join(documents, "assets");
        await Promise.all([
            mkdir(assets, { recursive: true }),
            mkdir(sources, { recursive: true }),
            writeFile(path.join(root, "outside.txt"), "외부", "utf8")
        ]);
        await Promise.all([
            writeFile(path.join(sources, "원본 #1.txt"), "원본", "utf8"),
            writeFile(path.join(assets, "이미지 (1).png"), "asset", "utf8")
        ]);
        const markdownPath = path.join(documents, "문서.md");
        const valid = [
            "[원본](../source/%EC%9B%90%EB%B3%B8%20%231.txt)",
            "![이미지](assets/%EC%9D%B4%EB%AF%B8%EC%A7%80%20(1).png)",
            "<img src=\"assets/%EC%9D%B4%EB%AF%B8%EC%A7%80%20(1).png\">",
            "[웹](https://example.com/path)",
            "[문단](#section)"
        ].join("\n");

        await expect(validateLocalMarkdownLinks(
            valid,
            markdownPath,
            project
        )).resolves.toBeUndefined();
        await expect(validateLocalMarkdownLinks(
            "[누락](missing.txt)",
            markdownPath,
            project
        )).rejects.toThrow("대상이 없습니다");
        await expect(validateLocalMarkdownLinks(
            "[외부](../../../outside.txt)",
            markdownPath,
            project
        )).rejects.toThrow("루트 밖");
        await expect(validateLocalMarkdownLinks(
            "[파일](file:///C:/Windows/win.ini)",
            markdownPath,
            project
        )).rejects.toThrow("file:");
        await expect(validateLocalMarkdownLinks(
            "[스크립트](javascript:alert(1))",
            markdownPath,
            project
        )).rejects.toThrow("허용되지 않는");
        await expect(validateLocalMarkdownLinks(
            "![인라인](data:image/png;base64,AAAA)",
            markdownPath,
            project
        )).rejects.toThrow("허용되지 않는");
        await expect(validateLocalMarkdownLinks(
            "![원격 추적 이미지](https://example.com/pixel.png)",
            markdownPath,
            project
        )).rejects.toThrow("원격 Markdown 이미지");
        await expect(validateLocalMarkdownLinks(
            "<img src=\"https://example.com/pixel.png\">",
            markdownPath,
            project
        )).rejects.toThrow("원격 HTML 미디어");
        await expect(validateLocalMarkdownLinks(
            "<script>alert('unsafe')</script>",
            markdownPath,
            project
        )).rejects.toThrow("HTML 태그");
        await expect(validateLocalMarkdownLinks(
            "<img src=\"assets/missing.png\">",
            markdownPath,
            project
        )).rejects.toThrow("대상이 없습니다");
        await expect(validateLocalMarkdownLinks(
            "<a href=\"javascript:alert(1)\">unsafe</a>",
            markdownPath,
            project
        )).rejects.toThrow("허용되지 않는");
    });

    it("내부 폴더를 제외하고 임의 깊이 프로젝트를 나열한다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-core-"));
        temporaryRoots.push(root);
        await Promise.all([
            mkdir(path.join(root, "회사", "A회사", "프로젝트"), { recursive: true }),
            mkdir(path.join(root, "회사", "A회사", "프로젝트", "source"), { recursive: true }),
            mkdir(path.join(root, "회사", "A회사", "프로젝트", "document"), { recursive: true }),
            mkdir(path.join(root, "회사", "A회사", "프로젝트", "원본"), { recursive: true }),
            mkdir(path.join(root, "회사", "A회사", "프로젝트", "문서"), { recursive: true })
        ]);

        const projects = await listProjectPaths(root);

        expect(projects).toContain(path.join(root, "회사", "A회사", "프로젝트"));
        expect(projects.some((entry) => entry.endsWith(`${path.sep}source`))).toBe(false);
        expect(projects.some((entry) => entry.endsWith(`${path.sep}document`))).toBe(false);
        expect(projects.some((entry) => entry.endsWith(`${path.sep}원본`))).toBe(false);
        expect(projects.some((entry) => entry.endsWith(`${path.sep}문서`))).toBe(false);
    });

    it("테스트 준비 파일을 생성할 수 있다", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "knowledge-core-"));
        temporaryRoots.push(root);
        const filePath = path.join(root, "sample.txt");
        await writeFile(filePath, "sample", "utf8");
        expect(isPathInside(root, filePath)).toBe(true);
    });
});
