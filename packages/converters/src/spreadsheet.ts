import path from "node:path";
import ExcelJS from "exceljs";
import type { CellValue, Worksheet } from "exceljs";
import type { ExtractionResult } from "./extract";

const MAX_ROWS_PER_SHEET = 100;
const MAX_COLUMNS_PER_SHEET = 30;

function escapeCell(value: string): string {
    return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function formatCellValue(value: CellValue): string {
    if (value === null || value === undefined) {
        return "";
    }
    if (value instanceof Date) {
        return value.toISOString();
    }
    if (typeof value !== "object") {
        return String(value);
    }
    if ("formula" in value) {
        return `수식: ${value.formula} / 결과: ${formatCellValue(value.result ?? "")}`;
    }
    if ("sharedFormula" in value) {
        return `공유 수식: ${value.sharedFormula} / 결과: ${formatCellValue(value.result ?? "")}`;
    }
    if ("richText" in value) {
        return value.richText.map((part) => part.text).join("");
    }
    if ("text" in value) {
        return value.hyperlink ? `${value.text} (${value.hyperlink})` : value.text;
    }
    if ("error" in value) {
        return value.error;
    }
    return JSON.stringify(value);
}

function sheetMarkdown(worksheet: Worksheet, warnings: string[]): string {
    const rowCount = worksheet.actualRowCount;
    const columnCount = worksheet.actualColumnCount;
    const includedRows = Math.min(rowCount, MAX_ROWS_PER_SHEET);
    const includedColumns = Math.min(columnCount, MAX_COLUMNS_PER_SHEET);
    const merges = worksheet.model.merges ?? [];

    if (rowCount > MAX_ROWS_PER_SHEET || columnCount > MAX_COLUMNS_PER_SHEET) {
        warnings.push(
            `${worksheet.name}: 사용 범위 ${rowCount}행 × ${columnCount}열 중 최대 ` +
            `${MAX_ROWS_PER_SHEET}행 × ${MAX_COLUMNS_PER_SHEET}열만 표본으로 포함했습니다.`
        );
    }

    const rows = Array.from({ length: includedRows }, (_, rowIndex) => {
        return Array.from({ length: includedColumns }, (_, columnIndex) => {
            const cell = worksheet.getCell(rowIndex + 1, columnIndex + 1);
            const value = formatCellValue(cell.value);
            const formatted = cell.numFmt && cell.numFmt !== "General"
                ? `${value}${value ? ` [표시 형식: ${cell.numFmt}]` : ""}`
                : value;
            return escapeCell(formatted);
        });
    });
    const header = Array.from(
        { length: Math.max(includedColumns, 1) },
        (_, index) => `열 ${index + 1}`
    );
    const table = [
        `| ${header.join(" | ")} |`,
        `| ${header.map(() => "---").join(" | ")} |`,
        ...rows.map((row) => `| ${row.join(" | ")} |`)
    ].join("\n");

    return [
        `## 시트: ${worksheet.name}`,
        "",
        `- 사용 범위: ${rowCount}행 × ${columnCount}열`,
        `- 병합 셀: ${merges.length > 0 ? merges.join(", ") : "없음"}`,
        "",
        table
    ].join("\n");
}

export async function extractXlsx(filePath: string): Promise<ExtractionResult> {
    const title = path.basename(filePath, path.extname(filePath));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const warnings: string[] = [];
    const sheets = workbook.worksheets.map((worksheet) => sheetMarkdown(worksheet, warnings));

    if (sheets.length === 0) {
        warnings.push("워크북에 읽을 수 있는 시트가 없습니다.");
    }

    return {
        documentType: "XLSX 워크북",
        title,
        content: [
            `# ${title}`,
            "",
            "## 워크북 개요",
            "",
            `- 시트 수: ${workbook.worksheets.length}`,
            `- 시트명: ${workbook.worksheets.map((sheet) => sheet.name).join(", ") || "없음"}`,
            "",
            ...sheets
        ].join("\n").trim(),
        warnings,
        localImagePaths: [],
        sourceKind: "spreadsheet",
        converter: "exceljs"
    };
}
