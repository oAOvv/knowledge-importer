import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export function toPosixPath(value: string): string {
    return value.split(path.sep).join("/");
}

export async function writeAssetAtomically(
    filePath: string,
    content: Uint8Array
): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true });
    const temporaryPath = path.join(
        path.dirname(filePath),
        `.${path.basename(filePath)}.${randomUUID()}.tmp`
    );
    let temporaryCreated = false;

    try {
        await writeFile(temporaryPath, content, { flag: "wx" });
        temporaryCreated = true;
        await rename(temporaryPath, filePath);
        temporaryCreated = false;
    } finally {
        if (temporaryCreated) {
            await rm(temporaryPath, { force: true });
        }
    }
}
