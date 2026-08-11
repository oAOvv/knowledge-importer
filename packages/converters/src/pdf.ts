import { readFile } from "node:fs/promises";
import path from "node:path";
import {
    createCanvas,
    DOMMatrix as CanvasDOMMatrix,
    Path2D as CanvasPath2D
} from "@napi-rs/canvas";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { ExtractionOptions, ExtractionResult } from "./extract";
import { toPosixPath, writeAssetAtomically } from "./assets";

const MAX_RENDERED_SCAN_PAGES = 10;

export function installPdfGraphicsGlobals(): void {
    const graphicsGlobals = globalThis as unknown as {
        DOMMatrix?: typeof CanvasDOMMatrix;
        Path2D?: typeof CanvasPath2D;
    };
    graphicsGlobals.DOMMatrix ??= CanvasDOMMatrix;
    graphicsGlobals.Path2D ??= CanvasPath2D;
}

function pageText(items: TextItem[]): string {
    const lines = new Map<number, Array<{ x: number; text: string }>>();
    for (const item of items) {
        const text = item.str.trim();
        if (!text) {
            continue;
        }
        const y = Math.round(item.transform[5] ?? 0);
        const x = item.transform[4] ?? 0;
        const line = lines.get(y) ?? [];
        line.push({ x, text });
        lines.set(y, line);
    }
    return [...lines.entries()]
        .sort(([left], [right]) => right - left)
        .map(([, line]) => line.sort((left, right) => left.x - right.x)
            .map((entry) => entry.text)
            .join(" "))
        .join("\n");
}

export async function extractPdf(
    filePath: string,
    options: ExtractionOptions
): Promise<ExtractionResult> {
    installPdfGraphicsGlobals();
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const title = path.basename(filePath, path.extname(filePath));
    const bytes = new Uint8Array(await readFile(filePath));
    const loadingTask = pdfjs.getDocument({
        data: bytes,
        useSystemFonts: true
    });
    const document = await loadingTask.promise;
    const pageSections: string[] = [];
    const pageTexts: string[] = [];
    const imageCounts: number[] = [];

    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const text = pageText(
            textContent.items.filter((item): item is TextItem => "str" in item)
        );
        const operatorList = await page.getOperatorList();
        const imageCount = operatorList.fnArray.filter((operation) => {
            return operation === pdfjs.OPS.paintImageXObject ||
                operation === pdfjs.OPS.paintInlineImageXObject ||
                operation === pdfjs.OPS.paintImageMaskXObject;
        }).length;
        imageCounts.push(imageCount);
        pageTexts.push(text);
        pageSections.push([
            `## 페이지 ${pageNumber}`,
            "",
            text || "_추출된 텍스트 없음_",
            "",
            `- 감지된 이미지·도표 그리기 작업: ${imageCount}`
        ].join("\n"));
    }

    const totalTextLength = pageTexts.reduce((sum, text) => sum + text.length, 0);
    const scanned = document.numPages > 0 && totalTextLength < document.numPages * 20;
    const warnings: string[] = [];
    const localImagePaths: string[] = [];
    const renderedLinks: string[] = [];

    if (scanned) {
        warnings.push("텍스트가 거의 없어 스캔 PDF로 판단했습니다. 페이지 이미지 분석 결과는 검토가 필요합니다.");
        if (options.assetsDirectory) {
            const renderCount = Math.min(document.numPages, MAX_RENDERED_SCAN_PAGES);
            for (let pageNumber = 1; pageNumber <= renderCount; pageNumber += 1) {
                const page = await document.getPage(pageNumber);
                const viewport = page.getViewport({ scale: 1.5 });
                const canvas = createCanvas(
                    Math.max(1, Math.ceil(viewport.width)),
                    Math.max(1, Math.ceil(viewport.height))
                );
                await page.render({
                    canvas: canvas as unknown as HTMLCanvasElement,
                    viewport
                }).promise;
                const assetName = `page-${String(pageNumber).padStart(3, "0")}.png`;
                const assetPath = path.join(options.assetsDirectory, assetName);
                await writeAssetAtomically(assetPath, canvas.toBuffer("image/png"));
                localImagePaths.push(assetPath);
                renderedLinks.push(
                    `- 페이지 ${pageNumber}: ![](${toPosixPath(options.assetsLinkBase ?? "assets")}/${assetName})`
                );
            }
            if (document.numPages > MAX_RENDERED_SCAN_PAGES) {
                warnings.push(
                    `스캔 PDF ${document.numPages}쪽 중 앞 ${MAX_RENDERED_SCAN_PAGES}쪽만 이미지로 렌더링했습니다.`
                );
            }
        } else {
            warnings.push("페이지 렌더링 대상 폴더가 없어 이미지 분석 자료를 만들지 못했습니다.");
        }
    }

    await loadingTask.destroy();

    return {
        documentType: scanned ? "스캔 PDF" : "PDF 문서",
        title,
        content: [
            `# ${title}`,
            "",
            "## PDF 개요",
            "",
            `- 페이지 수: ${pageSections.length}`,
            `- 유형: ${scanned ? "스캔 PDF 추정" : "텍스트 PDF"}`,
            `- 전체 이미지·도표 그리기 작업: ${imageCounts.reduce((sum, count) => sum + count, 0)}`,
            ...(renderedLinks.length > 0 ? ["", "## 렌더링한 페이지", "", ...renderedLinks] : []),
            "",
            ...pageSections
        ].join("\n").trim(),
        warnings,
        localImagePaths,
        sourceKind: "pdf",
        converter: scanned ? "pdfjs+canvas" : "pdfjs"
    };
}
