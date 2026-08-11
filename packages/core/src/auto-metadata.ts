import {
    lstat,
    open,
    readdir,
    realpath
} from "node:fs/promises";
import path from "node:path";
import {
    isPathInside,
    isProjectDocumentDirectory,
    PROJECT_SOURCE_DIRECTORY_NAMES
} from "./paths";

const MAX_CONTENT_TAGS = 10;
const MAX_SEMANTIC_TERMS = 32;
const MAX_RELATED_NOTES = 5;
const MAX_NOTE_BYTES = 5 * 1024 * 1024;
const MAX_INDEXED_BYTES = 64 * 1024 * 1024;
const MAX_INDEXED_NOTES = 2_000;
const MAX_VISITED_ENTRIES = 20_000;
const MAX_SCAN_DEPTH = 32;

const RELATED_BLOCK_START = "<!-- knowledge-importer:related:v1:start -->";
const RELATED_BLOCK_END = "<!-- knowledge-importer:related:v1:end -->";

const NON_NOTE_DIRECTORIES = new Set([
    ".knowledge-importer",
    ".obsidian",
    "assets",
    ...PROJECT_SOURCE_DIRECTORY_NAMES
].map((entry) => entry.toLocaleLowerCase("en-US")));

const STOP_WORDS = new Set([
    "관련",
    "결과",
    "경우",
    "그리고",
    "내용",
    "대한",
    "문서",
    "분석",
    "사용",
    "사용한다",
    "사용합니다",
    "설명",
    "수",
    "요약",
    "원본",
    "위한",
    "있는",
    "있다",
    "있습니다",
    "정보",
    "제목",
    "정리",
    "정리한다",
    "필요",
    "파일",
    "페이지",
    "한다",
    "합니다",
    "항목",
    "확인",
    "the",
    "and",
    "for",
    "from",
    "into",
    "that",
    "this",
    "with"
]);

const GENERIC_HEADINGS = new Set([
    "관련 문서",
    "내용",
    "문서 내용",
    "분석 결과",
    "상세 내용",
    "요약",
    "이미지",
    "원본",
    "확인 필요"
]);

export interface ContentTagInput {
    title: string;
    content: string;
    excludedTags?: string[];
    limit?: number;
}

export interface RelatedMarkdownNote {
    path: string;
    relativePath: string;
    title: string;
    relevance: number;
}

export interface RelatedMarkdownInput {
    knowledgeRoot: string;
    targetMarkdownPath: string;
    title: string;
    content: string;
    contentTags: string[];
    folderTags: string[];
    excludedMarkdownPaths?: string[];
    limit?: number;
}

export type RelatedMarkdownQuery = Omit<RelatedMarkdownInput, "knowledgeRoot">;

interface NoteCandidate {
    path: string;
    relativePath: string;
    title: string;
    content: string;
    folderTags: string[];
    semanticTags: string[];
    titleTerms: string[];
    allTerms: string[];
}

interface TagCandidate {
    value: string;
    score: number;
    firstIndex: number;
}

function normalized(value: string): string {
    return value.normalize("NFKC").trim().toLocaleLowerCase("ko-KR");
}

function stripFrontmatter(markdown: string): string {
    const source = markdown.replace(/^\uFEFF/, "");
    const match = source.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
    return match ? source.slice(match[0].length) : source;
}

interface ManagedRelatedBlockState {
    kind: "none" | "valid" | "invalid";
    markdown: string;
}

function managedRelatedBlockState(markdown: string): ManagedRelatedBlockState {
    const startCount = markdown.split(RELATED_BLOCK_START).length - 1;
    const endCount = markdown.split(RELATED_BLOCK_END).length - 1;
    if (startCount === 0 && endCount === 0) {
        return { kind: "none", markdown: markdown.trim() };
    }
    const startIndex = markdown.indexOf(RELATED_BLOCK_START);
    const endIndex = markdown.indexOf(
        RELATED_BLOCK_END,
        startIndex + RELATED_BLOCK_START.length
    );
    if (startCount !== 1 || endCount !== 1 || startIndex < 0 || endIndex < 0) {
        return { kind: "invalid", markdown: markdown.trim() };
    }
    const before = markdown.slice(0, startIndex).trimEnd();
    const after = markdown.slice(endIndex + RELATED_BLOCK_END.length).trimStart();
    return {
        kind: "valid",
        markdown: [before, after].filter(Boolean).join("\n\n").trim()
    };
}

function cleanMarkdown(markdown: string): string {
    const managed = managedRelatedBlockState(markdown);
    const source = managed.kind === "valid" ? managed.markdown : markdown;
    return stripFrontmatter(source)
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/~~~[\s\S]*?~~~/g, " ")
        .replace(/`[^`\r\n]*`/g, " ")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/!?\[\[[^\]]*\]\]/g, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/https?:\/\/\S+/gi, " ");
}

function tokens(value: string): string[] {
    return value.normalize("NFKC")
        .match(/[\p{L}\p{N}][\p{L}\p{N}._+-]{1,39}/gu) ?? [];
}

function isUsefulTag(value: string, excluded: ReadonlySet<string>): boolean {
    const key = normalized(value);
    return (
        key.length >= 2 &&
        key.length <= 40 &&
        !/^\d+(?:[.,-]\d+)*$/.test(key) &&
        !STOP_WORDS.has(key) &&
        !excluded.has(key)
    );
}

function semanticTermSet(value: string): Set<string> {
    return new Set(tokens(cleanMarkdown(value))
        .map(normalized)
        .filter((entry) => isUsefulTag(entry, new Set())));
}

function rankContentTags(input: ContentTagInput, defaultLimit: number): string[] {
    const safeLimit = Math.max(0, Math.min(
        Math.floor(input.limit ?? defaultLimit),
        Math.max(20, defaultLimit)
    ));
    if (safeLimit === 0) {
        return [];
    }
    const excluded = new Set((input.excludedTags ?? []).map(normalized));
    const candidates = new Map<string, TagCandidate>();
    let position = 0;

    const add = (value: string, score: number): void => {
        const trimmed = value.normalize("NFKC").replace(/\s+/g, " ").trim();
        if (!isUsefulTag(trimmed, excluded)) {
            return;
        }
        const key = normalized(trimmed);
        const current = candidates.get(key);
        if (current) {
            current.score = Math.min(32, current.score + score);
            return;
        }
        candidates.set(key, {
            value: trimmed,
            score,
            firstIndex: position
        });
        position += 1;
    };

    for (const token of tokens(input.title)) {
        add(token, 8);
    }

    const body = cleanMarkdown(input.content);
    for (const line of body.split(/\r?\n/)) {
        const heading = line.match(/^#{1,6}\s+(.+?)\s*#*$/)?.[1]?.trim();
        if (!heading) {
            continue;
        }
        if (
            heading.length <= 40 &&
            !GENERIC_HEADINGS.has(normalized(heading)) &&
            normalized(heading) !== normalized(input.title) &&
            tokens(heading).length <= 5
        ) {
            add(heading, 12);
        }
        for (const token of tokens(heading)) {
            add(token, 5);
        }
    }

    for (const token of tokens(cleanMarkdown(body))) {
        add(token, 2);
    }

    return [...candidates.values()]
        .sort((left, right) => (
            right.score - left.score ||
            left.firstIndex - right.firstIndex ||
            left.value.localeCompare(right.value, "ko-KR")
        ))
        .slice(0, safeLimit)
        .map((entry) => entry.value);
}

export function deriveContentTags(input: ContentTagInput): string[] {
    return rankContentTags(input, MAX_CONTENT_TAGS);
}

function deriveSemanticProfile(input: ContentTagInput): string[] {
    return rankContentTags({
        ...input,
        limit: MAX_SEMANTIC_TERMS
    }, MAX_SEMANTIC_TERMS);
}

function noteTitle(content: string, filePath: string): string {
    return stripFrontmatter(content).match(/^#\s+(.+)$/m)?.[1]?.trim() ??
        path.basename(filePath, path.extname(filePath));
}

function projectTagsFromRelativeNote(relativePath: string): string[] {
    const segments = relativePath.split("/").filter(Boolean);
    const documentIndex = segments.findLastIndex(isProjectDocumentDirectory);
    return documentIndex > 0 ? segments.slice(0, documentIndex) : [];
}

function isSafeWikiTarget(relativePath: string): boolean {
    return !(/[#|^:\[\]]/.test(relativePath) || relativePath.includes("%%"));
}

function versionFamilyPath(filePath: string): string {
    const extension = path.extname(filePath);
    const baseName = path.basename(filePath, extension).replace(/ \(\d+\)$/u, "");
    return path.join(path.dirname(path.resolve(filePath)), baseName)
        .toLocaleLowerCase("en-US");
}

function selectRelatedNotes(
    input: Omit<RelatedMarkdownInput, "knowledgeRoot" | "targetMarkdownPath">,
    notes: NoteCandidate[],
    documentFrequency: ReadonlyMap<string, number>,
    corpusSize: number
): RelatedMarkdownNote[] {
    const sourceTagSet = new Set(deriveSemanticProfile({
        title: input.title,
        content: input.content,
        excludedTags: input.folderTags
    }).map(normalized));
    const sourceFolderSet = new Set(input.folderTags.map(normalized));
    const sourceTitleTerms = semanticTermSet(input.title);
    const sourceTextTerms = semanticTermSet(`${input.title}\n${input.content}`);
    const commonTermThreshold = Math.max(3, Math.ceil(corpusSize * 0.2));

    return notes.map((note) => {
        const candidateTagSet = new Set(note.semanticTags.map(normalized));
        const candidateTitleTerms = new Set(note.titleTerms);
        const candidateTextTerms = new Set(note.allTerms);
        const sharedContentTags = [...sourceTagSet].filter((tag) => (
            candidateTagSet.has(tag) &&
            (documentFrequency.get(tag) ?? 0) < commonTermThreshold
        )).length;
        const matchedTitleTerms = new Set([
            ...[...sourceTitleTerms].filter((term) => candidateTextTerms.has(term)),
            ...[...candidateTitleTerms].filter((term) => sourceTextTerms.has(term))
        ]);
        const sharedFolderTags = note.folderTags.filter((tag) => (
            sourceFolderSet.has(normalized(tag))
        )).length;
        const titleEvidence = Math.min(matchedTitleTerms.size, 2);
        const exactTitleMatch = (
            normalized(input.title) === normalized(note.title) &&
            !GENERIC_HEADINGS.has(normalized(input.title)) &&
            !/^(?:readme|index|문서|노트|\d{4}(?:[-_.]\d{1,2}){1,2})$/iu.test(
                normalized(input.title)
            )
        );
        const relevance = (
            sharedContentTags * 3 +
            titleEvidence * 2 +
            (exactTitleMatch ? 4 : 0)
        );
        const hasSpecificMatch = (
            sharedContentTags >= 2 ||
            (sharedContentTags >= 1 && titleEvidence >= 1)
        );
        return {
            note,
            relevance,
            hasSpecificMatch,
            sharedFolderTags
        };
    }).filter((entry) => entry.hasSpecificMatch && entry.relevance >= 6)
        .sort((left, right) => (
            right.relevance - left.relevance ||
            right.sharedFolderTags - left.sharedFolderTags ||
            left.note.relativePath.localeCompare(right.note.relativePath, "ko-KR")
        ))
        .slice(0, Math.max(1, Math.min(
            Math.floor(input.limit ?? MAX_RELATED_NOTES),
            20
        )))
        .map(({ note, relevance }) => ({
            path: note.path,
            relativePath: note.relativePath,
            title: note.title,
            relevance
        }));
}

export async function findRelatedMarkdownNotes(
    input: RelatedMarkdownInput
): Promise<RelatedMarkdownNote[]> {
    const index = await createRelatedMarkdownIndex(input.knowledgeRoot);
    return index.find(input);
}

export class RelatedMarkdownIndex {
    private readonly notes: NoteCandidate[];
    private readonly documentFrequency: ReadonlyMap<string, number>;

    public constructor(notes: NoteCandidate[]) {
        this.notes = notes;
        const documentFrequency = new Map<string, number>();
        for (const note of notes) {
            for (const term of new Set(note.semanticTags.map(normalized))) {
                documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
            }
        }
        this.documentFrequency = documentFrequency;
    }

    public find(input: RelatedMarkdownQuery): RelatedMarkdownNote[] {
        const target = path.resolve(input.targetMarkdownPath);
        const targetFamily = versionFamilyPath(target);
        const excludedPaths = new Set((input.excludedMarkdownPaths ?? [])
            .map((entry) => path.resolve(entry).toLocaleLowerCase("en-US")));
        const excludedFamilies = new Set((input.excludedMarkdownPaths ?? [])
            .map(versionFamilyPath));
        const candidates = this.notes.filter((note) => (
            path.resolve(note.path) !== target &&
            versionFamilyPath(note.path) !== targetFamily &&
            !excludedPaths.has(path.resolve(note.path).toLocaleLowerCase("en-US")) &&
            !excludedFamilies.has(versionFamilyPath(note.path))
        ));
        return selectRelatedNotes(
            input,
            candidates,
            this.documentFrequency,
            this.notes.length
        );
    }
}

export async function createRelatedMarkdownIndex(
    knowledgeRoot: string,
    signal?: AbortSignal
): Promise<RelatedMarkdownIndex> {
    const root = await realpath(knowledgeRoot);
    const notes: NoteCandidate[] = [];
    const visitedDirectories = new Set<string>();
    let indexedBytes = 0;
    let visitedEntries = 0;

    const visit = async (directory: string, depth: number): Promise<void> => {
        signal?.throwIfAborted();
        if (
            depth > MAX_SCAN_DEPTH ||
            notes.length >= MAX_INDEXED_NOTES ||
            indexedBytes >= MAX_INDEXED_BYTES ||
            visitedEntries >= MAX_VISITED_ENTRIES
        ) {
            return;
        }
        let realDirectory;
        try {
            realDirectory = await realpath(directory);
        } catch {
            return;
        }
        if (!isPathInside(root, realDirectory)) {
            return;
        }
        const directoryKey = path.resolve(realDirectory).toLocaleLowerCase("en-US");
        if (visitedDirectories.has(directoryKey)) {
            return;
        }
        visitedDirectories.add(directoryKey);
        let entries;
        try {
            entries = await readdir(realDirectory, { withFileTypes: true });
        } catch {
            return;
        }
        entries.sort((left, right) => left.name.localeCompare(right.name, "ko-KR"));

        for (const entry of entries) {
            signal?.throwIfAborted();
            visitedEntries += 1;
            if (
                notes.length >= MAX_INDEXED_NOTES ||
                indexedBytes >= MAX_INDEXED_BYTES ||
                visitedEntries > MAX_VISITED_ENTRIES
            ) {
                break;
            }
            const entryPath = path.join(realDirectory, entry.name);
            let entryStats;
            try {
                entryStats = await lstat(entryPath);
            } catch {
                continue;
            }
            if (entryStats.isSymbolicLink() || entry.isSymbolicLink()) {
                continue;
            }
            if (entry.isDirectory()) {
                if (!NON_NOTE_DIRECTORIES.has(entry.name.toLocaleLowerCase("en-US"))) {
                    await visit(entryPath, depth + 1);
                }
                continue;
            }
            if (
                !entry.isFile() ||
                path.extname(entry.name).toLocaleLowerCase("en-US") !== ".md"
            ) {
                continue;
            }
            const relativePath = path.relative(root, entryPath).split(path.sep).join("/");
            if (
                !relativePath.split("/").some(isProjectDocumentDirectory) ||
                !isSafeWikiTarget(relativePath)
            ) {
                continue;
            }
            try {
                const realEntry = await realpath(entryPath);
                if (!isPathInside(root, realEntry)) {
                    continue;
                }
                const file = await open(realEntry, "r");
                let content: string;
                let bytesRead: number;
                try {
                    const before = await file.stat();
                    if (
                        !before.isFile() ||
                        before.size > MAX_NOTE_BYTES ||
                        indexedBytes + before.size > MAX_INDEXED_BYTES
                    ) {
                        continue;
                    }
                    const buffer = Buffer.alloc(Math.min(
                        MAX_NOTE_BYTES + 1,
                        before.size + 1
                    ));
                    let totalRead = 0;
                    while (totalRead < buffer.length) {
                        const read = await file.read(
                            buffer,
                            totalRead,
                            buffer.length - totalRead,
                            totalRead
                        );
                        if (read.bytesRead === 0) {
                            break;
                        }
                        totalRead += read.bytesRead;
                        signal?.throwIfAborted();
                    }
                    signal?.throwIfAborted();
                    const after = await file.stat();
                    if (
                        totalRead > MAX_NOTE_BYTES ||
                        before.size !== after.size ||
                        before.mtimeMs !== after.mtimeMs ||
                        before.dev !== after.dev ||
                        before.ino !== after.ino
                    ) {
                        continue;
                    }
                    content = new TextDecoder("utf-8", { fatal: true })
                        .decode(buffer.subarray(0, totalRead));
                    bytesRead = totalRead;
                } finally {
                    await file.close();
                }
                if (indexedBytes + bytesRead > MAX_INDEXED_BYTES) {
                    continue;
                }
                indexedBytes += bytesRead;
                const title = noteTitle(content, realEntry);
                const strippedContent = stripFrontmatter(content);
                const folderTags = projectTagsFromRelativeNote(relativePath);
                notes.push({
                    path: realEntry,
                    relativePath,
                    title,
                    content: strippedContent,
                    folderTags,
                    semanticTags: deriveSemanticProfile({
                        title,
                        content: strippedContent,
                        excludedTags: folderTags
                    }),
                    titleTerms: [...semanticTermSet(title)],
                    allTerms: [...semanticTermSet(`${title}\n${strippedContent}`)]
                });
            } catch {
                signal?.throwIfAborted();
                continue;
            }
        }
    };

    await visit(root, 0);
    return new RelatedMarkdownIndex(notes);
}

function safeWikiAlias(value: string): string {
    return value
        .replace(/%%/g, " ")
        .replace(/[#|^:\[\]\r\n]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

export function hasMalformedManagedRelatedLinks(markdown: string): boolean {
    return managedRelatedBlockState(markdown).kind === "invalid";
}

export function appendObsidianRelatedLinks(
    markdownBody: string,
    relatedNotes: RelatedMarkdownNote[]
): string {
    const managed = managedRelatedBlockState(markdownBody);
    if (managed.kind === "invalid") {
        return managed.markdown;
    }
    const cleanBody = managed.markdown;
    if (relatedNotes.length === 0) {
        return cleanBody;
    }
    const heading = /^##\s+관련 문서\s*$/m.test(cleanBody)
        ? "## 자동 연결 문서"
        : "## 관련 문서";
    const links = relatedNotes.map((note) => {
        const target = note.relativePath.replace(/\.md$/i, "");
        const alias = safeWikiAlias(note.title) || path.posix.basename(target);
        return `- [[${target}|${alias}]]`;
    });
    return [
        cleanBody,
        "",
        RELATED_BLOCK_START,
        heading,
        "",
        ...links,
        RELATED_BLOCK_END
    ].join("\n");
}
