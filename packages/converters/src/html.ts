import { Readability } from "@mozilla/readability";
import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import type { ExtractionResult } from "./extract";

const MAXIMUM_ELEMENTS = 50_000;
const MINIMUM_READABLE_TEXT_LENGTH = 80;
const REMOVE_SELECTORS = [
    "base",
    "script",
    "style",
    "noscript",
    "template",
    "iframe",
    "object",
    "embed",
    "canvas",
    "svg",
    "form",
    "input",
    "button",
    "select",
    "textarea",
    "video",
    "audio",
    "source"
].join(",");
const ALLOWED_TAGS = [
    "article",
    "section",
    "main",
    "header",
    "footer",
    "nav",
    "div",
    "p",
    "br",
    "hr",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "strong",
    "b",
    "em",
    "i",
    "del",
    "s",
    "blockquote",
    "pre",
    "code",
    "ul",
    "ol",
    "li",
    "dl",
    "dt",
    "dd",
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "a",
    "figure",
    "figcaption",
    "sup",
    "sub"
] as const;

export interface HtmlExtractionInput {
    html: Buffer;
    finalUrl: string;
    contentType: string;
}

function htmlInput(html: Buffer, contentType: string): Buffer | string {
    if (/charset\s*=/i.test(contentType)) {
        return html;
    }
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(html);
    } catch {
        return html;
    }
}

function normalizedWebUrl(value: string, baseUrl: string): string | undefined {
    try {
        const url = new URL(value, baseUrl);
        return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
    } catch {
        return undefined;
    }
}

function replaceImagesWithLinks(document: Document, finalUrl: string): void {
    for (const image of document.querySelectorAll("img")) {
        const source = image.getAttribute("src");
        const alt = image.getAttribute("alt")?.trim();
        const label = alt ? `이미지: ${alt}` : "이미지";
        const absolute = source ? normalizedWebUrl(source, finalUrl) : undefined;
        if (absolute) {
            const link = document.createElement("a");
            link.href = absolute;
            link.textContent = label;
            image.replaceWith(link);
        } else {
            image.replaceWith(document.createTextNode(`[${label}]`));
        }
    }
}

function normalizeLinks(document: Document, finalUrl: string): void {
    for (const link of document.querySelectorAll("a[href]")) {
        const href = link.getAttribute("href");
        const absolute = href ? normalizedWebUrl(href, finalUrl) : undefined;
        if (absolute) {
            link.setAttribute("href", absolute);
            link.removeAttribute("target");
            link.removeAttribute("rel");
        } else {
            link.removeAttribute("href");
        }
    }
}

function fallbackArticle(document: Document): { title: string; content: string } | undefined {
    const main = document.querySelectorAll("main");
    const articles = document.querySelectorAll("article");
    const selected = main.length === 1
        ? main[0]
        : (main.length === 0 && articles.length === 1 ? articles[0] : undefined);
    if (!selected?.textContent?.trim()) {
        return undefined;
    }
    return {
        title: document.title.trim(),
        content: selected.outerHTML
    };
}

function sanitizeHtml(
    html: string,
    window: Parameters<typeof createDOMPurify>[0]
): string {
    const purifier = createDOMPurify(window);
    return purifier.sanitize(html, {
        ALLOWED_TAGS: [...ALLOWED_TAGS],
        ALLOWED_ATTR: ["href", "title", "colspan", "rowspan"],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
        FORBID_TAGS: ["img", "form", "script", "style", "iframe", "object", "embed"],
        FORBID_ATTR: ["style", "src", "srcset", "class", "id"]
    });
}

function markdownTitle(title: string, finalUrl: string): string {
    const normalized = title.replace(/\s+/g, " ").trim();
    if (normalized) {
        return normalized;
    }
    const url = new URL(finalUrl);
    const pathName = decodeURIComponent(url.pathname).replace(/\/+$/, "");
    return pathName.split("/").filter(Boolean).at(-1) || url.hostname;
}

export function extractHtmlBuffer(input: HtmlExtractionInput): ExtractionResult {
    const dom = new JSDOM(htmlInput(input.html, input.contentType), {
        contentType: input.contentType,
        url: input.finalUrl
    });
    try {
        const { document } = dom.window;
        const elementCount = document.querySelectorAll("*").length;
        if (elementCount > MAXIMUM_ELEMENTS) {
            throw new Error(`웹페이지 요소가 허용 개수(${MAXIMUM_ELEMENTS.toLocaleString("en-US")})를 초과했습니다.`);
        }

        document.querySelectorAll(REMOVE_SELECTORS).forEach((element) => element.remove());
        replaceImagesWithLinks(document, input.finalUrl);
        normalizeLinks(document, input.finalUrl);

        const readable = new Readability(document.cloneNode(true) as Document).parse();
        const readableSelection = (
            readable?.content?.trim() &&
            (readable.textContent?.trim().length ?? 0) >= MINIMUM_READABLE_TEXT_LENGTH
        ) ? {
            title: readable.title ?? "",
            content: readable.content
        } : undefined;
        const fallback = readableSelection ? undefined : fallbackArticle(document);
        const selected = readableSelection ?? fallback;
        if (!selected?.content?.trim()) {
            throw new Error("웹페이지에서 정리할 본문을 찾지 못했습니다.");
        }

        const cleanHtml = sanitizeHtml(
            selected.content,
            dom.window as unknown as Parameters<typeof createDOMPurify>[0]
        );
        const cleanDom = new JSDOM(`<main>${cleanHtml}</main>`, { url: input.finalUrl });
        try {
            normalizeLinks(cleanDom.window.document, input.finalUrl);
            const turndown = new TurndownService({
                bulletListMarker: "-",
                codeBlockStyle: "fenced",
                emDelimiter: "_",
                headingStyle: "atx",
                strongDelimiter: "**"
            });
            turndown.use(gfm);
            const title = markdownTitle(selected.title ?? "", input.finalUrl);
            const body = turndown.turndown(
                cleanDom.window.document.querySelector("main")?.innerHTML ?? ""
            ).trim();
            if (!body) {
                throw new Error("웹페이지 본문을 Markdown으로 변환하지 못했습니다.");
            }
            const startsWithTitle = body.match(/^#\s+(.+)$/m)?.[1]?.trim() === title;
            return {
                documentType: "웹페이지",
                title,
                content: startsWithTitle ? body : `# ${title}\n\n${body}`,
                warnings: fallback
                    ? ["읽기 모드 본문을 찾지 못해 페이지의 단일 main/article 영역을 사용했습니다."]
                    : [],
                localImagePaths: [],
                sourceKind: "web-page",
                converter: "readability+dompurify+turndown"
            };
        } finally {
            cleanDom.window.close();
        }
    } finally {
        dom.window.close();
    }
}
