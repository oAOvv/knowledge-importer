import { parse, stringify } from "yaml";

export interface MarkdownMetadata {
    title: string;
    documentType?: string;
    project?: string;
    company?: string;
    source: string;
    sourceType: string;
    sourceHash: string;
    importedAt: string;
    sourceUrl?: string;
    finalUrl?: string;
    fetchedAt?: string;
    contentType?: string;
    redirectCount?: number;
    generatedBy?: "Codex" | "Knowledge Importer";
    status: "generated" | "review-required" | "local-only";
    tags?: string[];
}

export interface MarkdownValidation {
    valid: boolean;
    errors: string[];
    metadata?: Record<string, unknown>;
}

const REQUIRED_KEYS = [
    "title",
    "source",
    "source_type",
    "source_hash",
    "imported_at",
    "generated_by",
    "status"
] as const;

function removeUndefined<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(value).filter(([, entryValue]) => entryValue !== undefined)
    );
}

export function createMarkdownDocument(
    metadata: MarkdownMetadata,
    body: string
): string {
    const trimmedBody = body.trim();

    if (!trimmedBody) {
        throw new Error("Markdown 본문이 비어 있습니다.");
    }

    const frontmatter = removeUndefined({
        title: metadata.title,
        document_type: metadata.documentType,
        project: metadata.project,
        company: metadata.company,
        source: metadata.source,
        source_type: metadata.sourceType,
        source_hash: metadata.sourceHash,
        source_url: metadata.sourceUrl,
        final_url: metadata.finalUrl,
        fetched_at: metadata.fetchedAt,
        content_type: metadata.contentType,
        redirect_count: metadata.redirectCount,
        imported_at: metadata.importedAt,
        generated_by: metadata.generatedBy ?? "Codex",
        status: metadata.status,
        tags: metadata.tags?.filter(Boolean)
    });

    return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${trimmedBody}\n`;
}

export function validateMarkdownDocument(markdown: string): MarkdownValidation {
    const errors: string[] = [];
    const normalized = markdown.replace(/^\uFEFF/, "");

    if (!normalized.startsWith("---\n")) {
        return {
            valid: false,
            errors: ["YAML Frontmatter 시작 구분자가 없습니다."]
        };
    }

    const endIndex = normalized.indexOf("\n---\n", 4);

    if (endIndex < 0) {
        return {
            valid: false,
            errors: ["YAML Frontmatter 종료 구분자가 없습니다."]
        };
    }

    const yamlSource = normalized.slice(4, endIndex);
    const body = normalized.slice(endIndex + 5).trim();
    let metadata: Record<string, unknown> | undefined;

    try {
        const parsed = parse(yamlSource);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            errors.push("Frontmatter가 객체가 아닙니다.");
        } else {
            metadata = parsed as Record<string, unknown>;
        }
    } catch (error) {
        errors.push(`Frontmatter YAML 파싱 실패: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (metadata) {
        for (const key of REQUIRED_KEYS) {
            if (metadata[key] === undefined || metadata[key] === null || metadata[key] === "") {
                errors.push(`필수 Frontmatter 필드가 없습니다: ${key}`);
            }
        }
    }

    if (!body) {
        errors.push("Markdown 본문이 비어 있습니다.");
    }

    return {
        valid: errors.length === 0,
        errors,
        ...(metadata ? { metadata } : {})
    };
}

function parseFrontmatter(markdown: string): Record<string, unknown> | undefined {
    const normalized = markdown.replace(/^\uFEFF/, "");
    if (!normalized.startsWith("---\n")) {
        return undefined;
    }
    const endIndex = normalized.indexOf("\n---\n", 4);
    if (endIndex < 0) {
        return undefined;
    }
    try {
        const parsed = parse(normalized.slice(4, endIndex));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : undefined;
    } catch {
        return undefined;
    }
}

export function mergeMarkdownFrontmatter(
    existingMarkdown: string,
    generatedMarkdown: string
): string {
    const generated = parseFrontmatter(generatedMarkdown);
    if (!generated) {
        throw new Error("새 Markdown의 Frontmatter를 병합할 수 없습니다.");
    }
    const existing = parseFrontmatter(existingMarkdown) ?? {};
    const existingTags = Array.isArray(existing.tags)
        ? existing.tags.filter((entry): entry is string => typeof entry === "string")
        : [];
    const generatedTags = Array.isArray(generated.tags)
        ? generated.tags.filter((entry): entry is string => typeof entry === "string")
        : [];
    const tags = [...new Set([
        ...existingTags,
        ...generatedTags
    ])];
    const merged = {
        ...existing,
        ...generated,
        ...(tags.length > 0 ? { tags } : {})
    };
    return `---\n${stringify(merged).trimEnd()}\n---`;
}

export function stripOuterCodeFence(value: string): string {
    const trimmed = value.trim();
    const match = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
    return match?.[1]?.trim() ?? trimmed;
}
