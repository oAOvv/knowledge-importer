import { readFile } from "node:fs/promises";
import chardet from "chardet";
import iconv from "iconv-lite";

const ENCODING_ALIASES: Record<string, string> = {
    ASCII: "utf8",
    UTF_8: "utf8",
    UTF_16LE: "utf16le",
    UTF_16BE: "utf16-be",
    ISO_8859_1: "latin1",
    WINDOWS_1252: "windows-1252",
    EUC_KR: "euc-kr",
    SHIFT_JIS: "shift_jis"
};

export interface DecodedText {
    text: string;
    encoding: string;
}
export function decodeTextBuffer(buffer: Buffer): DecodedText {
    if (buffer.subarray(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF]))) {
        return {
            text: buffer.subarray(3).toString("utf8"),
            encoding: "utf8"
        };
    }

    const detected = chardet.detect(buffer) ?? "UTF-8";
    const normalized = detected.toUpperCase().replace(/[- ]/g, "_");
    const encoding = ENCODING_ALIASES[normalized] ?? detected;

    if (!iconv.encodingExists(encoding)) {
        return {
            text: buffer.toString("utf8"),
            encoding: "utf8"
        };
    }

    return {
        text: iconv.decode(buffer, encoding).replace(/^\uFEFF/, ""),
        encoding
    };
}

export async function readDecodedText(filePath: string): Promise<DecodedText> {
    return decodeTextBuffer(await readFile(filePath));
}
