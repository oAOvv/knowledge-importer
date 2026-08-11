import {
    mkdir,
    mkdtemp,
    readFile,
    realpath,
    rm,
    writeFile
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
    afterEach,
    describe,
    expect,
    it
} from "vitest";
import { DEFAULT_KNOWLEDGE_ROOT } from "@knowledge/core";
import {
    loadKnowledgeSettings,
    saveKnowledgeSettings
} from "./settings-store";

const temporaryRoots: string[] = [];

async function createTemporaryRoot(): Promise<string> {
    const root = await mkdtemp(path.join(os.tmpdir(), "knowledge-settings-"));
    temporaryRoots.push(root);
    return root;
}

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, {
        recursive: true,
        force: true
    })));
});

describe("Knowledge settings persistence", () => {
    it("uses the default root when the settings file is missing or malformed", async () => {
        const root = await createTemporaryRoot();
        const filePath = path.join(root, "settings.json");

        await expect(loadKnowledgeSettings(filePath)).resolves.toEqual({
            knowledgeRoot: DEFAULT_KNOWLEDGE_ROOT
        });

        await writeFile(filePath, "{not-json", "utf8");
        await expect(loadKnowledgeSettings(filePath)).resolves.toEqual({
            knowledgeRoot: DEFAULT_KNOWLEDGE_ROOT
        });
    });

    it("restores a user-selected existing Knowledge root after reopening", async () => {
        const root = await createTemporaryRoot();
        const selectedRoot = path.join(root, "사용자 Knowledge");
        const filePath = path.join(root, "user-data", "settings.json");
        await mkdir(selectedRoot, {
            recursive: true
        });

        await saveKnowledgeSettings(filePath, {
            knowledgeRoot: selectedRoot
        });

        await expect(loadKnowledgeSettings(filePath)).resolves.toEqual({
            knowledgeRoot: await realpath(selectedRoot)
        });
        expect(await readFile(filePath, "utf8")).toBe(
            `${JSON.stringify({
                knowledgeRoot: selectedRoot
            }, null, 4)}\n`
        );
    });

    it("preserves a selected path if it is temporarily unavailable on restart", async () => {
        const root = await createTemporaryRoot();
        const unavailableRoot = path.join(root, "분리된 드라이브");
        const filePath = path.join(root, "settings.json");

        await saveKnowledgeSettings(filePath, {
            knowledgeRoot: unavailableRoot
        });

        await expect(loadKnowledgeSettings(filePath)).resolves.toEqual({
            knowledgeRoot: unavailableRoot
        });
    });
});
