#!/usr/bin/env node
/* LLM 服务端代理回归测试：SSRF 防护 + 允许名单 + 真实转发。 */
import assert from "node:assert/strict";
import { blockedProxyUrlReason, forwardLlmRequest } from "../lib/llm-proxy-core.ts";

let pass = 0;
let fail = 0;
function T(name, ok) {
    if (ok) { pass++; console.log("  ✅ " + name); }
    else { fail++; console.log("  ❌ " + name); }
}

// ---- SSRF 防护：内网/本机/云元数据必须拦住 ----
const BLOCKED = [
    "http://127.0.0.1:22/",
    "http://localhost:8080/",
    "http://192.168.1.1/admin",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "https://evil.example.com/x",
    "file:///etc/passwd",
    "not-a-url",
];
for (const url of BLOCKED) {
    T(`SSRF 拦住 ${url}`, blockedProxyUrlReason(url) !== null);
}

// ---- 允许名单：已知的 LLM 服务商必须放行 ----
const ALLOWED = [
    "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    "https://api.deepseek.com/chat/completions",
    "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    "https://api.openai.com/v1/chat/completions",
    "https://api.siliconflow.cn/v1/chat/completions",
    "https://api.anthropic.com/v1/messages",
    "https://openrouter.ai/api/v1/chat/completions",
    "https://api.moonshot.cn/v1/chat/completions",
    "https://opencode.ai/api/v1/chat/completions",
];
for (const url of ALLOWED) {
    T(`放行 ${url.replace(/^https:\/\//, "").split("/")[0]}`, blockedProxyUrlReason(url) === null);
}

// ---- 真实转发：用假 key，期望穿透到上游拿到上游自己的鉴权错误 ----
// 这验证的是「请求确实到达了服务商并且响应被原样带回」，
// 不依赖任何真实 API Key，也不会产生费用。
const FORWARD_TARGETS = [
    ["智谱", "https://open.bigmodel.cn/api/paas/v4/chat/completions"],
    ["DeepSeek", "https://api.deepseek.com/chat/completions"],
];
for (const [name, url] of FORWARD_TARGETS) {
    const result = await forwardLlmRequest({
        url,
        headers: { "Content-Type": "application/json", Authorization: "Bearer invalid-regression-test-key" },
        body: JSON.stringify({ model: "test-model", messages: [{ role: "user", content: "hi" }] }),
        timeoutMs: 45_000,
    });
    if ("error" in result) {
        T(`${name} 转发到达上游`, false);
        console.log(`       ${result.error} ${result.cause || ""}`);
    } else {
        T(`${name} 转发到达上游（上游返回 ${result.status}）`, result.status === 401);
    }
}

console.log(`\n${fail === 0 ? "✅" : "❌"} LLM proxy: ${pass} passed / ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
