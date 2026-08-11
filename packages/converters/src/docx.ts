import path from "node:path";
import mammoth from "mammoth";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import type { ExtractionOptions, ExtractionResult } from "./extract";
import { toPosixPath, writeAssetAtomically } from "./assets";

const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
    "image/bmp": ".bmp",
    "image/gif": ".gif",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/svg+xml": ".svg",
    "image/tiff": ".tiff",
    "image/webp": ".webp"
};

function htmlCellText(value: string): string {
    return value
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"")
        .replace(/&#39;/g, "'")
        .replace(/\|/g, "\\|")
        .trim();
}

function replaceHtmlTablesWithMarkdown(markdown: string): string {
    return markdown.replace(/<table[^>]*>[\s\S]*?<\/table>/gi, (table) => {
        const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) => {
            return [...(row[1] ?? "").matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)]
                .map((cell) => htmlCellText(cell[1] ?? ""));
        }).filter((row) => row.length > 0);
        if (rows.length === 0) {
            return "";
        }
        const columnCount = Math.max(...rows.map((row) => row.length));
        const normalizedRows = rows.map((row) => {
            return Array.from({ length: columnCount }, (_, index) => row[index] ?? "");
        });
        return [
            `| ${normalizedRows[0]!.join(" | ")} |`,
            `| ${normalizedRows[0]!.map(() => "---").join(" | ")} |`,
            ...normalizedRows.slice(1).map((row) => `| ${row.join(" | ")} |`)
        ].join("\n");
    });
}

export async function extractDocx(
    filePath: string,
    options: ExtractionOptions
): Promise<ExtractionResult> {
    const title = path.basename(filePath, path.extname(filePath));
    const localImagePaths: string[] = [];
    let imageNumber = 0;
    const assetsDirectory = options.assetsDirectory;
    const assetsLinkBase = options.assetsLinkBase ?? "assets";

    const result = await mammoth.convertToHtml({ path: filePath }, {
        includeDefaultStyleMap: true,
        ignoreEmptyParagraphs: false,
        convertImage: mammoth.images.imgElement(async (image) => {
            imageNumber += 1;
            const extension = CONTENT_TYPE_EXTENSIONS[image.contentType] ?? ".bin";
            const fileName = `image-${String(imageNumber).padStart(3, "0")}${extension}`;

            if (!assetsDirectory) {
                return {
                    src: `data:${image.contentType};base64,${await image.readAsBase64String()}`
                };
            }

            const assetPath = path.join(assetsDirectory, fileName);
            await writeAssetAtomically(assetPath, await image.readAsBuffer());
            localImagePaths.push(assetPath);
            return {
                src: `${toPosixPath(assetsLinkBase)}/${fileName}`
            };
        })
    });
    const turndown = new TurndownService({
        bulletListMarker: "-",
        codeBlockStyle: "fenced",
        emDelimiter: "*",
        headingStyle: "atx"
    });
    turndown.use(gfm);
    const converted = replaceHtmlTablesWithMarkdown(
        turndown.turndown(result.value)
    ).trim();
    const warnings = result.messages.map((message) => message.message);
    const firstHeading = converted.match(/^#\s+(.+)$/m)?.[1]?.trim();

    return {
        documentType: "DOCX 문서",
        title: firstHeading || title,
        content: converted.startsWith("# ")
            ? converted
            : `# ${title}\n\n${converted || "## 확인 필요\n\n문서에서 읽을 수 있는 본문이 없습니다."}`,
        warnings: converted ? warnings : [
            ...warnings,
            "문서에서 읽을 수 있는 본문이 없습니다."
        ],
        localImagePaths,
        sourceKind: "document",
        converter: "mammoth"
    };
}
