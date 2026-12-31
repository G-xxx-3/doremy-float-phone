/**
 * 生图请求的健壮执行器
 *
 * 覆盖线上遇到的异常场景：
 *   1. 失败重试      —— 网络抖动、上游 5xx、限流等可重试错误自动重试（指数退避）
 *   2. 错误提示      —— 把上游五花八门的错误体翻译成用户能看懂的中文
 *   3. 超时          —— 单次请求超时可控，并区分「超时」与「连接失败」
 *   4. 返回格式异常  —— 响应不是 JSON、或缺少图片字段时给出明确原因
 *   5. 结果为空      —— data 数组为空 / 图片字段为空字符串 / base64 解不出内容
 *
 * 该模块同时被服务端代理路由（app/api/image-generation/route.ts）与
 * 浏览器直连链路（lib/image-generation-service.ts）使用，保证两条链路的
 * 行为一致。
 */

/** 生图请求最终失败时抛出的错误，带上可读原因与是否可重试。 */
export class ImageGenerationError extends Error {
    readonly status?: number;
    readonly retryable: boolean;
    readonly providerHint?: string;

    constructor(message: string, options: { status?: number; retryable?: boolean; providerHint?: string } = {}) {
        super(message);
        this.name = "ImageGenerationError";
        this.status = options.status;
        this.retryable = options.retryable ?? false;
        this.providerHint = options.providerHint;
    }
}

/** 是否值得重试：网络错误、限流、上游临时故障。 */
export function isRetryableImageError(error: unknown): boolean {
    if (error instanceof ImageGenerationError) return error.retryable;
    if (error instanceof Error) {
        // fetch 层的网络故障（TypeError: Failed to fetch / NetworkError）
        if (error.name === "TypeError" || error.name === "AbortError" || /fetch failed|network|ECONNRESET|ETIMEDOUT/i.test(error.message)) {
            return true;
        }
    }
    return false;
}

/**
 * 把上游返回的错误体翻译成中文提示。
 * 上游常见形态：{"error":{"message":"...","code":"..."}} / {"error":"..."} /
 * {"message":"..."} / 纯文本。
 */
export function describeImageApiError(status: number, rawBody: string): string {
    const body = String(rawBody || "").trim();
    let detail = "";
    try {
        const parsed = JSON.parse(body);
        const err = parsed?.error;
        if (typeof err === "string") detail = err;
        else if (err && typeof err === "object") {
            detail = String(err.message || err.code || err.type || "");
            if (!detail && err.code) detail = String(err.code);
        } else if (typeof parsed?.message === "string") detail = parsed.message;
        else if (typeof parsed?.detail === "string") detail = parsed.detail;
    } catch {
        detail = body;
    }
    detail = detail.replace(/\s+/g, " ").trim().slice(0, 300);

    switch (status) {
        case 400: return `请求参数有误${detail ? `：${detail}` : ""}（检查模型名、尺寸与提示词是否被该服务支持）`;
        case 401: return `API Key 无效或已过期${detail ? `：${detail}` : ""}`;
        case 403: return `没有调用该模型的权限${detail ? `：${detail}` : ""}（检查账号是否开通了此模型）`;
        case 404: return `接口地址不存在${detail ? `：${detail}` : ""}（检查 Base URL 是否填对、该服务是否提供此端点）`;
        case 408: return "上游请求超时，请稍后重试";
        case 413: return "请求内容过大（参考图太多或太大），请减少参考图数量";
        case 422: return `请求参数不被接受${detail ? `：${detail}` : ""}`;
        case 429: return `调用过于频繁或额度不足${detail ? `：${detail}` : ""}`;
        case 500:
        case 502:
        case 503:
        case 504: return `生图服务暂时不可用${detail ? `：${detail}` : ""}`;
        default:
            if (status >= 400) return `生图 API 返回错误 ${status}${detail ? `：${detail}` : ""}`;
            return `生图 API 返回错误 ${status}${detail ? `：${detail}` : ""}`;
    }
}

/** 判断某个 HTTP 状态码是否值得重试。 */
export function isRetryableStatus(status: number): boolean {
    // 408 超时、429 限流、5xx 上游故障都值得重试。
    // 4xx 的其它状态是请求本身有问题，重试无意义。
    return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * 从生图 API 的响应体里取出图片。
 * 覆盖：data[].url / data[].b64_json / url / b64_json / images[] / output[] 等
 * 常见形态，并对「结构不认识」与「结构对但内容为空」给出不同原因。
 */
export function extractImagePayload(json: unknown): {
    ok: true;
    kind: "url" | "b64";
    url?: string;
    b64?: string;
    mimeType?: string;
    revisedPrompt?: string;
} | {
    ok: false;
    reason: string;
    keys: string[];
} {
    if (!json || typeof json !== "object") {
        return { ok: false, reason: "响应不是 JSON 对象", keys: [] };
    }
    const record = json as Record<string, unknown>;

    const pickString = (value: unknown): { text: string; isUrl: boolean } | null => {
        if (typeof value !== "string") return null;
        const trimmed = value.trim();
        if (!trimmed) return null;
        return { text: trimmed, isUrl: /^https?:\/\//i.test(trimmed) };
    };

    // 优先 data 数组（OpenAI 兼容形态）
    const data = record.data;
    if (Array.isArray(data)) {
        if (data.length === 0) {
            return { ok: false, reason: "接口返回了空结果（data 数组为空），可能是提示词被内容策略拦截或该模型无输出", keys: ["data"] };
        }
        for (const item of data) {
            if (!item || typeof item !== "object") continue;
            const obj = item as Record<string, unknown>;
            const revisedPrompt = typeof obj.revised_prompt === "string" ? obj.revised_prompt : undefined;
            for (const key of ["b64_json", "base64", "b64", "image"]) {
                const picked = pickString(obj[key]);
                if (!picked) continue;
                if (picked.isUrl) return { ok: true, kind: "url", url: picked.text, revisedPrompt };
                if (picked.text.length > 32) return { ok: true, kind: "b64", b64: picked.text, revisedPrompt };
            }
            for (const key of ["url", "image_url"]) {
                const picked = pickString(obj[key]);
                if (picked?.isUrl) return { ok: true, kind: "url", url: picked.text, revisedPrompt };
                if (obj[key] && typeof obj[key] === "object") {
                    const nested = pickString((obj[key] as Record<string, unknown>).url);
                    if (nested?.isUrl) return { ok: true, kind: "url", url: nested.text, revisedPrompt };
                }
            }
        }
        // data 数组存在但里面没有可识别的图片
        const first = data[0] as Record<string, unknown> | undefined;
        return {
            ok: false,
            reason: `接口返回了 data 数组但其中没有图片字段${first ? `（该条只有：${Object.keys(first).join(",") || "空"}）` : ""}`,
            keys: Object.keys(first || {}),
        };
    }

    // 顶层字段（部分服务直接返回 url / b64_json）
    for (const key of ["b64_json", "base64", "b64", "image", "result"]) {
        const picked = pickString(record[key]);
        if (!picked) continue;
        if (picked.isUrl) return { ok: true, kind: "url", url: picked.text };
        if (picked.text.length > 32) return { ok: true, kind: "b64", b64: picked.text };
    }
    for (const key of ["url", "image_url"]) {
        const picked = pickString(record[key]);
        if (picked?.isUrl) return { ok: true, kind: "url", url: picked.text };
        if (record[key] && typeof record[key] === "object") {
            const nested = pickString((record[key] as Record<string, unknown>).url);
            if (nested?.isUrl) return { ok: true, kind: "url", url: nested.text };
        }
    }
    for (const key of ["images", "output", "content", "results"]) {
        const arr = record[key];
        if (!Array.isArray(arr)) continue;
        if (arr.length === 0) {
            return { ok: false, reason: `接口返回了空的 ${key} 数组，没有生成任何图片`, keys: [key] };
        }
        for (const item of arr) {
            const picked = pickString(item);
            if (picked?.isUrl) return { ok: true, kind: "url", url: picked.text };
            if (picked && picked.text.length > 32) return { ok: true, kind: "b64", b64: picked.text };
            if (item && typeof item === "object") {
                const obj = item as Record<string, unknown>;
                const nestedUrl = pickString(obj.url);
                if (nestedUrl?.isUrl) return { ok: true, kind: "url", url: nestedUrl.text };
                const nestedB64 = pickString(obj.b64_json) || pickString(obj.base64);
                if (nestedB64 && nestedB64.text.length > 32) return { ok: true, kind: "b64", b64: nestedB64.text };
            }
        }
    }

    // 已知的服务商错误体：直接转成可读原因
    const errorNode = record.error;
    if (errorNode) {
        const message = typeof errorNode === "string"
            ? errorNode
            : String((errorNode as Record<string, unknown>)?.message || (errorNode as Record<string, unknown>)?.code || "");
        if (message) {
            return { ok: false, reason: `接口返回错误：${message}`, keys: Object.keys(record) };
        }
    }
    if (typeof record.message === "string" && record.message.trim()) {
        return { ok: false, reason: `接口返回：${record.message}`, keys: Object.keys(record) };
    }

    return {
        ok: false,
        reason: `无法识别的响应结构（顶层字段：${Object.keys(record).join(",") || "空"}）`,
        keys: Object.keys(record),
    };
}

export type ImageRequestAttempt = (fetchImpl: typeof fetch) => Promise<Response>;

export type ImageRequestRetryOptions = {
    /** 最大尝试次数（含首次）。默认 3。 */
    maxAttempts?: number;
    /** 首次重试前的等待毫秒数，默认 1200；之后按指数退避。 */
    baseDelayMs?: number;
    /** 单次请求超时毫秒数。 */
    timeoutMs?: number;
    /** 外部取消信号。 */
    signal?: AbortSignal;
    /** 重试过程中的提示回调（用于界面提示「第 2 次尝试」）。 */
    onRetry?: (info: { attempt: number; maxAttempts: number; reason: string; delayMs: number }) => void;
    /** 自定义 fetch 实现（服务端用 undici，浏览器用原生 fetch）。 */
    fetchImpl?: typeof fetch;
};

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
    }, ms);
    const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
});

/**
 * 带重试与超时的生图请求执行器。
 *
 * 只对「可重试」的错误重试：网络故障、429 限流、5xx 上游故障。
 * 4xx（参数/鉴权/地址错误）立刻失败并给出可读原因，避免无谓地重复计费。
 */
export async function requestImageWithRetry(
    attempt: ImageRequestAttempt,
    options: ImageRequestRetryOptions = {},
): Promise<Response> {
    const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    const baseDelay = Math.max(0, options.baseDelayMs ?? 1200);
    const timeoutMs = options.timeoutMs ?? 120_000;
    const fetchImpl = options.fetchImpl ?? fetch;

    let lastError: unknown = null;

    for (let attemptIndex = 1; attemptIndex <= maxAttempts; attemptIndex += 1) {
        if (options.signal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
        }
        const controller = new AbortController();
        let timedOut = false;
const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
        const onOuterAbort = () => controller.abort();
        options.signal?.addEventListener("abort", onOuterAbort, { once: true });

        try {
            const response = await attempt.call(null, fetchImpl);
            if (response.ok) {
                return response;
            }
            // 上游返回了错误状态：读出错误体，供上层翻译，同时决定是否重试。
            const errorBody = await response.text().catch(() => "");
            const retryable = isRetryableStatus(response.status);
            if (!retryable || attemptIndex >= maxAttempts) {
                const error = new ImageGenerationError(
                    describeImageApiError(response.status, errorBody),
                    { status: response.status, retryable },
                );
                (error as ImageGenerationError & { rawBody?: string }).rawBody = errorBody;
                throw error;
            }
            lastError = new ImageGenerationError(
                describeImageApiError(response.status, errorBody),
                { status: response.status, retryable },
            );
        } catch (error) {
            if (error instanceof ImageGenerationError) {
                // 上面的分支处理过；走到这里说明是可重试但已达上限
                throw error;
            }
            if (options.signal?.aborted) {
                // 外部取消：原样抛出 AbortError，调用方据此区分「用户取消」与「请求失败」
                throw new DOMException("Aborted", "AbortError");
            }
            const aborted = error instanceof Error && (error.name === "AbortError" || /abort/i.test(error.message));
            lastError = aborted && !timedOut
                // 外部取消导致的中断（理论上上面已拦），按失败处理
                ? new ImageGenerationError(`生图请求已中断`, { retryable: false })
                : aborted && timedOut
                // 内部超时：转成可读提示并允许重试（上游可能只是慢）
                ? new ImageGenerationError(`生图请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒未返回）`, { retryable: true })
                : new ImageGenerationError(
                    `生图请求失败：${error instanceof Error ? error.message : String(error)}`,
                    { retryable: isRetryableImageError(error) },
                );
        } finally {
            clearTimeout(timer);
            options.signal?.removeEventListener("abort", onOuterAbort);
        }

        // 需要重试：退避后继续
        if (attemptIndex < maxAttempts && isRetryableImageError(lastError)) {
            const delayMs = Math.round(baseDelay * Math.pow(2, attemptIndex - 1));
            options.onRetry?.({
                attempt: attemptIndex + 1,
                maxAttempts,
                reason: lastError instanceof Error ? lastError.message : String(lastError),
                delayMs,
            });
            await sleep(delayMs, options.signal);
            continue;
        }
        throw lastError;
    }

    throw lastError ?? new ImageGenerationError("生图请求失败", { retryable: true });
}
