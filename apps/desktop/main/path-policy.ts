import path from "node:path";
import {
    assertPathInside,
    isProjectDocumentDirectory,
    isProjectSourceDirectory
} from "@knowledge/core";
import { SUPPORTED_EXTENSIONS } from "@knowledge/shared";

const OPENABLE_DOCUMENT_EXTENSIONS = new Set<string>([
    ...SUPPORTED_EXTENSIONS,
    ".doc",
    ".xls",
    ".ppt",
    ".hwp",
    ".hwpx"
]);

function relativeSegments(rootPath: string, candidatePath: string): string[] {
    const candidate = assertPathInside(rootPath, candidatePath);
    return path.relative(path.resolve(rootPath), candidate)
        .split(path.sep)
        .filter(Boolean);
}

function includesSegment(segments: string[], expected: string): boolean {
    const normalizedExpected = expected.toLocaleLowerCase("en-US");
    return segments.some((segment) => (
        segment.toLocaleLowerCase("en-US") === normalizedExpected
    ));
}

function includesDirectory(
    segments: string[],
    predicate: (segment: string) => boolean
): boolean {
    return segments.some(predicate);
}

export function assertExtractionPreviewPath(
    rootPath: string,
    candidatePath: string
): void {
    const segments = relativeSegments(rootPath, candidatePath);
    const metadataIndex = segments.findIndex((segment) => (
        segment.toLocaleLowerCase("en-US") === ".knowledge-importer"
    ));
    if (
        path.extname(candidatePath).toLocaleLowerCase("en-US") !== ".json" ||
        metadataIndex < 0 ||
        segments[metadataIndex + 1]?.toLocaleLowerCase("en-US") !== "extractions"
    ) {
        throw new Error("Importer가 생성한 로컬 추출 결과만 미리볼 수 있습니다.");
    }
}

export function assertMarkdownPreviewPath(
    rootPath: string,
    candidatePath: string
): void {
    const segments = relativeSegments(rootPath, candidatePath);
    if (
        path.extname(candidatePath).toLocaleLowerCase("en-US") !== ".md" ||
        !includesDirectory(segments, isProjectDocumentDirectory) ||
        [".obsidian", ".knowledge-importer"].some((segment) => (
            includesSegment(segments, segment)
        )) ||
        includesDirectory(segments, isProjectSourceDirectory)
    ) {
        throw new Error("Knowledge 프로젝트의 document Markdown만 미리볼 수 있습니다.");
    }
}

export function assertOpenableKnowledgePath(
    rootPath: string,
    candidatePath: string,
    isDirectory: boolean
): void {
    const segments = relativeSegments(rootPath, candidatePath);
    if (isDirectory) {
        if (!includesDirectory(segments, isProjectDocumentDirectory)) {
            throw new Error("결과 document 폴더만 열 수 있습니다.");
        }
        return;
    }
    const extension = path.extname(candidatePath).toLocaleLowerCase("en-US");
    if (
        !includesDirectory(segments, isProjectSourceDirectory) &&
        !includesDirectory(segments, isProjectDocumentDirectory)
    ) {
        throw new Error("source 또는 document 폴더의 파일만 열 수 있습니다.");
    }
    if (!OPENABLE_DOCUMENT_EXTENSIONS.has(extension)) {
        throw new Error(
            `허용된 문서·이미지 형식만 열 수 있습니다: ${extension || "(확장자 없음)"}`
        );
    }
}
