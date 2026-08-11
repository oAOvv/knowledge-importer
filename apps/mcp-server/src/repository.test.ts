import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { KnowledgeRepository } from "./repository";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});

async function createVault(): Promise<{
    root: string;
    outside: string;
    firstNote: string;
}> {
    const root = await mkdtemp(path.join(os.tmpdir(), "knowledge-mcp-vault-"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "knowledge-mcp-outside-"));
    temporaryRoots.push(root, outside);
    const project = path.join(root, "회사", "A회사", "알파");
    const secondProject = path.join(root, "개인", "베타");
    await Promise.all([
        mkdir(path.join(project, "source"), { recursive: true }),
        mkdir(path.join(project, "document"), { recursive: true }),
        mkdir(path.join(secondProject, "document"), { recursive: true })
    ]);
    await writeFile(path.join(project, "source", "구성.txt"), "synthetic source", "utf8");
    const firstNote = path.join(project, "document", "구성.md");
    await writeFile(firstNote, [
        "---",
        "title: 시스템 구성",
        "document_type: 시스템 구성도",
        "project: 알파",
        "source: ../source/구성.txt",
        "source_hash: abc",
        "status: generated",
        "tags:",
        "  - architecture",
        "  - synthetic",
        "---",
        "",
        "# 시스템 구성",
        "",
        "웹 서버에서 API 서버를 거쳐 데이터베이스로 연결된다."
    ].join("\n"), "utf8");
    await writeFile(path.join(secondProject, "document", "회의.md"), [
        "---",
        "title: 구성 회의",
        "document_type: 회의록",
        "tags:",
        "  - architecture",
        "---",
        "",
        "# 구성 회의",
        "",
        "API 배포 순서를 논의했다."
    ].join("\n"), "utf8");
    await writeFile(path.join(outside, "secret.md"), "# vault 밖 비밀", "utf8");
    return { root, outside, firstNote };
}

describe("KnowledgeRepository", () => {
    it("프로젝트, 문서, 검색, 태그, 관련 문서와 원본 존재를 조회한다", async () => {
        const { root } = await createVault();
        const repository = new KnowledgeRepository(root);
        await repository.initialize();

        expect(await repository.listProjects()).toEqual([
            "개인/베타",
            "회사/A회사/알파"
        ]);
        const notes = await repository.listNotes();
        expect(notes).toHaveLength(2);
        expect(notes.every((note) => !("content" in note))).toBe(true);
        const search = await repository.searchNotes("API");
        expect(search).toHaveLength(2);
        expect(search[0]!.relevance).toBeGreaterThan(0);
        expect(await repository.searchByTag("architecture")).toHaveLength(2);
        const related = await repository.findRelatedNotes("회사/A회사/알파/document/구성.md");
        expect(related[0]?.relativePath).toBe("개인/베타/document/회의.md");
        expect(await repository.checkSourceExists("회사/A회사/알파/document/구성.md"))
            .toMatchObject({
                source: "../source/구성.txt",
                exists: true
            });
    });

    it("절대 경로와 경로 순회로 Vault 밖 문서를 읽지 못하게 한다", async () => {
        const { root, outside } = await createVault();
        const repository = new KnowledgeRepository(root);
        await repository.initialize();

        await expect(repository.readNote(path.join(outside, "secret.md")))
            .rejects.toThrow("상대 경로");
        await expect(repository.readNote("../secret.md"))
            .rejects.toThrow("Knowledge 루트 밖");
    });

    it("심볼릭 링크를 통한 Vault 밖 접근을 차단한다", async () => {
        const { root, outside } = await createVault();
        const linkedDirectory = path.join(root, "linked-outside");
        try {
            await symlink(outside, linkedDirectory, "junction");
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "EPERM") {
                return;
            }
            throw error;
        }
        const repository = new KnowledgeRepository(root);
        await repository.initialize();

        expect((await repository.listNotes()).some((note) => (
            note.relativePath.includes("secret")
        ))).toBe(false);
        await expect(repository.readNote("linked-outside/secret.md"))
            .rejects.toThrow(/루트 밖|심볼릭 링크/);
    });

    it("document 밖의 Markdown은 제외하고 잘못된 YAML은 document 안에서 읽는다", async () => {
        const { root } = await createVault();
        const project = path.join(root, "회사", "A회사", "알파");
        await mkdir(path.join(project, "notes"), { recursive: true });
        await Promise.all([
            writeFile(
                path.join(project, "source", "원본메모.md"),
                "# 원본 폴더 Markdown",
                "utf8"
            ),
            writeFile(
                path.join(project, "notes", "임의메모.md"),
                "# document 밖 Markdown",
                "utf8"
            ),
            writeFile(
                path.join(project, "document", "깨진메타.md"),
                "---\ntitle: [닫히지 않음\n---\n\n# 복구 가능한 본문",
                "utf8"
            )
        ]);
        const repository = new KnowledgeRepository(root);
        await repository.initialize();

        const notes = await repository.listNotes();
        expect(notes.some((note) => note.relativePath.includes("원본메모"))).toBe(false);
        expect(notes.some((note) => note.relativePath.includes("임의메모"))).toBe(false);
        expect(notes.some((note) => note.relativePath.includes("깨진메타"))).toBe(true);
        await expect(
            repository.readNote("회사/A회사/알파/source/원본메모.md")
        ).rejects.toThrow("Knowledge document 폴더 내부");
        await expect(
            repository.readNote("회사/A회사/알파/notes/임의메모.md")
        ).rejects.toThrow("Knowledge document 폴더 내부");
        await expect(
            repository.readNote(".obsidian/private.md")
        ).rejects.toThrow("Knowledge document 폴더 내부");
    });

    it("URL 인코딩된 # 문자가 있는 원본 경로를 확인한다", async () => {
        const { root } = await createVault();
        const project = path.join(root, "회사", "A회사", "알파");
        await writeFile(path.join(project, "source", "구성 #1.txt"), "source", "utf8");
        await writeFile(path.join(project, "document", "해시경로.md"), [
            "---",
            "title: 해시 경로",
            "source: ../source/구성%20%231.txt",
            "---",
            "",
            "# 해시 경로"
        ].join("\n"), "utf8");
        const repository = new KnowledgeRepository(root);
        await repository.initialize();

        await expect(repository.checkSourceExists(
            "회사/A회사/알파/document/해시경로.md"
        )).resolves.toMatchObject({
            exists: true
        });
    });

    it("기존 원본·문서 구조도 읽기 전용으로 계속 조회한다", async () => {
        const { root } = await createVault();
        const project = path.join(root, "기존", "프로젝트");
        await Promise.all([
            mkdir(path.join(project, "원본"), { recursive: true }),
            mkdir(path.join(project, "문서"), { recursive: true })
        ]);
        await writeFile(path.join(project, "원본", "legacy.txt"), "legacy", "utf8");
        await writeFile(path.join(project, "문서", "legacy.md"), [
            "---",
            "title: 기존 구조",
            "source: ../원본/legacy.txt",
            "---",
            "",
            "# 기존 구조"
        ].join("\n"), "utf8");
        const repository = new KnowledgeRepository(root);
        await repository.initialize();

        expect(await repository.listProjects()).toContain("기존/프로젝트");
        await expect(repository.readNote("기존/프로젝트/문서/legacy.md"))
            .resolves.toMatchObject({
                title: "기존 구조",
                project: "기존/프로젝트"
            });
        await expect(repository.checkSourceExists(
            "기존/프로젝트/문서/legacy.md"
        )).resolves.toMatchObject({
            source: "../원본/legacy.txt",
            exists: true
        });
    });
});
