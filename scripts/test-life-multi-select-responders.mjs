#!/usr/bin/env node
/* 生活系统多人选角回归测试：复现并验证「选 3、4 个角色只有部分角色回复」的修复。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../lib/life/life-engine.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const moduleBox = { exports: {} };
vm.runInNewContext(compiled, {
    module: moduleBox, exports: moduleBox.exports,
    console, JSON, Set, Map, Array, String, Number, Boolean, RegExp, Date, Math,
}, { filename: "life-engine.cjs" });
const { buildLifeSceneResponderQueue } = moduleBox.exports;

let pass = 0;
let fail = 0;
function T(name, ok) {
    if (ok) { pass++; console.log("  ✅ " + name); }
    else { fail++; console.log("  ❌ " + name); }
}

// ---- 修复前的问题：普通互动最多只让 2 个人说话 ----
// 修复前：selectedCharacterId 只接受单个角色，且 targetCount 硬编码 min(2, present.length)。
// 用户选 3 个角色 → 只有 1 个进队列 → 其余 2 个永远不回复。

const three = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c"],
    randomEnabled: false,
    randomSeed: 1,
    selectedCharacterIds: ["a", "b", "c"],
});
T("选 3 个角色时 3 个都进入响应队列", three.length === 3 && ["a", "b", "c"].every(id => three.includes(id)));

const four = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c", "d"],
    randomEnabled: false,
    randomSeed: 1,
    selectedCharacterIds: ["a", "b", "c", "d"],
});
T("选 4 个角色时 4 个都进入响应队列", four.length === 4);

const six = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c", "d", "e", "f"],
    randomEnabled: false,
    randomSeed: 1,
    selectedCharacterIds: ["a", "b", "c", "d", "e", "f"],
});
T("选 6 个角色时 6 个都进入响应队列", six.length === 6);

// ---- 选中的角色优先于随机补充，且顺序稳定 ----
const ordered = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c", "d"],
    randomEnabled: true,
    randomSeed: 42,
    selectedCharacterIds: ["c", "a"],
});
T("选中的角色排在前面", ordered[0] === "c" && ordered[1] === "a");
T("选中的角色不会重复出现", new Set(ordered).size === ordered.length);

// ---- 兼容性：旧的单数 selectedCharacterId 仍然有效 ----
const legacy = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c"],
    randomEnabled: true,
    randomSeed: 1,
    selectedCharacterId: "a",
    awarenessCharacterId: "c",
});
T("旧调用方式（单数 selectedCharacterId）行为不变",
    legacy.length === 2 && legacy[0] === "a" && legacy.includes("c"));

// ---- 全部在场但一个都没选：仍然保持原有「普通互动最多两人」的克制 ----
const nobody = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c", "d"],
    randomEnabled: true,
    randomSeed: 1,
});
T("未明确选择时普通互动仍最多 2 人（避免全员复读）", nobody.length === 2);

// ---- 集体活动：人数比例仍然生效 ----
const collective = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c", "d", "e", "f"],
    randomEnabled: true,
    randomSeed: 1,
    interactionKind: "collective",
    interactionText: "大家一起吃火锅吧",
});
T("集体活动按人数比例放大（不少于 3 人）", collective.length >= 3 && collective.length <= 6);

// ---- 集体活动 + 全员邀请 ----
const wholeGroup = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c", "d"],
    randomEnabled: true,
    randomSeed: 1,
    interactionKind: "collective",
    interactionText: "大家都来",
    selectedCharacterIds: ["a", "b", "c", "d"],
});
T("全员邀请时全员进入队列", wholeGroup.length === 4);

// ---- 选中的角色不在场时不能进入队列 ----
const notPresent = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b"],
    randomEnabled: false,
    randomSeed: 1,
    selectedCharacterIds: ["a", "z"],
});
T("未在场的角色不会被加入队列", notPresent.length === 1 && notPresent[0] === "a");

// ---- 去重：同一角色被多条路径选中只出现一次 ----
const dedup = buildLifeSceneResponderQueue({
    presentCharacterIds: ["a", "b", "c"],
    randomEnabled: false,
    randomSeed: 1,
    selectedCharacterIds: ["a", "a"],
    selectedCharacterId: "a",
    mentionedCharacterIds: ["a", "b"],
});
T("同一角色不会重复入队", new Set(dedup).size === dedup.length && dedup.includes("a") && dedup.includes("b"));

console.log(`\n${fail === 0 ? "✅" : "❌"} Life multi-select responders: ${pass} passed / ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
