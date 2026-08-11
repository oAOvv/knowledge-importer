import { createHash } from "node:crypto";
import {
    lstat,
    mkdir,
    readdir,
    realpath,
    stat
} from "node:fs/promises";
import path from "node:path";

export const DEFAULT_KNOWLEDGE_ROOT = "C:\\knowledge";

export const PROJECT_SOURCE_DIRECTORY = "source";
export const PROJECT_DOCUMENT_DIRECTORY = "document";
export const PROJECT_SOURCE_DIRECTORY_NAMES = [
    PROJECT_SOURCE_DIRECTORY,
    "원본"
] as const;
export const PROJECT_DOCUMENT_DIRECTORY_NAMES = [
    PROJECT_DOCUMENT_DIRECTORY,
    "문서"
] as const;

const INTERNAL_DIRECTORIES = new Set([
    ...PROJECT_SOURCE_DIRECTORY_NAMES,
    ...PROJECT_DOCUMENT_DIRECTORY_NAMES,
    "assets",
    ".obsidian",
    ".knowledge-importer"
]);

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const INVALID_FILE_NAME_CHARACTERS = /[<>:"/\\|?*\u0000-\u001F]/g;

function normalizeForComparison(value: string): string {
    const normalized = path.resolve(value).replace(/[\\/]+$/, "");
    return process.platform === "win32" ? normalized.toLocaleLowerCase("en-US") : normalized;
}

export function isPathInside(rootPath: string, candidatePath: string): boolean {
    const root = normalizeForComparison(rootPath);
    const candidate = normalizeForComparison(candidatePath);
    const relative = path.relative(root, candidate);

    return relative === "" || (
        relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
    );
}

export function assertPathInside(rootPath: string, candidatePath: string): string {
    const resolved = path.resolve(candidatePath);

    if (!isPathInside(rootPath, resolved)) {
        throw new Error(`Knowledge 루트 밖의 경로는 사용할 수 없습니다: ${candidatePath}`);
    }

    return resolved;
}

export function analysisWorkspacePath(
    projectPath: string,
    batchId: string
): string {
    const batchDirectory = createHash("sha256")
        .update(batchId)
        .digest("hex")
        .slice(0, 32);
    return assertPathInside(
        projectPath,
        path.join(
            projectPath,
            ".knowledge-importer",
            "analysis",
            batchDirectory
        )
    );
}

export async function assertRealPathInside(
    rootPath: string,
    candidatePath: string
): Promise<string> {
    const [realRoot, realCandidate] = await Promise.all([
        realpath(rootPath),
        realpath(candidatePath)
    ]);

    return assertPathInside(realRoot, realCandidate);
}

export async function ensureDirectoryInside(
    rootPath: string,
    directoryPath: string
): Promise<string> {
    const realRoot = await realpath(rootPath);
    const requested = assertPathInside(realRoot, directoryPath);
    let existingAncestor = requested;

    while (true) {
        try {
            await lstat(existingAncestor);
            break;
        } catch (error) {
            if (
                !error ||
                typeof error !== "object" ||
                !("code" in error) ||
                String(error.code) !== "ENOENT"
            ) {
                throw error;
            }
            const parent = path.dirname(existingAncestor);
            if (parent === existingAncestor) {
                throw new Error(`생성할 디렉터리의 기존 조상을 찾지 못했습니다: ${requested}`);
            }
            existingAncestor = parent;
        }
    }

    await assertRealPathInside(realRoot, existingAncestor);
    await mkdir(requested, {
        recursive: true
    });
    const realDirectory = await assertRealPathInside(realRoot, requested);
    const directoryStats = await stat(realDirectory);
    if (!directoryStats.isDirectory()) {
        throw new Error(`디렉터리가 아닙니다: ${requested}`);
    }
    return realDirectory;
}

export function isInternalProjectDirectory(directoryName: string): boolean {
    return INTERNAL_DIRECTORIES.has(directoryName.toLocaleLowerCase("ko-KR"));
}

export function isProjectSourceDirectory(directoryName: string): boolean {
    const normalized = directoryName.toLocaleLowerCase("en-US");
    return PROJECT_SOURCE_DIRECTORY_NAMES.some((name) => (
        name.toLocaleLowerCase("en-US") === normalized
    ));
}

export function isProjectDocumentDirectory(directoryName: string): boolean {
    const normalized = directoryName.toLocaleLowerCase("en-US");
    return PROJECT_DOCUMENT_DIRECTORY_NAMES.some((name) => (
        name.toLocaleLowerCase("en-US") === normalized
    ));
}

export async function assertSelectableProjectPath(
    knowledgeRoot: string,
    projectPath: string
): Promise<string> {
    const realRoot = await realpath(knowledgeRoot);
    const requestedProject = assertPathInside(realRoot, projectPath);
    const realProject = await assertRealPathInside(realRoot, requestedProject);
    const requestedSegments = path.relative(
        realRoot,
        requestedProject
    ).split(path.sep).filter(Boolean);
    const realSegments = path.relative(
        realRoot,
        realProject
    ).split(path.sep).filter(Boolean);
    const internalSegment = [
        ...requestedSegments,
        ...realSegments
    ].find(isInternalProjectDirectory);
    if (internalSegment) {
        throw new Error(
            `내부 관리 폴더는 프로젝트로 선택할 수 없습니다: ${internalSegment}`
        );
    }
    return realProject;
}

export function sanitizeFileName(fileName: string): string {
    const baseName = path.basename(fileName).replace(INVALID_FILE_NAME_CHARACTERS, "_");
    const trimmed = baseName.replace(/[. ]+$/g, "").trim();

    if (!trimmed || trimmed === "." || trimmed === "..") {
        throw new Error("유효한 파일명이 아닙니다.");
    }

    if (WINDOWS_RESERVED_NAMES.test(trimmed)) {
        throw new Error(`Windows 예약 파일명은 사용할 수 없습니다: ${trimmed}`);
    }

    return trimmed;
}

export function escapeMarkdownLabel(value: string): string {
    return value
        .replace(/[\r\n]+/g, " ")
        .replace(/\\/g, "\\\\")
        .replace(/[[\]]/g, "\\$&");
}

export interface ProjectDirectories {
    project: string;
    sources: string;
    documents: string;
    metadata: string;
}

export interface ProjectMetadata {
    project: string;
    company?: string;
    tags: string[];
}

export interface MarkdownLink {
    destination: string;
    image: boolean;
}

export async function ensureProjectDirectories(
    knowledgeRoot: string,
    projectPath: string
): Promise<ProjectDirectories> {
    const realProject = await assertSelectableProjectPath(
        knowledgeRoot,
        projectPath
    );
    const projectStats = await stat(realProject);

    if (!projectStats.isDirectory()) {
        throw new Error("선택한 프로젝트 경로가 폴더가 아닙니다.");
    }

    const [sources, documents, metadata] = await Promise.all([
        ensureDirectoryInside(
            realProject,
            path.join(realProject, PROJECT_SOURCE_DIRECTORY)
        ),
        ensureDirectoryInside(
            realProject,
            path.join(realProject, PROJECT_DOCUMENT_DIRECTORY)
        ),
        ensureDirectoryInside(realProject, path.join(realProject, ".knowledge-importer"))
    ]);

    return {
        project: realProject,
        sources,
        documents,
        metadata
    };
}

export function toPosixRelativeLink(fromDirectory: string, targetPath: string): string {
    return path.relative(fromDirectory, targetPath)
        .split(path.sep)
        .map((segment) => encodeURIComponent(segment))
        .join("/");
}

export function deriveProjectMetadata(
    knowledgeRoot: string,
    projectPath: string
): ProjectMetadata {
    const project = assertPathInside(knowledgeRoot, projectPath);
    const relativeSegments = path.relative(
        path.resolve(knowledgeRoot),
        project
    ).split(path.sep).filter(Boolean);
    const companyMarkerIndex = relativeSegments.findIndex(
        (segment) => segment === "회사"
    );
    const company = companyMarkerIndex >= 0
        ? relativeSegments[companyMarkerIndex + 1]
        : undefined;

    return {
        project: path.basename(project),
        ...(company ? { company } : {}),
        tags: [...new Set(relativeSegments)]
    };
}

function markdownWithoutCode(markdown: string): string {
    return markdown
        .replace(/```[\s\S]*?```/g, "")
        .replace(/~~~[\s\S]*?~~~/g, "")
        .replace(/`[^`\r\n]*`/g, "");
}

export function extractMarkdownLinks(markdown: string): MarkdownLink[] {
    const source = markdownWithoutCode(markdown);
    const links: MarkdownLink[] = [];
    let searchFrom = 0;

    while (searchFrom < source.length) {
        const linkStart = source.indexOf("](", searchFrom);
        if (linkStart < 0) {
            break;
        }

        const labelStart = source.lastIndexOf("[", linkStart);
        const image = labelStart > 0 && source[labelStart - 1] === "!";
        let cursor = linkStart + 2;
        while (cursor < source.length && /\s/.test(source[cursor]!)) {
            cursor += 1;
        }

        let destination = "";
        if (source[cursor] === "<") {
            cursor += 1;
            while (cursor < source.length && source[cursor] !== ">") {
                if (source[cursor] === "\\" && cursor + 1 < source.length) {
                    cursor += 1;
                }
                destination += source[cursor]!;
                cursor += 1;
            }
        } else {
            let nestedParentheses = 0;
            while (cursor < source.length) {
                const character = source[cursor]!;
                if (character === "\\" && cursor + 1 < source.length) {
                    destination += source[cursor + 1]!;
                    cursor += 2;
                    continue;
                }
                if (character === "(") {
                    nestedParentheses += 1;
                    destination += character;
                    cursor += 1;
                    continue;
                }
                if (character === ")") {
                    if (nestedParentheses === 0) {
                        break;
                    }
                    nestedParentheses -= 1;
                    destination += character;
                    cursor += 1;
                    continue;
                }
                if (/\s/.test(character) && nestedParentheses === 0) {
                    break;
                }
                destination += character;
                cursor += 1;
            }
        }

        if (destination) {
            links.push({
                destination,
                image
            });
        }
        searchFrom = linkStart + 2;
    }

    return links;
}

function extractHtmlMediaLinks(markdown: string): MarkdownLink[] {
    const source = markdownWithoutCode(markdown);
    const links: MarkdownLink[] = [];
    const mediaPattern = /<\s*(?:img|video|audio|source)\b[^>]*\b(?:src|poster)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
    let match: RegExpExecArray | null;
    while ((match = mediaPattern.exec(source)) !== null) {
        const destination = match[1] ?? match[2] ?? match[3];
        if (destination) {
            links.push({
                destination,
                image: true
            });
        }
    }
    return links;
}

function extractHtmlAnchorLinks(markdown: string): MarkdownLink[] {
    const source = markdownWithoutCode(markdown);
    const links: MarkdownLink[] = [];
    const anchorPattern = /<\s*a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
    let match: RegExpExecArray | null;
    while ((match = anchorPattern.exec(source)) !== null) {
        const destination = match[1] ?? match[2] ?? match[3];
        if (destination) {
            links.push({
                destination,
                image: false
            });
        }
    }
    return links;
}

export async function validateLocalMarkdownLinks(
    markdown: string,
    markdownPath: string,
    projectRoot: string
): Promise<void> {
    const nonCodeMarkdown = markdownWithoutCode(markdown);
    if (/<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta|base|svg|form)\b/i.test(
        nonCodeMarkdown
    )) {
        throw new Error("실행 또는 외부 로드를 유발할 수 있는 HTML 태그는 허용되지 않습니다.");
    }
    if (/<\s*(?:img|video|audio|source)\b[^>]*\bsrcset\s*=/i.test(
        nonCodeMarkdown
    )) {
        throw new Error("자동 로드 대상을 여러 개 지정하는 HTML srcset은 허용되지 않습니다.");
    }
    if (
        /<\s*(?:img|video|audio|source)\b[^>]*\b(?:src|srcset|poster)\s*=\s*(?:"|')?\s*(?:https?:|\/\/|file:|data:|javascript:)/i
            .test(nonCodeMarkdown)
    ) {
        throw new Error("자동 로드되는 원격 HTML 미디어는 허용되지 않습니다.");
    }
    const realProject = await realpath(projectRoot);

    const links = [
        ...extractMarkdownLinks(markdown),
        ...extractHtmlMediaLinks(markdown),
        ...extractHtmlAnchorLinks(markdown)
    ];
    for (const link of links) {
        const rawDestination = link.destination;
        const externalDestination = (
            rawDestination.startsWith("//") ||
            /^(?:https?|mailto|tel):/i.test(rawDestination)
        );
        if (link.image && externalDestination) {
            throw new Error(
                `자동 로드되는 원격 Markdown 이미지는 허용되지 않습니다: ${rawDestination}`
            );
        }
        if (rawDestination.startsWith("#") || externalDestination) {
            continue;
        }
        if (/^file:/i.test(rawDestination)) {
            throw new Error(`file: 링크는 허용되지 않습니다: ${rawDestination}`);
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(rawDestination)) {
            throw new Error(
                `허용되지 않는 Markdown 링크 스킴입니다: ${rawDestination}`
            );
        }

        const rawPath = rawDestination.split(/[?#]/, 1)[0]!;
        let decodedPath: string;
        try {
            decodedPath = decodeURIComponent(rawPath);
        } catch {
            throw new Error(`잘못 인코딩된 Markdown 링크입니다: ${rawDestination}`);
        }
        if (!decodedPath) {
            continue;
        }

        const candidate = path.resolve(path.dirname(markdownPath), decodedPath);
        assertPathInside(realProject, candidate);
        try {
            await assertRealPathInside(realProject, candidate);
        } catch (error) {
            const code = error && typeof error === "object" && "code" in error
                ? String(error.code)
                : "";
            if (code === "ENOENT") {
                throw new Error(`Markdown 로컬 링크 대상이 없습니다: ${rawDestination}`);
            }
            throw error;
        }
    }
}

export async function listProjectPaths(knowledgeRoot: string): Promise<string[]> {
    const realRoot = await realpath(knowledgeRoot);
    const projects: string[] = [];

    async function visit(directory: string): Promise<void> {
        const entries = await readdir(directory, {
            withFileTypes: true
        });

        for (const entry of entries) {
            if (
                !entry.isDirectory() ||
                entry.isSymbolicLink() ||
                isInternalProjectDirectory(entry.name)
            ) {
                continue;
            }

            const child = assertPathInside(realRoot, path.join(directory, entry.name));
            const realChild = await realpath(child);
            assertPathInside(realRoot, realChild);
            projects.push(realChild);
            await visit(realChild);
        }
    }

    await visit(realRoot);
    return projects.sort((left, right) => left.localeCompare(right, "ko-KR"));
}
