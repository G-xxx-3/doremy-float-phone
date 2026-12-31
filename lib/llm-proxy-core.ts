/**
 * LLM 服务端代理的核心逻辑（与 Next 路由解耦，便于单测）。
 *
 * 存在的理由：智谱等 OpenAI 兼容服务商的 CORS 预检响应缺少
 * `Access-Control-Allow-Origin` 头，按 Fetch 规范浏览器会在请求真正发出前
 * 就拦截，导致网页端表现为「连不上」，而同一把 Key 在原生客户端或 curl
 * 下完全正常。改由本站服务端转发即可绕过浏览器的 CORS 检查。
 */

import { ProxyAgent, fetch as undiciFetch, type Dispatcher } from "undici";

export function getProxyDispatcher(): Dispatcher | undefined {
    const proxyUrl = process.env.https_proxy || process.env.HTTPS_PROXY
        || process.env.http_proxy || process.env.HTTP_PROXY;
    return proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
}

/** 服务端 SSRF 防线：禁止代理探测本机/内网/云元数据地址。 */
export function isPrivateIpv4(host: string): boolean {
    const parts = host.split(".").map(part => Number(part));
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
    const [a, b] = parts;
    return a === 0
        || a === 10
        || a === 127
        || (a === 169 && b === 254)
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168)
        || (a === 100 && b >= 64 && b <= 127);
}

/** 只允许转发到已知的 LLM 服务商域名，避免被当成通用跳板。 */
export const ALLOWED_LLM_HOST_SUFFIXES = [
    "openai.com",
    "anthropic.com",
    "googleapis.com",
    "deepseek.com",
    "groq.com",
    "openrouter.ai",
    "moonshot.cn",
    "bigmodel.cn",
    "siliconflow.cn",
    "together.xyz",
    "aliyuncs.com",
    "alibabacloud.com",
    "opencode.ai",
    "z.ai",
] as const;

export function blockedProxyUrlReason(rawUrl: string): string | null {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return "URL 格式不合法";
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        return "只允许 http/https URL";
    }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const isIpv6Literal = host.includes(":");
    const blocked = host === "localhost"
        || host.endsWith(".localhost")
        || host.endsWith(".local")
        || host.endsWith(".internal")
        || host === "::1"
        || host === "0:0:0:0:0:0:0:1"
        || (isIpv6Literal && (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80") || host === "::ffff:"))
        || isPrivateIpv4(host);
    if (blocked) return "不允许代理访问本机或内网地址";
    if (!ALLOWED_LLM_HOST_SUFFIXES.some(suffix => host === suffix || host.endsWith(`.${suffix}`))) {
        return `目标域名不在允许列表内：${host}`;
    }
    return null;
}

export type LlmProxyResult = {
    status: number;
    statusText?: string;
    headers: Record<string, string>;
    body: Buffer;
};

export type LlmProxyFailure = {
    status: number;
    error: string;
    errorName?: string;
    cause?: string;
    url?: string;
};

/**
 * 执行一次代理转发。
 * 成功返回上游的响应；被 SSRF 拦截或上游不可达时返回失败信息。
 */
export async function forwardLlmRequest(input: {
    url: string;
    headers?: Record<string, unknown>;
    body?: unknown;
    timeoutMs?: number;
}): Promise<LlmProxyResult | LlmProxyFailure> {
    const { url: requestUrl, headers, body } = input;
    const blocked = blockedProxyUrlReason(requestUrl);
    if (blocked) {
        return { status: 400, error: blocked, url: requestUrl };
    }

    const targetUrl = new URL(requestUrl);
    const outgoingHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers || {})) {
        if (value === undefined || value === null) continue;
        const lower = key.toLowerCase();
        // 逐跳头不应转发
        if (lower === "host" || lower === "connection" || lower === "content-length"
            || lower === "origin" || lower === "referer" || lower === "cookie") continue;
        outgoingHeaders[key] = String(value);
    }

    const dispatcher = getProxyDispatcher();
    const controller = new AbortController();
    const effectiveTimeout = Math.min(Math.max(Number(input.timeoutMs) || 120_000, 1_000), 600_000);
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);
    try {
        const upstream = await undiciFetch(targetUrl.toString(), {
            method: "POST",
            headers: outgoingHeaders,
            body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
            signal: controller.signal,
            dispatcher,
        } as Parameters<typeof undiciFetch>[1]);
        const responseHeaders: Record<string, string> = {};
        const contentType = upstream.headers.get("content-type");
        if (contentType) responseHeaders["Content-Type"] = contentType;
        const cacheControl = upstream.headers.get("cache-control");
        if (cacheControl) responseHeaders["Cache-Control"] = cacheControl;
        return {
            status: upstream.status,
            statusText: upstream.statusText,
            headers: responseHeaders,
            body: Buffer.from(await upstream.arrayBuffer()),
        };
    } catch (error) {
        // 配置了代理但代理不可用（如本机代理端口未监听）时，回退到直连再试一次。
        // 直连也失败才认定为真正的转发失败。
        if (dispatcher && !controller.signal.aborted) {
            try {
                const direct = await undiciFetch(targetUrl.toString(), {
                    method: "POST",
                    headers: outgoingHeaders,
                    body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
                    signal: controller.signal,
                } as Parameters<typeof undiciFetch>[1]);
                const responseHeaders: Record<string, string> = {};
                const contentType = direct.headers.get("content-type");
                if (contentType) responseHeaders["Content-Type"] = contentType;
                const cacheControl = direct.headers.get("cache-control");
                if (cacheControl) responseHeaders["Cache-Control"] = cacheControl;
                return {
                    status: direct.status,
                    statusText: direct.statusText,
                    headers: responseHeaders,
                    body: Buffer.from(await direct.arrayBuffer()),
                };
            } catch (directError) {
                error = directError;
            }
        }
        const aborted = error instanceof Error && (error.name === "AbortError" || /abort/i.test(error.message));
        return {
            status: aborted ? 504 : 502,
            error: aborted ? "LLM 代理请求超时" : "LLM 代理请求失败",
            errorName: error instanceof Error ? error.name : undefined,
            cause: error instanceof Error ? error.message : String(error),
            url: requestUrl,
        };
    } finally {
        clearTimeout(timer);
    }
}
