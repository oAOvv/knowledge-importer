import {
    mkdir,
    readFile,
    realpath
} from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
    atomicWriteUtf8,
    DEFAULT_KNOWLEDGE_ROOT,
    hashFile
} from "@knowledge/core";
import type { KnowledgeSettings } from "@knowledge/shared";

const settingsSchema = z.object({
    knowledgeRoot: z.string().min(1)
});

export async function loadKnowledgeSettings(
    filePath: string
): Promise<KnowledgeSettings> {
    try {
        const parsed = JSON.parse(await readFile(filePath, "utf8")) as unknown;
        const result = settingsSchema.safeParse(parsed);
        if (!result.success) {
            return {
                knowledgeRoot: DEFAULT_KNOWLEDGE_ROOT
            };
        }
        try {
            return {
                knowledgeRoot: await realpath(result.data.knowledgeRoot)
            };
        } catch {
            return result.data;
        }
    } catch {
        return {
            knowledgeRoot: DEFAULT_KNOWLEDGE_ROOT
        };
    }
}

export async function saveKnowledgeSettings(
    filePath: string,
    settings: KnowledgeSettings
): Promise<void> {
    const validated = settingsSchema.parse(settings);
    await mkdir(path.dirname(filePath), {
        recursive: true
    });
    let existingHash: string | undefined;
    try {
        existingHash = await hashFile(filePath);
    } catch {
        existingHash = undefined;
    }
    await atomicWriteUtf8(
        filePath,
        `${JSON.stringify(validated, null, 4)}\n`,
        {
            ...(existingHash ? {
                expectedExistingHash: existingHash
            } : {})
        }
    );
}
