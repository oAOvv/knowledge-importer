import { readFile } from "node:fs/promises";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";
import type { ExtractionOptions, ExtractionResult } from "./extract";
import { toPosixPath, writeAssetAtomically } from "./assets";

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    removeNSPrefix: false
});
const AI_IMAGE_EXTENSIONS = new Set([".gif", ".jpeg", ".jpg", ".png", ".webp"]);

function asArray<T>(value: T | T[] | undefined): T[] {
    if (value === undefined) {
        return [];
    }
    return Array.isArray(value) ? value : [value];
}

function collectText(
    value: unknown,
    output: string[] = [],
    skipTables = false
): string[] {
    if (!value || typeof value !== "object") {
        return output;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (skipTables && key === "a:tbl") {
            continue;
        }
        if (key === "a:t" && (typeof child === "string" || typeof child === "number")) {
            const text = String(child).trim();
            if (text) {
                output.push(text);
            }
        } else if (Array.isArray(child)) {
            child.forEach((entry) => collectText(entry, output, skipTables));
        } else {
            collectText(child, output, skipTables);
        }
    }
    return output;
}

function escapeTableCell(value: string): string {
    return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function tableMarkdown(value: unknown): string | undefined {
    if (!value || typeof value !== "object") {
        return undefined;
    }
    const table = value as Record<string, unknown>;
    const rows = asArray(table["a:tr"]).map((row) => {
        if (!row || typeof row !== "object") {
            return [];
        }
        return asArray((row as Record<string, unknown>)["a:tc"])
            .map((cell) => escapeTableCell(collectText(cell).join(" ")));
    });
    const columnCount = Math.max(0, ...rows.map((row) => row.length));
    if (rows.length === 0 || columnCount === 0) {
        return undefined;
    }
    const normalizedRows = rows.map((row) => {
        return Array.from({ length: columnCount }, (_, index) => row[index] ?? "");
    });
    const header = normalizedRows[0]!;
    return [
        `| ${header.join(" | ")} |`,
        `| ${header.map(() => "---").join(" | ")} |`,
        ...normalizedRows.slice(1).map((row) => `| ${row.join(" | ")} |`)
    ].join("\n");
}

function collectTables(value: unknown, output: string[] = []): string[] {
    if (!value || typeof value !== "object") {
        return output;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (key === "a:tbl") {
            const markdown = tableMarkdown(child);
            if (markdown) {
                output.push(markdown);
            }
            continue;
        }
        if (Array.isArray(child)) {
            child.forEach((entry) => collectTables(entry, output));
        } else {
            collectTables(child, output);
        }
    }
    return output;
}

function slideNumberFromName(name: string): number {
    return Number(name.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
}

function relationTargets(xml: string): string[] {
    const parsed = parser.parse(xml) as {
        Relationships?: {
            Relationship?: Array<{ Target?: string }> | { Target?: string };
        };
    };
    return asArray(parsed.Relationships?.Relationship)
        .map((relation) => relation.Target)
        .filter((target): target is string => Boolean(target?.includes("../media/")));
}

export async function extractPptx(
    filePath: string,
    options: ExtractionOptions
): Promise<ExtractionResult> {
    const title = path.basename(filePath, path.extname(filePath));
    const archive = await JSZip.loadAsync(await readFile(filePath));
    const slideNames = Object.keys(archive.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
        .sort((left, right) => slideNumberFromName(left) - slideNumberFromName(right));
    const localImagePaths: string[] = [];
    const warnings: string[] = [];
    const sections: string[] = [];

    for (const slideName of slideNames) {
        const slideNumber = slideNumberFromName(slideName);
        const slideXml = await archive.file(slideName)?.async("string");
        if (!slideXml) {
            warnings.push(`슬라이드 ${slideNumber}: XML을 읽지 못했습니다.`);
            continue;
        }
        const parsed = parser.parse(slideXml);
        const texts = collectText(parsed, [], true);
        const tables = collectTables(parsed);
        const slideTitle = texts[0] ?? `슬라이드 ${slideNumber}`;
        const body = texts.slice(1);
        const noteName = `ppt/notesSlides/notesSlide${slideNumber}.xml`;
        const noteXml = await archive.file(noteName)?.async("string");
        const notes = noteXml ? collectText(parser.parse(noteXml)) : [];
        const mediaLinks: string[] = [];
        const relationName = `ppt/slides/_rels/slide${slideNumber}.xml.rels`;
        const relationXml = await archive.file(relationName)?.async("string");

        if (relationXml && options.assetsDirectory) {
            const targets = relationTargets(relationXml);
            for (let index = 0; index < targets.length; index += 1) {
                const target = targets[index]!;
                const archivePath = path.posix.normalize(`ppt/slides/${target}`);
                const media = archive.file(archivePath);
                if (!media) {
                    warnings.push(`슬라이드 ${slideNumber}: 연결된 이미지 ${target}를 찾지 못했습니다.`);
                    continue;
                }
                const extension = path.posix.extname(archivePath).toLocaleLowerCase("en-US") || ".bin";
                const assetName = `slide-${String(slideNumber).padStart(3, "0")}-image-${String(index + 1).padStart(2, "0")}${extension}`;
                const assetPath = path.join(options.assetsDirectory, assetName);
                await writeAssetAtomically(assetPath, await media.async("uint8array"));
                mediaLinks.push(`![](${toPosixPath(options.assetsLinkBase ?? "assets")}/${assetName})`);
                if (AI_IMAGE_EXTENSIONS.has(extension)) {
                    localImagePaths.push(assetPath);
                }
            }
        }

        sections.push([
            `## 슬라이드 ${slideNumber}: ${slideTitle}`,
            "",
            ...(body.length > 0 ? body.map((line) => `- ${line}`) : ["- 본문 텍스트 없음"]),
            ...tables.flatMap((table, index) => [
                "",
                `### 표 ${index + 1}`,
                "",
                table
            ]),
            ...(mediaLinks.length > 0 ? ["", "### 이미지", "", ...mediaLinks] : []),
            ...(notes.length > 0 ? ["", "### 발표자 노트", "", ...notes.map((line) => `- ${line}`)] : [])
        ].join("\n"));
    }

    if (slideNames.length === 0) {
        warnings.push("프레젠테이션에서 슬라이드를 찾지 못했습니다.");
    }
    if (slideNames.length > 0 && sections.every((section) => section.includes("본문 텍스트 없음"))) {
        warnings.push("텍스트가 거의 없어 배치나 이미지의 의미는 AI 분석 또는 원본 확인이 필요합니다.");
    }

    return {
        documentType: "PPTX 프레젠테이션",
        title,
        content: [
            `# ${title}`,
            "",
            `- 슬라이드 수: ${slideNames.length}`,
            "",
            ...sections
        ].join("\n").trim(),
        warnings,
        localImagePaths,
        sourceKind: "presentation",
        converter: "pptx-ooxml"
    };
}
