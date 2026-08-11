import { readFile } from "node:fs/promises";
import path from "node:path";
import { imageSize } from "image-size";
import type { ExtractionOptions, ExtractionResult } from "./extract";

export async function extractImage(
    filePath: string,
    options: ExtractionOptions
): Promise<ExtractionResult> {
    const title = path.basename(filePath, path.extname(filePath));
    const dimensions = imageSize(await readFile(filePath));
    const sourceLink = options.sourceLink ?? path.basename(filePath);
    const sizeDescription = dimensions.width && dimensions.height
        ? `${dimensions.width} × ${dimensions.height}px`
        : "확인 불가";

    return {
        documentType: "이미지",
        title,
        content: [
            `# ${title}`,
            "",
            "## 이미지",
            "",
            `![${title}](${sourceLink})`,
            "",
            "## 로컬 정보",
            "",
            `- 형식: ${dimensions.type ?? path.extname(filePath).slice(1)}`,
            `- 해상도: ${sizeDescription}`,
            "",
            "## 확인 필요",
            "",
            "- 이미지의 텍스트와 구성 의미는 AI 분석을 실행하거나 원본을 직접 확인해야 합니다."
        ].join("\n"),
        warnings: ["로컬 단계에서는 이미지의 의미나 보이지 않는 내용을 추측하지 않습니다."],
        localImagePaths: [filePath],
        sourceKind: "image",
        converter: "image-size"
    };
}
