import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
    createCanvas,
    DOMMatrix as CanvasDOMMatrix,
    Path2D as CanvasPath2D
} from "@napi-rs/canvas";
import {
    Document,
    ExternalHyperlink,
    ImageRun,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun
} from "docx";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import PptxGenJS from "pptxgenjs";
import { describe, expect, it } from "vitest";
import { extractFile } from "./extract";
import { installPdfGraphicsGlobals } from "./pdf";

async function temporaryDirectory(): Promise<string> {
    return mkdtemp(path.join(os.tmpdir(), "knowledge-converters-"));
}

function samplePng(): Buffer {
    const canvas = createCanvas(32, 24);
    const context = canvas.getContext("2d");
    context.fillStyle = "#1f5d50";
    context.fillRect(0, 0, 32, 24);
    return canvas.toBuffer("image/png");
}

describe("필수 파일 형식 통합 변환", () => {
    it("Electron Main에 없는 PDF 그래픽 전역을 명시적으로 설치한다", () => {
        const graphicsGlobals = globalThis as unknown as {
            DOMMatrix: typeof CanvasDOMMatrix | undefined;
            Path2D: typeof CanvasPath2D | undefined;
        };
        const originalDOMMatrix = graphicsGlobals.DOMMatrix;
        const originalPath2D = graphicsGlobals.Path2D;
        try {
            graphicsGlobals.DOMMatrix = undefined;
            graphicsGlobals.Path2D = undefined;

            installPdfGraphicsGlobals();

            expect(graphicsGlobals.DOMMatrix).toBe(CanvasDOMMatrix);
            expect(graphicsGlobals.Path2D).toBe(CanvasPath2D);
        } finally {
            graphicsGlobals.DOMMatrix = originalDOMMatrix;
            graphicsGlobals.Path2D = originalPath2D;
        }
    });

    it("DOCX의 제목, 표, 링크, 이미지를 순서대로 추출한다", async () => {
        const directory = await temporaryDirectory();
        const sourcePath = path.join(directory, "규칙.docx");
        const assetsDirectory = path.join(directory, "assets", "규칙");
        const document = new Document({
            sections: [{
                children: [
                    new Paragraph({
                        text: "코딩 규칙",
                        heading: "Heading1"
                    }),
                    new Paragraph({
                        children: [
                            new TextRun("공식 문서: "),
                            new ExternalHyperlink({
                                link: "https://example.com",
                                children: [new TextRun("예시 링크")]
                            })
                        ]
                    }),
                    new Table({
                        rows: [
                            new TableRow({
                                children: [
                                    new TableCell({ children: [new Paragraph("항목")] }),
                                    new TableCell({ children: [new Paragraph("규칙")] })
                                ]
                            }),
                            new TableRow({
                                children: [
                                    new TableCell({ children: [new Paragraph("들여쓰기")] }),
                                    new TableCell({ children: [new Paragraph("4칸")] })
                                ]
                            })
                        ]
                    }),
                    new Paragraph({
                        children: [
                            new ImageRun({
                                data: samplePng(),
                                transformation: {
                                    width: 32,
                                    height: 24
                                },
                                type: "png"
                            })
                        ]
                    })
                ]
            }]
        });
        await writeFile(sourcePath, await Packer.toBuffer(document));

        const result = await extractFile(sourcePath, {
            assetsDirectory,
            assetsLinkBase: "assets/규칙"
        });

        expect(result.documentType).toBe("DOCX 문서");
        expect(result.content).toContain("# 코딩 규칙");
        expect(result.content).toContain("[예시 링크](https://example.com)");
        expect(result.content).toContain("| 항목 | 규칙 |");
        expect(result.localImagePaths).toHaveLength(1);
        expect(await readFile(result.localImagePaths[0]!)).not.toHaveLength(0);
    }, 30_000);

    it("XLSX의 시트, 날짜, 수식과 계산 결과를 구분한다", async () => {
        const directory = await temporaryDirectory();
        const sourcePath = path.join(directory, "현황.xlsx");
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet("프로젝트");
        worksheet.addRow(["이름", "시작일", "합계"]);
        worksheet.addRow(["알파", new Date("2026-07-24T00:00:00.000Z"), {
            formula: "1+2",
            result: 3
        }]);
        worksheet.mergeCells("A3:B3");
        worksheet.getCell("A3").value = "병합";
        await workbook.xlsx.writeFile(sourcePath);

        const result = await extractFile(sourcePath);

        expect(result.content).toContain("## 시트: 프로젝트");
        expect(result.content).toContain("수식: 1+2 / 결과: 3");
        expect(result.content).toContain("A3:B3");
    }, 30_000);

    it("PPTX의 슬라이드 번호, 텍스트, 노트와 이미지를 추출한다", async () => {
        const directory = await temporaryDirectory();
        const sourcePath = path.join(directory, "설계서.pptx");
        const assetsDirectory = path.join(directory, "assets", "설계서");
        const presentation = new PptxGenJS();
        const slide = presentation.addSlide();
        slide.addText("시스템 구성", {
            x: 0.5,
            y: 0.4,
            w: 5,
            h: 0.5,
            fontSize: 24
        });
        slide.addText("웹 → API → DB", {
            x: 0.5,
            y: 1.2,
            w: 5,
            h: 0.5
        });
        slide.addTable([
            [
                { text: "구성 요소" },
                { text: "역할" }
            ],
            [
                { text: "API" },
                { text: "요청 처리" }
            ]
        ], {
            x: 3,
            y: 2,
            w: 4,
            h: 1
        });
        slide.addImage({
            data: `data:image/png;base64,${samplePng().toString("base64")}`,
            x: 0.5,
            y: 2,
            w: 1,
            h: 0.75
        });
        slide.addNotes("배포 전에 연결 상태를 확인한다.");
        await presentation.writeFile({ fileName: sourcePath });

        const result = await extractFile(sourcePath, {
            assetsDirectory,
            assetsLinkBase: "assets/설계서"
        });

        expect(result.content).toContain("## 슬라이드 1: 시스템 구성");
        expect(result.content).toContain("웹 → API → DB");
        expect(result.content).toContain("발표자 노트");
        expect(result.content).toContain("배포 전에 연결 상태를 확인한다.");
        expect(result.content).toContain("| 구성 요소 | 역할 |");
        expect(result.content).toContain("| API | 요청 처리 |");
        expect(result.localImagePaths.length).toBeGreaterThan(0);
    }, 30_000);

    it("텍스트 PDF는 페이지 번호와 본문을 보존한다", async () => {
        const directory = await temporaryDirectory();
        const sourcePath = path.join(directory, "보고서.pdf");
        const pdf = await PDFDocument.create();
        const font = await pdf.embedFont(StandardFonts.Helvetica);
        const first = pdf.addPage([400, 300]);
        first.drawText("Synthetic project report page one", {
            x: 30,
            y: 240,
            size: 14,
            font
        });
        const second = pdf.addPage([400, 300]);
        second.drawText("Second page verified content", {
            x: 30,
            y: 240,
            size: 14,
            font
        });
        await writeFile(sourcePath, await pdf.save());

        const result = await extractFile(sourcePath);

        expect(result.documentType).toBe("PDF 문서");
        expect(result.content).toContain("## 페이지 1");
        expect(result.content).toContain("Synthetic project report page one");
        expect(result.content).toContain("## 페이지 2");
    }, 30_000);

    it("스캔 PDF는 페이지를 로컬 PNG로 렌더링하고 검토 필요로 표시한다", async () => {
        const directory = await temporaryDirectory();
        const sourcePath = path.join(directory, "스캔.pdf");
        const assetsDirectory = path.join(directory, "assets", "스캔");
        const pdf = await PDFDocument.create();
        const page = pdf.addPage([300, 200]);
        page.drawRectangle({
            x: 30,
            y: 40,
            width: 240,
            height: 120,
            color: rgb(0.2, 0.5, 0.3)
        });
        await writeFile(sourcePath, await pdf.save());

        const result = await extractFile(sourcePath, {
            assetsDirectory,
            assetsLinkBase: "assets/스캔"
        });

        expect(result.documentType).toBe("스캔 PDF");
        expect(result.warnings.join(" ")).toContain("검토");
        expect(result.localImagePaths).toHaveLength(1);
        expect(await readFile(result.localImagePaths[0]!)).not.toHaveLength(0);
        expect(result.content).toContain("page-001.png");
    }, 30_000);

    it("PNG는 해상도와 원본 상대 링크를 기록하고 AI 이미지 입력으로 표시한다", async () => {
        const directory = await temporaryDirectory();
        const sourcePath = path.join(directory, "구성도.png");
        await writeFile(sourcePath, samplePng());

        const result = await extractFile(sourcePath, {
            sourceLink: "../source/구성도.png"
        });

        expect(result.documentType).toBe("이미지");
        expect(result.content).toContain("32 × 24px");
        expect(result.content).toContain("![구성도](../source/구성도.png)");
        expect(result.localImagePaths).toEqual([sourcePath]);
    });

    it.each([
        ["jpg", "image/jpeg"],
        ["jpeg", "image/jpeg"],
        ["webp", "image/webp"]
    ])("%s 이미지를 로컬에서 읽는다", async (extension, mimeType) => {
        const directory = await temporaryDirectory();
        const sourcePath = path.join(directory, `구성도.${extension}`);
        const canvas = createCanvas(16, 12);
        const context = canvas.getContext("2d");
        context.fillStyle = "#3b82f6";
        context.fillRect(0, 0, 16, 12);
        await writeFile(
            sourcePath,
            canvas.toBuffer(mimeType as "image/jpeg" | "image/webp")
        );

        const result = await extractFile(sourcePath, {
            sourceLink: `../source/구성도.${extension}`
        });

        expect(result.documentType).toBe("이미지");
        expect(result.content).toContain("16 × 12px");
        expect(result.localImagePaths).toEqual([sourcePath]);
    });
});
