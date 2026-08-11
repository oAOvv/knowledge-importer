import { extractHtmlBuffer } from "@knowledge/converters/html";

const parentPort = process.parentPort;
if (!parentPort) {
    throw new Error("HTML 파서 부모 메시지 포트가 없습니다.");
}

interface ParseMessage {
    html: Uint8Array;
    finalUrl: string;
    contentType: string;
}

function isParseMessage(value: unknown): value is ParseMessage {
    if (!value || typeof value !== "object") {
        return false;
    }
    const candidate = value as Partial<ParseMessage>;
    return (
        candidate.html instanceof Uint8Array &&
        typeof candidate.finalUrl === "string" &&
        typeof candidate.contentType === "string"
    );
}

parentPort.once("message", (event) => {
    try {
        if (!isParseMessage(event.data)) {
            throw new Error("HTML 파서 입력 형식이 올바르지 않습니다.");
        }
        const result = extractHtmlBuffer({
            html: Buffer.from(event.data.html),
            finalUrl: event.data.finalUrl,
            contentType: event.data.contentType
        });
        parentPort.postMessage({ ok: true, result });
    } catch (error) {
        parentPort.postMessage({
            ok: false,
            error: error instanceof Error ? error.message : String(error)
        });
    }
});
