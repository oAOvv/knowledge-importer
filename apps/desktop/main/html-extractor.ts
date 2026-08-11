import path from "node:path";
import { utilityProcess } from "electron";
import type {
    ExtractionResult,
} from "@knowledge/converters/extract";
import type { HtmlExtractionInput } from "@knowledge/converters/html";

const PARSER_TIMEOUT_MILLISECONDS = 15_000;

interface ParserResponse {
    ok: boolean;
    result?: ExtractionResult;
    error?: string;
}

function isExtractionResult(value: unknown): value is ExtractionResult {
    if (!value || typeof value !== "object") {
        return false;
    }
    const candidate = value as Partial<ExtractionResult>;
    return (
        candidate.sourceKind === "web-page" &&
        typeof candidate.documentType === "string" &&
        typeof candidate.title === "string" &&
        typeof candidate.content === "string" &&
        typeof candidate.converter === "string" &&
        Array.isArray(candidate.warnings) &&
        candidate.warnings.every((entry) => typeof entry === "string") &&
        Array.isArray(candidate.localImagePaths) &&
        candidate.localImagePaths.length === 0
    );
}

export function extractHtmlInUtilityProcess(
    input: HtmlExtractionInput,
    signal?: AbortSignal
): Promise<ExtractionResult> {
    return new Promise((resolve, reject) => {
        const child = utilityProcess.fork(
            path.join(__dirname, "html-parser-worker.cjs"),
            [],
            {
                serviceName: "Knowledge Importer HTML Parser",
                execArgv: ["--max-old-space-size=256"],
                stdio: "pipe"
            }
        );
        let settled = false;
        let standardError = "";
        child.stderr?.on("data", (chunk: Buffer | string) => {
            standardError = `${standardError}${String(chunk)}`.slice(-4_096);
        });
        const finish = (
            action: () => void
        ): void => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            child.kill();
            action();
        };
        const onAbort = (): void => {
            finish(() => reject(signal?.reason ?? new Error("HTML 정리가 취소되었습니다.")));
        };
        const timer = setTimeout(() => {
            finish(() => reject(new Error("HTML 정리 제한 시간(15초)을 초과했습니다.")));
        }, PARSER_TIMEOUT_MILLISECONDS);

        child.once("message", (message: ParserResponse) => {
            if (message?.ok && isExtractionResult(message.result)) {
                finish(() => resolve(message.result!));
                return;
            }
            finish(() => reject(new Error(
                typeof message?.error === "string"
                    ? message.error
                    : "HTML 파서가 올바른 결과를 반환하지 않았습니다."
            )));
        });
        child.once("error", (_type, location) => {
            finish(() => reject(new Error(`HTML 파서 프로세스 오류: ${location}`)));
        });
        child.once("exit", (code) => {
            const detail = standardError.trim();
            const diagnostic = (
                detail.match(/Error: [^\r\n]+/)?.[0] ??
                detail.split(/\r?\n/).find(Boolean) ??
                ""
            ).slice(0, 600);
            finish(() => reject(new Error(
                `HTML 파서가 결과 없이 종료되었습니다(코드 ${code}).` +
                (diagnostic ? ` ${diagnostic}` : "")
            )));
        });
        child.once("spawn", () => {
            child.postMessage({
                html: input.html,
                finalUrl: input.finalUrl,
                contentType: input.contentType
            });
        });
        signal?.addEventListener("abort", onAbort, { once: true });
        if (signal?.aborted) {
            onAbort();
        }
    });
}
