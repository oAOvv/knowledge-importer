import { lookup as lookupDns, type LookupAddress, type LookupOptions } from "node:dns";
import type { LookupFunction } from "node:net";
import { promisify } from "node:util";
import ipaddr from "ipaddr.js";
import { buildConnector, Client, type Dispatcher } from "undici";

const lookupAll = promisify(lookupDns) as (
    hostname: string,
    options: { all: true; verbatim: true }
) => Promise<LookupAddress[]>;

export const PUBLIC_URL_LIMITS = {
    maximumUrlLength: 4_096,
    maximumRedirects: 5,
    deadlineMilliseconds: 30_000,
    connectTimeoutMilliseconds: 5_000,
    headersTimeoutMilliseconds: 10_000,
    bodyTimeoutMilliseconds: 5_000,
    maximumHeaderBytes: 16 * 1_024,
    maximumBodyBytes: 5 * 1_024 * 1_024
} as const;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const BLOCKED_HOST_SUFFIXES = [
    ".localhost",
    ".local",
    ".internal",
    ".home",
    ".lan",
    ".test",
    ".invalid",
    ".example",
    ".onion"
] as const;

export interface ResolvedAddress {
    address: string;
    family: 4 | 6;
}

export interface UrlHttpResponse {
    statusCode: number;
    headers: Record<string, string | string[] | undefined>;
    body: Buffer;
}

export interface PublicUrlFetchResult {
    requestedUrl: string;
    finalUrl: string;
    fetchedAt: string;
    contentType: string;
    redirectCount: number;
    body: Buffer;
}

export interface PublicUrlFetcherDependencies {
    resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
    request?: (
        url: URL,
        address: ResolvedAddress,
        signal: AbortSignal
    ) => Promise<UrlHttpResponse>;
}

export class PublicUrlSecurityError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = "PublicUrlSecurityError";
    }
}

export class PublicUrlFetchError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = "PublicUrlFetchError";
    }
}

function normalizedAddress(address: string): string {
    const withoutBrackets = address.replace(/^\[|\]$/g, "");
    return ipaddr.process(withoutBrackets).toNormalizedString();
}

export function isPublicIpAddress(address: string): boolean {
    try {
        const parsed = ipaddr.process(address.replace(/^\[|\]$/g, ""));
        return parsed.range() === "unicast";
    } catch {
        return false;
    }
}

export function validatePublicUrl(value: string): URL {
    if (!value.trim()) {
        throw new PublicUrlSecurityError("URL을 입력하세요.");
    }
    if (value.length > PUBLIC_URL_LIMITS.maximumUrlLength) {
        throw new PublicUrlSecurityError("URL이 허용 길이를 초과했습니다.");
    }

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new PublicUrlSecurityError("올바른 URL 형식이 아닙니다.");
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new PublicUrlSecurityError("http 또는 https URL만 가져올 수 있습니다.");
    }
    if (url.username || url.password) {
        throw new PublicUrlSecurityError("사용자 정보가 포함된 URL은 가져올 수 없습니다.");
    }
    if (
        (url.protocol === "http:" && url.port && url.port !== "80") ||
        (url.protocol === "https:" && url.port && url.port !== "443")
    ) {
        throw new PublicUrlSecurityError("기본 포트(HTTP 80, HTTPS 443)만 허용됩니다.");
    }

    const hostname = url.hostname.replace(/^\[|\]$/g, "").toLocaleLowerCase("en-US");
    if (!hostname || hostname === "localhost") {
        throw new PublicUrlSecurityError("로컬 주소는 가져올 수 없습니다.");
    }
    if (BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
        throw new PublicUrlSecurityError("내부 또는 특수 용도의 호스트는 가져올 수 없습니다.");
    }
    if (!ipaddr.isValid(hostname) && !hostname.includes(".")) {
        throw new PublicUrlSecurityError("공개 도메인 이름 또는 공인 IP URL만 허용됩니다.");
    }
    if (ipaddr.isValid(hostname) && !isPublicIpAddress(hostname)) {
        throw new PublicUrlSecurityError("사설·로컬·예약 IP 주소는 가져올 수 없습니다.");
    }

    url.hash = "";
    return url;
}

async function resolvePublicAddresses(hostname: string): Promise<ResolvedAddress[]> {
    const bareHostname = hostname.replace(/^\[|\]$/g, "");
    const resolved = ipaddr.isValid(bareHostname)
        ? [{
            address: normalizedAddress(bareHostname),
            family: ipaddr.process(bareHostname).kind() === "ipv4" ? 4 as const : 6 as const
        }]
        : await lookupAll(bareHostname, { all: true, verbatim: true });

    if (resolved.length === 0) {
        throw new PublicUrlFetchError("도메인의 IP 주소를 찾지 못했습니다.");
    }
    if (resolved.some((entry) => !isPublicIpAddress(entry.address))) {
        throw new PublicUrlSecurityError(
            "도메인이 사설·로컬·예약 IP 주소를 포함하여 안전상 가져오기를 중단했습니다."
        );
    }

    const unique = new Map<string, ResolvedAddress>();
    for (const entry of resolved) {
        const address = normalizedAddress(entry.address);
        const parsed = ipaddr.process(address);
        unique.set(`${parsed.kind()}:${address}`, {
            address,
            family: parsed.kind() === "ipv4" ? 4 : 6
        });
    }
    return [...unique.values()];
}

function headerValue(
    headers: Record<string, string | string[] | undefined>,
    name: string
): string | undefined {
    const value = headers[name.toLocaleLowerCase("en-US")];
    return Array.isArray(value) ? value[0] : value;
}

function validateHtmlResponse(response: UrlHttpResponse): string {
    if (response.statusCode !== 200) {
        throw new PublicUrlFetchError(`웹 서버가 HTTP ${response.statusCode}로 응답했습니다.`);
    }
    const encoding = headerValue(response.headers, "content-encoding")?.trim().toLowerCase();
    if (encoding && encoding !== "identity") {
        throw new PublicUrlFetchError("압축되지 않은 HTML 응답만 가져올 수 있습니다.");
    }
    const contentType = headerValue(response.headers, "content-type")?.trim();
    if (!contentType || !/^text\/html(?:\s*;|$)/i.test(contentType)) {
        throw new PublicUrlFetchError("HTML 페이지(text/html)만 가져올 수 있습니다.");
    }
    if (response.body.length > PUBLIC_URL_LIMITS.maximumBodyBytes) {
        throw new PublicUrlFetchError("웹페이지가 허용 크기(5 MiB)를 초과했습니다.");
    }
    return contentType;
}

function combineSignals(signal?: AbortSignal): {
    signal: AbortSignal;
    dispose: () => void;
} {
    const deadlineController = new AbortController();
    const timer = setTimeout(() => {
        deadlineController.abort(new PublicUrlFetchError("웹페이지 가져오기 제한 시간(30초)을 초과했습니다."));
    }, PUBLIC_URL_LIMITS.deadlineMilliseconds);
    const combined = signal
        ? AbortSignal.any([signal, deadlineController.signal])
        : deadlineController.signal;
    return {
        signal: combined,
        dispose: () => clearTimeout(timer)
    };
}

function waitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) {
        return Promise.reject(signal.reason ?? new PublicUrlFetchError("가져오기가 취소되었습니다."));
    }
    return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => {
            reject(signal.reason ?? new PublicUrlFetchError("가져오기가 취소되었습니다."));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        promise.then(
            (value) => {
                signal.removeEventListener("abort", onAbort);
                resolve(value);
            },
            (error: unknown) => {
                signal.removeEventListener("abort", onAbort);
                reject(error);
            }
        );
    });
}

function createPinnedLookup(address: ResolvedAddress): LookupFunction {
    return ((_hostname: string, options: LookupOptions, callback: (
        error: NodeJS.ErrnoException | null,
        result: string | LookupAddress[],
        family?: number
    ) => void) => {
        if (options?.all) {
            callback(null, [{ address: address.address, family: address.family }]);
            return;
        }
        callback(null, address.address, address.family);
    }) as LookupFunction;
}

async function requestPinnedAddress(
    url: URL,
    address: ResolvedAddress,
    signal: AbortSignal
): Promise<UrlHttpResponse> {
    const expectedAddress = normalizedAddress(address.address);
    const baseConnector = buildConnector({
        lookup: createPinnedLookup(address),
        timeout: PUBLIC_URL_LIMITS.connectTimeoutMilliseconds
    });
    const connector: ReturnType<typeof buildConnector> = (options, callback) => {
        baseConnector(options, (error, socket) => {
            if (error || !socket) {
                callback(error ?? new Error("연결 소켓을 만들지 못했습니다."), null);
                return;
            }
            const actualAddress = socket.remoteAddress;
            if (
                !actualAddress ||
                !isPublicIpAddress(actualAddress) ||
                normalizedAddress(actualAddress) !== expectedAddress
            ) {
                socket.destroy();
                callback(
                    new PublicUrlSecurityError("검증한 IP와 실제 연결 IP가 달라 요청을 중단했습니다."),
                    null
                );
                return;
            }
            callback(null, socket);
        });
    };
    const client = new Client(url.origin, {
        connect: connector,
        pipelining: 1,
        maxHeaderSize: PUBLIC_URL_LIMITS.maximumHeaderBytes,
        headersTimeout: PUBLIC_URL_LIMITS.headersTimeoutMilliseconds,
        bodyTimeout: PUBLIC_URL_LIMITS.bodyTimeoutMilliseconds,
        maxResponseSize: PUBLIC_URL_LIMITS.maximumBodyBytes
    });

    try {
        const response: Dispatcher.ResponseData = await client.request({
            path: `${url.pathname}${url.search}`,
            method: "GET",
            signal,
            reset: true,
            headers: {
                accept: "text/html,application/xhtml+xml;q=0.9",
                "accept-encoding": "identity",
                "user-agent": "Knowledge-Importer/0.1"
            }
        });
        const headers = response.headers as Record<string, string | string[] | undefined>;
        if (REDIRECT_STATUSES.has(response.statusCode) || response.statusCode !== 200) {
            response.body.destroy();
            return {
                statusCode: response.statusCode,
                headers,
                body: Buffer.alloc(0)
            };
        }

        const contentLength = Number(headerValue(headers, "content-length"));
        if (
            Number.isFinite(contentLength) &&
            contentLength > PUBLIC_URL_LIMITS.maximumBodyBytes
        ) {
            response.body.destroy();
            throw new PublicUrlFetchError("웹페이지가 허용 크기(5 MiB)를 초과했습니다.");
        }
        return {
            statusCode: response.statusCode,
            headers,
            body: Buffer.from(await response.body.bytes())
        };
    } finally {
        await client.destroy();
    }
}

export class PublicUrlFetcher {
    private readonly resolve: NonNullable<PublicUrlFetcherDependencies["resolve"]>;
    private readonly request: NonNullable<PublicUrlFetcherDependencies["request"]>;

    public constructor(dependencies: PublicUrlFetcherDependencies = {}) {
        this.resolve = dependencies.resolve ?? resolvePublicAddresses;
        this.request = dependencies.request ?? requestPinnedAddress;
    }

    public async fetch(value: string, signal?: AbortSignal): Promise<PublicUrlFetchResult> {
        const requested = validatePublicUrl(value);
        let current = requested;
        let redirectCount = 0;
        const combined = combineSignals(signal);

        try {
            while (true) {
                if (combined.signal.aborted) {
                    throw combined.signal.reason ?? new PublicUrlFetchError("가져오기가 취소되었습니다.");
                }
                const addresses = await waitWithSignal(
                    this.resolve(current.hostname),
                    combined.signal
                );
                if (
                    addresses.length === 0 ||
                    addresses.some((entry) => !isPublicIpAddress(entry.address))
                ) {
                    throw new PublicUrlSecurityError("공인 IP 주소로 확인된 호스트만 가져올 수 있습니다.");
                }

                let response: UrlHttpResponse | undefined;
                let lastError: unknown;
                for (const address of addresses) {
                    try {
                        response = await this.request(current, address, combined.signal);
                        break;
                    } catch (error) {
                        if (
                            error instanceof PublicUrlSecurityError ||
                            error instanceof PublicUrlFetchError ||
                            combined.signal.aborted
                        ) {
                            throw error;
                        }
                        lastError = error;
                    }
                }
                if (!response) {
                    const detail = lastError instanceof Error ? `: ${lastError.message}` : "";
                    throw new PublicUrlFetchError(`웹 서버에 연결하지 못했습니다${detail}`);
                }

                if (REDIRECT_STATUSES.has(response.statusCode)) {
                    const location = headerValue(response.headers, "location");
                    if (!location) {
                        throw new PublicUrlFetchError("리다이렉트 응답에 이동할 URL이 없습니다.");
                    }
                    if (redirectCount >= PUBLIC_URL_LIMITS.maximumRedirects) {
                        throw new PublicUrlFetchError("리다이렉트 허용 횟수(5회)를 초과했습니다.");
                    }
                    current = validatePublicUrl(new URL(location, current).href);
                    redirectCount += 1;
                    continue;
                }

                const contentType = validateHtmlResponse(response);
                return {
                    requestedUrl: requested.href,
                    finalUrl: current.href,
                    fetchedAt: new Date().toISOString(),
                    contentType,
                    redirectCount,
                    body: response.body
                };
            }
        } finally {
            combined.dispose();
        }
    }
}
