import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
    isProjectDocumentDirectory,
    PROJECT_DOCUMENT_DIRECTORY_NAMES,
    PROJECT_SOURCE_DIRECTORY_NAMES
} from "@knowledge/core/paths";
import { parse } from "yaml";

const EXCLUDED_DIRECTORIES = new Set([
    ".knowledge-importer",
    ".obsidian",
    "assets",
    ...PROJECT_DOCUMENT_DIRECTORY_NAMES,
    ...PROJECT_SOURCE_DIRECTORY_NAMES
]);
const NON_NOTE_DIRECTORIES = new Set([
    ".knowledge-importer",
    ".obsidian",
    "assets",
    ...PROJECT_SOURCE_DIRECTORY_NAMES
]);
const MAX_NOTE_BYTES = 5 * 1024 * 1024;

export interface NoteMetadata {
    title: string;
    relativePath: string;
    project?: string;
    documentType?: string;
    tags: string[];
    source?: string;
    sourceHash?: string;
    status?: string;
    modifiedAt: string;
}

export interface NoteRecord extends NoteMetadata {
    content: string;
}

export interface SearchResult extends NoteMetadata {
    relevance: number;
    excerpt: string;
}

function toPosix(value: string): string {
    return value.split(path.sep).join("/");
}

function directorySetHas(
    directories: ReadonlySet<string>,
    name: string
): boolean {
    return directories.has(name.toLocaleLowerCase("en-US"));
}

function normalizeStringArray(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.filter((entry): entry is string => typeof entry === "string");
    }
    return typeof value === "string" ? [value] : [];
}

function parseMarkdown(source: string): {
    metadata: Record<string, unknown>;
    body: string;
} {
    if (!source.startsWith("---\n")) {
        return {
            metadata: {},
            body: source
        };
    }
    const endIndex = source.indexOf("\n---\n", 4);
    if (endIndex < 0) {
        return {
            metadata: {},
            body: source
        };
    }
    let parsed: unknown;
    try {
        parsed = parse(source.slice(4, endIndex));
    } catch {
        return {
            metadata: {},
            body: source
        };
    }
    return {
        metadata: parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : {},
        body: source.slice(endIndex + 5).trim()
    };
}

function metadataString(
    metadata: Record<string, unknown>,
    key: string
): string | undefined {
    const value = metadata[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function occurrenceCount(haystack: string, needle: string): number {
    if (!needle) {
        return 0;
    }
    let count = 0;
    let offset = 0;
    while ((offset = haystack.indexOf(needle, offset)) >= 0) {
        count += 1;
        offset += needle.length;
    }
    return count;
}

function excerptAround(content: string, query: string): string {
    const normalized = content.replace(/\s+/g, " ").trim();
    const index = normalized.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
    if (index < 0) {
        return normalized.slice(0, 240);
    }
    const start = Math.max(0, index - 90);
    return `${start > 0 ? "…" : ""}${normalized.slice(start, start + 240)}${start + 240 < normalized.length ? "…" : ""}`;
}

export class KnowledgeRepository {
    private readonly configuredRoot: string;
    private root = "";

    public constructor(root: string) {
        this.configuredRoot = path.resolve(root);
    }

    public async initialize(): Promise<void> {
        this.root = await realpath(this.configuredRoot);
        const rootStats = await stat(this.root);
        if (!rootStats.isDirectory()) {
            throw new Error(`Knowledge 루트가 디렉터리가 아닙니다: ${this.root}`);
        }
    }

    public get rootPath(): string {
        if (!this.root) {
            throw new Error("KnowledgeRepository가 초기화되지 않았습니다.");
        }
        return this.root;
    }

    public async listProjects(): Promise<string[]> {
        const projects: string[] = [];
        const walk = async (directory: string): Promise<void> => {
            const entries = await readdir(directory, { withFileTypes: true });
            const hasDocumentDirectory = entries.some((entry) => {
                return (
                    entry.isDirectory() &&
                    isProjectDocumentDirectory(entry.name)
                );
            });
            if (hasDocumentDirectory) {
                projects.push(toPosix(path.relative(this.rootPath, directory)) || ".");
            }
            for (const entry of entries) {
                if (
                    !entry.isDirectory() ||
                    entry.isSymbolicLink() ||
                    directorySetHas(EXCLUDED_DIRECTORIES, entry.name)
                ) {
                    continue;
                }
                await walk(path.join(directory, entry.name));
            }
        };
        await walk(this.rootPath);
        return projects.sort((left, right) => left.localeCompare(right, "ko"));
    }

    public async listNotes(project?: string): Promise<NoteMetadata[]> {
        const notes = await this.loadAllNotes();
        const normalizedProject = project?.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        return notes
            .filter((note) => !normalizedProject || note.project === normalizedProject)
            .map(({ content: _content, ...metadata }) => metadata);
    }

    public async readNote(relativePath: string): Promise<NoteRecord> {
        const filePath = await this.resolveExistingPath(relativePath, ".md");
        return this.loadNote(filePath);
    }

    public async getNoteMetadata(relativePath: string): Promise<NoteMetadata> {
        const { content: _content, ...metadata } = await this.readNote(relativePath);
        return metadata;
    }

    public async searchNotes(query: string, limit = 20): Promise<SearchResult[]> {
        const normalizedQuery = query.trim().toLocaleLowerCase();
        if (!normalizedQuery) {
            throw new Error("검색어가 비어 있습니다.");
        }
        const safeLimit = Math.max(1, Math.min(Math.floor(limit), 100));
        const notes = await this.loadAllNotes();
        return notes.map((note) => {
            const title = note.title.toLocaleLowerCase();
            const body = note.content.toLocaleLowerCase();
            const tagText = note.tags.join(" ").toLocaleLowerCase();
            const relevance =
                occurrenceCount(title, normalizedQuery) * 10 +
                occurrenceCount(tagText, normalizedQuery) * 6 +
                occurrenceCount(body, normalizedQuery);
            return {
                ...note,
                relevance,
                excerpt: excerptAround(note.content, normalizedQuery)
            };
        }).filter((note) => note.relevance > 0)
            .sort((left, right) => (
                right.relevance - left.relevance ||
                right.modifiedAt.localeCompare(left.modifiedAt)
            ))
            .slice(0, safeLimit)
            .map(({ content: _content, ...result }) => result);
    }

    public async searchByTag(tag: string): Promise<NoteMetadata[]> {
        const normalizedTag = tag.trim().toLocaleLowerCase();
        if (!normalizedTag) {
            throw new Error("태그가 비어 있습니다.");
        }
        const notes = await this.loadAllNotes();
        return notes
            .filter((note) => note.tags.some((entry) => (
                entry.toLocaleLowerCase() === normalizedTag
            )))
            .map(({ content: _content, ...metadata }) => metadata);
    }

    public async findRelatedNotes(
        relativePath: string,
        limit = 10
    ): Promise<SearchResult[]> {
        const note = await this.readNote(relativePath);
        const titleWords = new Set(
            note.title.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u)
                .filter((word) => word.length >= 2)
        );
        const tagSet = new Set(note.tags.map((tag) => tag.toLocaleLowerCase()));
        const notes = await this.loadAllNotes();
        return notes.filter((candidate) => candidate.relativePath !== note.relativePath)
            .map((candidate) => {
                const sharedTags = candidate.tags.filter((tag) => (
                    tagSet.has(tag.toLocaleLowerCase())
                )).length;
                const candidateText = `${candidate.title} ${candidate.content}`.toLocaleLowerCase();
                const sharedTitleWords = [...titleWords].filter((word) => (
                    candidateText.includes(word)
                )).length;
                const relevance = sharedTags * 10 + sharedTitleWords * 2;
                return {
                    ...candidate,
                    relevance,
                    excerpt: excerptAround(candidate.content, note.title)
                };
            })
            .filter((candidate) => candidate.relevance > 0)
            .sort((left, right) => right.relevance - left.relevance)
            .slice(0, Math.max(1, Math.min(Math.floor(limit), 50)))
            .map(({ content: _content, ...result }) => result);
    }

    public async checkSourceExists(relativePath: string): Promise<{
        notePath: string;
        source?: string;
        exists: boolean;
    }> {
        const note = await this.readNote(relativePath);
        if (!note.source) {
            return {
                notePath: note.relativePath,
                exists: false
            };
        }
        try {
            const noteAbsolutePath = await this.resolveExistingPath(note.relativePath, ".md");
            const rawPath = note.source.split(/[?#]/, 1)[0]!;
            const candidate = path.resolve(
                path.dirname(noteAbsolutePath),
                decodeURIComponent(rawPath)
            );
            await this.assertInsideRoot(candidate);
            const sourceStats = await stat(candidate);
            return {
                notePath: note.relativePath,
                source: note.source,
                exists: sourceStats.isFile()
            };
        } catch {
            return {
                notePath: note.relativePath,
                source: note.source,
                exists: false
            };
        }
    }

    private async loadAllNotes(): Promise<NoteRecord[]> {
        const filePaths: string[] = [];
        const walk = async (directory: string): Promise<void> => {
            const entries = await readdir(directory, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isSymbolicLink()) {
                    continue;
                }
                const entryPath = path.join(directory, entry.name);
                if (entry.isDirectory()) {
                    if (directorySetHas(NON_NOTE_DIRECTORIES, entry.name)) {
                        continue;
                    }
                    await walk(entryPath);
                } else if (
                    entry.isFile() &&
                    path.extname(entry.name).toLocaleLowerCase("en-US") === ".md" &&
                    path.relative(this.rootPath, entryPath)
                        .split(path.sep)
                        .some(isProjectDocumentDirectory)
                ) {
                    filePaths.push(entryPath);
                }
            }
        };
        await walk(this.rootPath);
        return Promise.all(filePaths.map((filePath) => this.loadNote(filePath)));
    }

    private async loadNote(filePath: string): Promise<NoteRecord> {
        await this.assertInsideRoot(filePath);
        const fileStats = await stat(filePath);
        if (!fileStats.isFile() || fileStats.size > MAX_NOTE_BYTES) {
            throw new Error(`읽을 수 없는 Markdown 파일입니다: ${filePath}`);
        }
        const source = await readFile(filePath, "utf8");
        const { metadata, body } = parseMarkdown(source);
        const relativePath = toPosix(path.relative(this.rootPath, filePath));
        const pathParts = relativePath.split("/");
        const documentIndex = pathParts.findLastIndex(
            isProjectDocumentDirectory
        );
        const project = documentIndex > 0
            ? pathParts.slice(0, documentIndex).join("/")
            : undefined;
        const title = metadataString(metadata, "title") ??
            body.match(/^#\s+(.+)$/m)?.[1]?.trim() ??
            path.basename(filePath, ".md");
        const documentType = metadataString(metadata, "document_type");
        const originalSource = metadataString(metadata, "source");
        const sourceHash = metadataString(metadata, "source_hash");
        const status = metadataString(metadata, "status");
        return {
            title,
            relativePath,
            ...(project ? { project } : {}),
            ...(documentType ? { documentType } : {}),
            tags: normalizeStringArray(metadata.tags),
            ...(originalSource ? { source: originalSource } : {}),
            ...(sourceHash ? { sourceHash } : {}),
            ...(status ? { status } : {}),
            modifiedAt: fileStats.mtime.toISOString(),
            content: source
        };
    }

    private async resolveExistingPath(
        relativePath: string,
        requiredExtension?: string
    ): Promise<string> {
        if (
            !relativePath ||
            path.isAbsolute(relativePath) ||
            relativePath.includes("\0")
        ) {
            throw new Error("상대 경로만 사용할 수 있습니다.");
        }
        const pathSegments = relativePath.replace(/\\/g, "/").split("/");
        if (pathSegments.some((segment) => (
            directorySetHas(NON_NOTE_DIRECTORIES, segment)
        ))) {
            throw new Error("Knowledge document 폴더 내부의 Markdown만 읽을 수 있습니다.");
        }
        const candidate = path.resolve(this.rootPath, relativePath);
        if (
            requiredExtension &&
            path.extname(candidate).toLocaleLowerCase("en-US") !== requiredExtension
        ) {
            throw new Error(`허용되지 않는 파일 형식입니다: ${relativePath}`);
        }
        await this.assertInsideRoot(candidate);
        const entryStats = await lstat(candidate);
        if (entryStats.isSymbolicLink()) {
            throw new Error("심볼릭 링크는 읽지 않습니다.");
        }
        if (!pathSegments.some(isProjectDocumentDirectory)) {
            throw new Error("Knowledge document 폴더 내부의 Markdown만 읽을 수 있습니다.");
        }
        return realpath(candidate);
    }

    private async assertInsideRoot(candidate: string): Promise<void> {
        const resolved = path.resolve(candidate);
        const relative = path.relative(this.rootPath, resolved);
        if (
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative)
        ) {
            throw new Error("Knowledge 루트 밖에는 접근할 수 없습니다.");
        }
        const realCandidate = await realpath(resolved);
        const realRelative = path.relative(this.rootPath, realCandidate);
        if (
            realRelative === ".." ||
            realRelative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(realRelative)
        ) {
            throw new Error("심볼릭 링크를 통한 루트 밖 접근을 차단했습니다.");
        }
    }
}
