import path from "node:path";
import { parse } from "csv-parse/sync";
import { extractDocx } from "./docx";
import { extractImage } from "./image";
import { extractPdf } from "./pdf";
import { extractPptx } from "./presentation";
import { extractXlsx } from "./spreadsheet";
import { readDecodedText } from "./text";

export type SourceKind =
    | "text"
    | "document"
    | "spreadsheet"
    | "presentation"
    | "pdf"
    | "image"
    | "web-page";

export interface ExtractionOptions {
    assetsDirectory?: string;
    assetsLinkBase?: string;
    sourceLink?: string;
}

export interface ExtractionResult {
    documentType: string;
    title: string;
    content: string;
    encoding?: string;
    warnings: string[];
    localImagePaths: string[];
    sourceKind: SourceKind;
    converter: string;
}

export class UnsupportedFileFormatError extends Error {
    public constructor(extension: string) {
        super(`현재 로컬 변환기가 지원하지 않는 형식입니다: ${extension || "(확장자 없음)"}`);
        this.name = "UnsupportedFileFormatError";
    }
}

function titleFromPath(filePath: string): string {
    return path.basename(filePath, path.extname(filePath));
}

function escapeMarkdownCell(value: unknown): string {
    return String(value ?? "")
        .replace(/\r?\n/g, " ")
        .replace(/\|/g, "\\|")
        .trim();
}

function detectCsvDelimiter(text: string): string {
    const candidates = [",", "\t", ";", "|"];
    let selected = ",";
    let bestScore = 0;

    for (const delimiter of candidates) {
        try {
            const sample = parse(text, {
                bom: true,
                columns: false,
                delimiter,
                relax_column_count: true,
                skip_empty_lines: true,
                to_line: 20
            }) as unknown[][];
            const widths = sample.map((row) => row.length).filter((width) => width > 1);
            if (widths.length === 0) {
                continue;
            }
            const mostCommonWidth = [...new Set(widths)].sort((left, right) => {
                const rightCount = widths.filter((width) => width === right).length;
                const leftCount = widths.filter((width) => width === left).length;
                return rightCount - leftCount;
            })[0] ?? 0;
            const consistentRows = widths.filter((width) => width === mostCommonWidth).length;
            const score = consistentRows * mostCommonWidth;
            if (score > bestScore) {
                bestScore = score;
                selected = delimiter;
            }
        } catch {
            // 다른 구분자 후보를 계속 확인한다.
        }
    }

    return selected;
}

function delimiterName(delimiter: string): string {
    return {
        ",": "쉼표 (,)",
        "\t": "탭",
        ";": "세미콜론 (;)",
        "|": "파이프 (|)"
    }[delimiter] ?? delimiter;
}

function csvToMarkdown(filePath: string, text: string): ExtractionResult {
    const delimiter = detectCsvDelimiter(text);
    const records = parse(text, {
        bom: true,
        columns: false,
        delimiter,
        relax_column_count: true,
        skip_empty_lines: true
    }) as unknown[][];
    const title = titleFromPath(filePath);

    if (records.length === 0) {
        return {
            documentType: "CSV",
            title,
            content: `# ${title}\n\n## 확인 필요\n\nCSV에 읽을 수 있는 행이 없습니다.`,
            warnings: ["CSV가 비어 있습니다."],
            localImagePaths: [],
            sourceKind: "spreadsheet",
            converter: "csv-parse"
        };
    }

    const columnCount = Math.max(...records.map((row) => row.length));
    const headers = records[0]?.map((value, index) => {
        const header = escapeMarkdownCell(value);
        return header || `열 ${index + 1}`;
    }) ?? [];
    while (headers.length < columnCount) {
        headers.push(`열 ${headers.length + 1}`);
    }

    const sampleLimit = 50;
    const bodyRows = records.slice(1, sampleLimit + 1);
    const table = [
        `| ${headers.join(" | ")} |`,
        `| ${headers.map(() => "---").join(" | ")} |`,
        ...bodyRows.map((row) => {
            const cells = Array.from({ length: columnCount }, (_, index) => {
                return escapeMarkdownCell(row[index]);
            });
            return `| ${cells.join(" | ")} |`;
        })
    ].join("\n");
    const warnings = records.length - 1 > sampleLimit
        ? [`전체 ${records.length - 1}개 데이터 행 중 앞 ${sampleLimit}개만 Markdown 표본에 포함했습니다.`]
        : [];

    return {
        documentType: "CSV",
        title,
        content: [
            `# ${title}`,
            "",
            "## 데이터 개요",
            "",
            `- 열 수: ${columnCount}`,
            `- 데이터 행 수: ${Math.max(0, records.length - 1)}`,
            `- 감지한 구분자: ${delimiterName(delimiter)}`,
            "",
            "## 표본",
            "",
            table,
            ...(warnings.length > 0 ? ["", "## 확인 필요", "", ...warnings.map((warning) => `- ${warning}`)] : [])
        ].join("\n"),
        warnings,
        localImagePaths: [],
        sourceKind: "spreadsheet",
        converter: "csv-parse"
    };
}

export function chunkText(text: string, maximumLength = 40_000): string[] {
    if (maximumLength < 1) {
        throw new Error("청크 최대 길이는 1 이상이어야 합니다.");
    }
    const normalized = text.replace(/\r\n/g, "\n");
    if (normalized.length <= maximumLength) {
        return [normalized];
    }

    const chunks: string[] = [];
    let remaining = normalized;
    while (remaining.length > maximumLength) {
        let splitAt = remaining.lastIndexOf("\n\n", maximumLength);
        if (splitAt < maximumLength * 0.5) {
            splitAt = remaining.lastIndexOf("\n", maximumLength);
        }
        if (splitAt < maximumLength * 0.5) {
            splitAt = maximumLength;
        }
        chunks.push(remaining.slice(0, splitAt).trim());
        remaining = remaining.slice(splitAt).trimStart();
    }
    if (remaining) {
        chunks.push(remaining);
    }
    return chunks;
}

export async function extractFile(
    filePath: string,
    options: ExtractionOptions = {}
): Promise<ExtractionResult> {
    const extension = path.extname(filePath).toLocaleLowerCase("en-US");
    const title = titleFromPath(filePath);

    if (extension === ".txt" || extension === ".md") {
        const decoded = await readDecodedText(filePath);
        const isMarkdown = extension === ".md";
        const content = isMarkdown
            ? decoded.text.trim()
            : `# ${title}\n\n${decoded.text.trim()}`;

        return {
            documentType: isMarkdown ? "Markdown" : "텍스트",
            title,
            content,
            encoding: decoded.encoding,
            warnings: [],
            localImagePaths: [],
            sourceKind: "text",
            converter: "text-decoder"
        };
    }

    if (extension === ".csv") {
        const decoded = await readDecodedText(filePath);
        return {
            ...csvToMarkdown(filePath, decoded.text),
            encoding: decoded.encoding
        };
    }

    if (extension === ".docx") {
        return extractDocx(filePath, options);
    }

    if (extension === ".xlsx") {
        return extractXlsx(filePath);
    }

    if (extension === ".pptx") {
        return extractPptx(filePath, options);
    }

    if (extension === ".pdf") {
        return extractPdf(filePath, options);
    }

    if ([".jpg", ".jpeg", ".png", ".webp"].includes(extension)) {
        return extractImage(filePath, options);
    }

    throw new UnsupportedFileFormatError(extension);
}
