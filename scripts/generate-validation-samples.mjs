import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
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
import { PDFDocument, StandardFonts } from "pdf-lib";
import PptxGenJS from "pptxgenjs";

const outputDirectory = path.resolve(
    process.argv[2] ?? "samples/source-files/generated"
);

function sampleCanvas(width = 64, height = 48) {
    const canvas = createCanvas(width, height);
    const context = canvas.getContext("2d");
    context.fillStyle = "#1f5d50";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#ffffff";
    context.font = "12px sans-serif";
    context.fillText("SYNTHETIC", 4, Math.floor(height / 2));
    return canvas;
}

async function generateDocx(targetPath) {
    const document = new Document({
        sections: [{
            children: [
                new Paragraph({
                    text: "합성 코딩 규칙",
                    heading: "Heading1"
                }),
                new Paragraph({
                    children: [
                        new TextRun("공식 문서 예시: "),
                        new ExternalHyperlink({
                            link: "https://example.com",
                            children: [new TextRun("합성 링크")]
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
                            data: sampleCanvas().toBuffer("image/png"),
                            transformation: {
                                width: 64,
                                height: 48
                            },
                            type: "png"
                        })
                    ]
                })
            ]
        }]
    });
    await writeFile(targetPath, await Packer.toBuffer(document));
}

async function generateXlsx(targetPath) {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("합성 프로젝트");
    worksheet.addRow(["이름", "시작일", "합계"]);
    worksheet.addRow([
        "알파",
        new Date("2026-07-25T00:00:00.000Z"),
        {
            formula: "1+2",
            result: 3
        }
    ]);
    worksheet.mergeCells("A3:B3");
    worksheet.getCell("A3").value = "병합 셀";
    await workbook.xlsx.writeFile(targetPath);
}

async function generatePptx(targetPath) {
    const presentation = new PptxGenJS();
    const slide = presentation.addSlide();
    slide.addText("합성 시스템 구성", {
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
        data: `data:image/png;base64,${sampleCanvas().toBuffer("image/png").toString("base64")}`,
        x: 0.5,
        y: 2,
        w: 1,
        h: 0.75
    });
    slide.addNotes("배포 전에 연결 상태를 확인한다.");
    await presentation.writeFile({ fileName: targetPath });
}

async function generatePdf(targetPath) {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const first = pdf.addPage([400, 300]);
    first.drawText("Synthetic validation report page one", {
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
    await writeFile(targetPath, await pdf.save());
}

async function main() {
    await mkdir(outputDirectory, { recursive: true });

    const files = {
        txt: path.join(outputDirectory, "sample-text.txt"),
        md: path.join(outputDirectory, "sample-markdown.md"),
        csv: path.join(outputDirectory, "sample-table.csv"),
        docx: path.join(outputDirectory, "sample-document.docx"),
        xlsx: path.join(outputDirectory, "sample-workbook.xlsx"),
        pptx: path.join(outputDirectory, "sample-presentation.pptx"),
        pdf: path.join(outputDirectory, "sample-report.pdf"),
        jpg: path.join(outputDirectory, "sample-image-jpg.jpg"),
        jpeg: path.join(outputDirectory, "sample-image-jpeg.jpeg"),
        png: path.join(outputDirectory, "sample-image-png.png"),
        webp: path.join(outputDirectory, "sample-image-webp.webp")
    };

    await writeFile(
        files.txt,
        "합성 검증 문서\n\nKnowledge Importer 로컬 변환 경로를 확인합니다.\n",
        "utf8"
    );
    await writeFile(
        files.md,
        "# 합성 Markdown\n\n- 기존 Markdown 문법 보존\n- 실제 자료 미포함\n",
        "utf8"
    );
    await writeFile(
        files.csv,
        "name,value,date\nalpha,10,2026-07-25\nbeta,20,2026-07-26\n",
        "utf8"
    );
    await generateDocx(files.docx);
    await generateXlsx(files.xlsx);
    await generatePptx(files.pptx);
    await generatePdf(files.pdf);

    const canvas = sampleCanvas();
    await writeFile(files.jpg, canvas.toBuffer("image/jpeg"));
    await writeFile(files.jpeg, canvas.toBuffer("image/jpeg"));
    await writeFile(files.png, canvas.toBuffer("image/png"));
    await writeFile(files.webp, canvas.toBuffer("image/webp"));

    process.stdout.write(`${JSON.stringify({
        outputDirectory,
        files: Object.values(files)
    }, null, 2)}\n`);
}

await main();
