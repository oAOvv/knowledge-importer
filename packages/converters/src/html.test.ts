import { describe, expect, it } from "vitest";
import { extractHtmlBuffer } from "./html";

describe("extractHtmlBuffer", () => {
    it("extracts the readable body, sanitizes active content, and keeps images as links", () => {
        const html = Buffer.from(`<!doctype html>
            <html>
                <head>
                    <title>테스트 페이지</title>
                    <base href="http://127.0.0.1/">
                    <script>alert("unsafe")</script>
                </head>
                <body>
                    <nav>메뉴</nav>
                    <article>
                        <h1>테스트 페이지</h1>
                        <p>${"충분히 긴 공개 웹페이지 본문입니다. ".repeat(30)}</p>
                        <a href="/guide">가이드</a>
                        <img src="/images/sample.png" alt="예시 화면">
                        <form><input value="secret"><button>전송</button></form>
                    </article>
                </body>
            </html>`);

        const result = extractHtmlBuffer({
            html,
            finalUrl: "https://example.com/docs/page",
            contentType: "text/html; charset=utf-8"
        });

        expect(result.title).toBe("테스트 페이지");
        expect(result.sourceKind).toBe("web-page");
        expect(result.content).toContain("충분히 긴 공개 웹페이지 본문입니다.");
        expect(result.content).toContain("https://example.com/guide");
        expect(result.content).toContain("[이미지: 예시 화면](https://example.com/images/sample.png)");
        expect(result.content).not.toContain("alert");
        expect(result.content).not.toContain("secret");
        expect(result.content).not.toMatch(/!\[[^\]]*\]\(/);
        expect(result.localImagePaths).toEqual([]);
    });

    it("uses a single main element when Readability cannot identify an article", () => {
        const result = extractHtmlBuffer({
            html: Buffer.from("<html><head><title>짧은 안내</title></head><body><main><p>짧은 본문</p></main></body></html>"),
            finalUrl: "https://example.com/help",
            contentType: "text/html"
        });

        expect(result.content).toContain("짧은 본문");
        expect(result.warnings).toHaveLength(1);
    });

    it("rejects pages without one identifiable content area", () => {
        expect(() => extractHtmlBuffer({
            html: Buffer.from("<html><body><div>메뉴</div><div>광고</div></body></html>"),
            finalUrl: "https://example.com/empty",
            contentType: "text/html"
        })).toThrow("정리할 본문");
    });
});
