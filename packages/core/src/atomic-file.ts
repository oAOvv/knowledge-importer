import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { hashFile } from "./hash";

export interface AtomicWriteOptions {
    expectedExistingHash?: string;
}
async function fileExists(filePath: string): Promise<boolean> {
    try {
        await access(filePath, constants.F_OK);
        return true;
    } catch {
        return false;
    }
}

export async function atomicWriteUtf8(
    destinationPath: string,
    contents: string,
    options: AtomicWriteOptions = {}
): Promise<void> {
    const directory = path.dirname(destinationPath);
    const temporaryPath = path.join(
        directory,
        `.${path.basename(destinationPath)}.${randomUUID()}.tmp`
    );
    let temporaryCreated = false;

    if (await fileExists(destinationPath)) {
        if (!options.expectedExistingHash) {
            throw new Error(`기존 파일 덮어쓰기 승인이 필요합니다: ${destinationPath}`);
        }

        const currentHash = await hashFile(destinationPath);
        if (currentHash !== options.expectedExistingHash) {
            throw new Error(`기존 파일이 외부에서 변경되었습니다: ${destinationPath}`);
        }
    }

    try {
        const handle = await open(temporaryPath, "wx");
        temporaryCreated = true;
        try {
            await handle.writeFile(contents, { encoding: "utf8" });
            await handle.sync();
        } finally {
            await handle.close();
        }

        await rename(temporaryPath, destinationPath);
        temporaryCreated = false;
    } finally {
        if (temporaryCreated) {
            await rm(temporaryPath, { force: true });
        }
    }
}
