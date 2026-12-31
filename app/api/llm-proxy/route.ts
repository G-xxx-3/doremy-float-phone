import { NextRequest, NextResponse } from "next/server";
import { forwardLlmRequest } from "@/lib/llm-proxy-core";

export const maxDuration = 120;

/**
 * Server-side proxy for LLM chat requests.
 *
 * Some OpenAI-compatible providers (notably Zhipu / bigmodel.cn) answer the
 * actual POST request with `Access-Control-Allow-Origin`, but their CORS
 * preflight (OPTIONS) response omits the header entirely. Per the Fetch spec
 * the browser then rejects the request before it is ever sent, so the provider
 * looks "unreachable" from a web build while working fine from a native
 * client. Routing those providers through this endpoint removes the browser's
 * CORS check from the equation.
 *
 * The forwarding logic lives in lib/llm-proxy-core.ts so it can be unit-tested
 * without booting a Next server.
 *
 * POST /api/llm-proxy
 * Body: { url, headers, body }
 */
export async function POST(req: NextRequest) {
    let requestUrlForDebug = "";
    try {
        const { url, headers, body, timeoutMs } = await req.json();
        requestUrlForDebug = String(url || "");
        const result = await forwardLlmRequest({ url: requestUrlForDebug, headers, body, timeoutMs });
        if ("error" in result) {
            return NextResponse.json(
                {
                    error: result.error,
                    errorName: result.errorName,
                    cause: result.cause,
                    url: requestUrlForDebug,
                },
                { status: result.status },
            );
        }
        return new NextResponse(new Uint8Array(result.body), {
            status: result.status,
            statusText: result.statusText,
            headers: result.headers,
        });
    } catch (error) {
        return NextResponse.json(
            {
                error: "LLM 代理请求失败",
                errorName: error instanceof Error ? error.name : undefined,
                cause: error instanceof Error ? error.message : String(error),
                url: requestUrlForDebug,
            },
            { status: 500 },
        );
    }
}
