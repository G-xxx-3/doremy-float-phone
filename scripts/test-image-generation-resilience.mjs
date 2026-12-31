#!/usr/bin/env node
/* 生图异常处理回归测试：重试、超时、错误提示、格式异常、空结果。 */
import assert from "node:assert/strict";
import {
    ImageGenerationError,
    describeImageApiError,
    extractImagePayload,
    isRetryableStatus,
    requestImageWithRetry,
} from "../lib/image-generation-resilience.ts";

let pass = 0;
let fail = 0;
function T(name, ok) {
    if (ok) { pass++; console.log("  ✅ " + name); }
    else { fail++; console.log("  ❌ " + name); }
}

function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    });
}

// ---------- 1. 错误提示翻译 ----------
T("401 提示 Key 无效", describeImageApiError(401, "").includes("API Key"));
T("404 提示地址不存在", describeImageApiError(404, "").includes("接口地址"));
T("429 提示限流", describeImageApiError(429, "").includes("频繁"));
T("500 提示服务不可用", describeImageApiError(500, "").includes("不可用"));
T("能解析上游 error.message",
    describeImageApiError(400, JSON.stringify({ error: { message: "model not found" } })).includes("model not found"));
T("能解析上游 error 字符串",
    describeImageApiError(400, JSON.stringify({ error: "bad size" })).includes("bad size"));
T("能解析纯文本错误体",
    describeImageApiError(400, "invalid_request").includes("invalid_request"));

// ---------- 2. 可重试状态判定 ----------
T("429 可重试", isRetryableStatus(429) === true);
T("500 可重试", isRetryableStatus(500) === true);
T("503 可重试", isRetryableStatus(503) === true);
T("400 不可重试", isRetryableStatus(400) === false);
T("401 不可重试", isRetryableStatus(401) === false);
T("404 不可重试", isRetryableStatus(404) === false);

// ---------- 3. 返回格式解析 ----------
const okUrl = extractImagePayload({ data: [{ url: "https://example.com/a.png" }] });
T("解析 data[].url", okUrl.ok === true && okUrl.kind === "url");
const okB64 = extractImagePayload({ data: [{ b64_json: "A".repeat(200) }] });
T("解析 data[].b64_json", okB64.ok === true && okB64.kind === "b64");
const emptyData = extractImagePayload({ data: [] });
T("空 data 数组给出明确原因", emptyData.ok === false && emptyData.reason.includes("空结果"));
const badShape = extractImagePayload({ data: [{ foo: "bar" }] });
T("data 内无图片字段给出明确原因", badShape.ok === false && badShape.reason.includes("没有图片字段"));
const notJson = extractImagePayload("just a string");
T("非对象响应给出明确原因", notJson.ok === false && notJson.reason.includes("不是 JSON"));
const topUrl = extractImagePayload({ url: "https://example.com/b.png" });
T("解析顶层 url", topUrl.ok === true && topUrl.kind === "url");
const errorBody = extractImagePayload({ error: { message: "quota exceeded" } });
T("错误体转为可读原因", errorBody.ok === false && errorBody.reason.includes("quota exceeded"));
const imagesArray = extractImagePayload({ images: [] });
T("空 images 数组给出明确原因", imagesArray.ok === false && imagesArray.reason.includes("没有生成任何图片"));

// ---------- 4. 重试行为 ----------
{
    let calls = 0;
    const res = await requestImageWithRetry(async () => {
        calls += 1;
        if (calls < 3) return new Response("busy", { status: 503 });
        return jsonResponse({ data: [{ url: "https://example.com/ok.png" }] });
    }, { maxAttempts: 3, baseDelayMs: 1 });
    T("503 连续失败后自动重试并最终成功", res.ok === true && calls === 3);
}
{
    let calls = 0;
    let retryInfo = null;
    try {
        await requestImageWithRetry(async () => {
            calls += 1;
            return new Response("nope", { status: 400 });
        }, { maxAttempts: 3, baseDelayMs: 1, onRetry: (i) => { retryInfo = i; } });
    } catch (e) {
        T("400 不重试，直接抛可读错误",
            e instanceof ImageGenerationError && e.message.includes("请求参数") && calls === 1);
    }
    T("400 时不触发 onRetry", retryInfo === null);
}
{
    let calls = 0;
    try {
        await requestImageWithRetry(async () => {
            calls += 1;
            return new Response("overloaded", { status: 429 });
        }, { maxAttempts: 3, baseDelayMs: 1 });
    } catch (e) {
        T("429 重试到上限后抛出", calls === 3 && e instanceof ImageGenerationError);
    }
}
{
    let calls = 0;
    try {
        await requestImageWithRetry(async () => {
            calls += 1;
            throw new TypeError("Failed to fetch");
        }, { maxAttempts: 3, baseDelayMs: 1 });
    } catch (e) {
        T("网络故障会重试", calls === 3);
        T("网络故障给出可读提示", e instanceof Error && e.message.includes("生图请求失败"));
    }
}
{
    // 外部取消（signal 已 abort）必须原样抛 AbortError，供调用方区分「用户取消」
    const ctrl = new AbortController();
    ctrl.abort();
    try {
        await requestImageWithRetry(async () => {
            throw new DOMException("Aborted", "AbortError");
        }, { maxAttempts: 2, baseDelayMs: 1, signal: ctrl.signal });
    } catch (e) {
        T("外部取消抛出 AbortError（不重试）", e instanceof Error && e.name === "AbortError");
    }
}
{
    // 内部超时（timeoutMs 到期）应转成可读提示，并允许重试
    try {
        await requestImageWithRetry(async () => {
            await new Promise(r => setTimeout(r, 400));
            return jsonResponse({});
        }, { maxAttempts: 1, timeoutMs: 60, baseDelayMs: 1 });
    } catch (e) {
        T("内部超时转为可读提示", e instanceof ImageGenerationError && /超时/.test(e.message));
    }
}
{
    const controller = new AbortController();
    controller.abort();
    let called = false;
    try {
        await requestImageWithRetry(async () => { called = true; return jsonResponse({}); }, {
            maxAttempts: 2, baseDelayMs: 1, signal: controller.signal,
        });
    } catch (e) {
        T("外部取消后不再发起请求", called === false);
    }
}

// ---------- 5. 超时行为 ----------
{
    try {
        await requestImageWithRetry(async () => {
            await new Promise(r => setTimeout(r, 500));
            return jsonResponse({});
        }, { maxAttempts: 1, timeoutMs: 80, baseDelayMs: 1 });
    } catch (e) {
        T("超时抛出可读错误", e instanceof Error && /超时/.test(e.message));
    }
}

console.log(`\n${fail === 0 ? "✅" : "❌"} Image generation resilience: ${pass} passed / ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
