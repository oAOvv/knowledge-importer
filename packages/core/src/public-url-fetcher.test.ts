import { describe, expect, it, vi } from "vitest";
import {
    isPublicIpAddress,
    PublicUrlFetchError,
    PublicUrlFetcher,
    PublicUrlSecurityError,
    validatePublicUrl
} from "./public-url-fetcher";

describe("public URL validation", () => {
    it.each([
        "file:///etc/passwd",
        "http://localhost/",
        "http://127.0.0.1/",
        "http://10.0.0.1/",
        "http://[::1]/",
        "https://user:password@example.com/",
        "https://example.com:8443/",
        "https://printer/",
        "https://service.internal/"
    ])("rejects unsafe URL %s", (value) => {
        expect(() => validatePublicUrl(value)).toThrow(PublicUrlSecurityError);
    });

    it("accepts public HTTP and HTTPS URLs and removes fragments", () => {
        expect(validatePublicUrl("https://example.com/docs?q=1#part").href)
            .toBe("https://example.com/docs?q=1");
        expect(validatePublicUrl("http://1.1.1.1/").href).toBe("http://1.1.1.1/");
    });

    it("classifies private and public addresses", () => {
        expect(isPublicIpAddress("8.8.8.8")).toBe(true);
        expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
        expect(isPublicIpAddress("192.168.1.10")).toBe(false);
        expect(isPublicIpAddress("::ffff:127.0.0.1")).toBe(false);
    });
});

describe("PublicUrlFetcher", () => {
    it("revalidates DNS after a redirect and returns raw HTML bytes", async () => {
        const resolved: string[] = [];
        const requested: string[] = [];
        const fetcher = new PublicUrlFetcher({
            resolve: async (hostname) => {
                resolved.push(hostname);
                return [{ address: "93.184.216.34", family: 4 }];
            },
            request: async (url) => {
                requested.push(url.href);
                if (url.hostname === "example.com") {
                    return {
                        statusCode: 302,
                        headers: { location: "https://www.example.org/final" },
                        body: Buffer.alloc(0)
                    };
                }
                return {
                    statusCode: 200,
                    headers: { "content-type": "text/html; charset=utf-8" },
                    body: Buffer.from("<main>완료</main>")
                };
            }
        });

        const result = await fetcher.fetch("https://example.com/start#ignored");

        expect(resolved).toEqual(["example.com", "www.example.org"]);
        expect(requested).toEqual([
            "https://example.com/start",
            "https://www.example.org/final"
        ]);
        expect(result.requestedUrl).toBe("https://example.com/start");
        expect(result.finalUrl).toBe("https://www.example.org/final");
        expect(result.redirectCount).toBe(1);
        expect(result.body.toString()).toBe("<main>완료</main>");
    });

    it("rejects a hostname when any resolved address is non-public", async () => {
        const request = vi.fn();
        const fetcher = new PublicUrlFetcher({
            resolve: async () => [
                { address: "93.184.216.34", family: 4 },
                { address: "127.0.0.1", family: 4 }
            ],
            request
        });

        await expect(fetcher.fetch("https://example.com/"))
            .rejects.toBeInstanceOf(PublicUrlSecurityError);
        expect(request).not.toHaveBeenCalled();
    });

    it.each([
        {
            headers: { "content-type": "application/json" },
            body: Buffer.from("{}"),
            label: "non-HTML content"
        },
        {
            headers: {
                "content-type": "text/html",
                "content-encoding": "gzip"
            },
            body: Buffer.from("compressed"),
            label: "encoded content"
        }
    ])("rejects $label", async ({ headers, body }) => {
        const fetcher = new PublicUrlFetcher({
            resolve: async () => [{ address: "93.184.216.34", family: 4 }],
            request: async () => ({ statusCode: 200, headers, body })
        });

        await expect(fetcher.fetch("https://example.com/"))
            .rejects.toBeInstanceOf(PublicUrlFetchError);
    });
});
