import type { ImportHistoryRecord } from "@knowledge/shared";

export async function selectRetrySource(
    previous: Pick<
        ImportHistoryRecord,
        "copiedSourcePath" | "fileName" | "originalPath"
    >,
    pathExists: (filePath: string) => Promise<boolean>
): Promise<string> {
    const candidates = [
        previous.copiedSourcePath,
        previous.originalPath
    ].filter((entry): entry is string => Boolean(entry));
    for (const candidate of candidates) {
        if (await pathExists(candidate)) {
            return candidate;
        }
    }
    throw new Error(`재시도할 원본 파일을 찾을 수 없습니다: ${previous.fileName}`);
}
