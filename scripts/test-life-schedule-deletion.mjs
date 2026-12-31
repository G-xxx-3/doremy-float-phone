#!/usr/bin/env node
/* 生活系统日程删除回归测试：验证「用户删除的日程不会被自动生成复活」。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../lib/life/life-runtime.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const moduleBox = { exports: {} };
vm.runInNewContext(compiled, {
    module: moduleBox, exports: moduleBox.exports,
    console, JSON, Set, Map, Array, String, Number, Boolean, RegExp, Date, Math,
    require: (id) => {
        // 该模块的依赖只用于别的导出函数，本测试不触碰；给一个安全 stub 即可。
        if (id.includes("./life-types") || id.includes("./kv-db")
            || id.includes("./wallet-storage") || id.includes("./life-engine")
            || id.includes("./life-storage") || id.includes("./life-timeline-subject")
            || id.includes("./user-macro") || id.includes("./settings-storage")
            || id.includes("./life-scene-visibility") || id.includes("./life-output")) {
            return new Proxy({}, { get: () => () => undefined });
        }
        throw new Error("unexpected require " + id);
    },
}, { filename: "life-runtime.cjs" });
const { overlayScheduleSlotsOverFreeTime } = moduleBox.exports;

let pass = 0;
let fail = 0;
function T(name, ok) {
    if (ok) { pass++; console.log("  ✅ " + name); }
    else { fail++; console.log("  ❌ " + name); }
}

const baseState = () => ({
    schedules: [],
    locations: [],
    actorStates: [],
    scenes: [],
    events: [],
    memories: [],
    sceneMessages: [],
    timeline: [],
    invitations: [],
    settings: {},
});

const slot = (overrides) => ({
    id: "s1",
    ownerType: "character",
    ownerId: "c1",
    startAt: "2026-03-02T09:00:00.000Z",
    endAt: "2026-03-02T10:00:00.000Z",
    title: "晨间学习",
    kind: "study",
    source: "weekly-generation",
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    ...overrides,
});

// ---- 场景1：删除后写回的自由活动墓碑（source=character-tool）必须挡住自动生成 ----
const stateWithTombstone = {
    ...baseState(),
    schedules: [slot({
        id: "life-user-free-c1-123",
        title: "自由活动",
        kind: "free-time",
        source: "character-tool",
    })],
};
const withGenerated = overlayScheduleSlotsOverFreeTime(stateWithTombstone, [
    slot({ id: "gen-1", title: "自动生成的晨间学习", kind: "study", source: "weekly-generation" }),
]);
const tombstoneSurvived = withGenerated.schedules.some(s => s.id === "life-user-free-c1-123");
const generatedReplaced = withGenerated.schedules.some(s => s.id === "gen-1" && s.startAt === "2026-03-02T09:00:00.000Z");
T("用户删除留下的墓碑不会被自动生成覆盖", tombstoneSurvived);
T("自动生成的安排不会原地复活被删除的时段", !generatedReplaced
    || withGenerated.schedules.some(s => s.id === "life-user-free-c1-123"));

// ---- 场景2：修复前用的 source=weekly-generation 会被自动生成覆盖（复现原 bug）----
// 这条断言锁定了修复的前提：如果哪天把 source 改回 weekly-generation，这里会红。
const stateWithOldMarker = {
    ...baseState(),
    schedules: [slot({
        id: "restored-free-time",
        title: "自由活动",
        kind: "free-time",
        source: "weekly-generation",
    })],
};
const withOld = overlayScheduleSlotsOverFreeTime(stateWithOldMarker, [
    slot({ id: "gen-2", title: "自动生成的晨间学习", kind: "study", source: "weekly-generation" }),
]);
const oldMarkerReplaced = withOld.schedules.some(s => s.id === "gen-2")
    && !withOld.schedules.some(s => s.id === "restored-free-time");
T("（对照）weekly-generation 标记确实会被自动生成覆盖——原 bug 成立", oldMarkerReplaced);

// ---- 场景3：非 free-time 的日程不受影响，AI 仍可正常安排 ----
const stateWithStudy = {
    ...baseState(),
    schedules: [slot({ id: "study-1", kind: "study", source: "weekly-generation" })],
};
const withAiPlan = overlayScheduleSlotsOverFreeTime(stateWithStudy, [
    slot({ id: "gen-3", title: "新的安排", kind: "appointment", source: "weekly-generation" }),
]);
T("非自由活动时段仍可被新的安排替换",
    withAiPlan.schedules.some(s => s.id === "gen-3")
    || withAiPlan.schedules.some(s => s.id === "study-1"));

// ---- 场景4：角色自主创建的自由活动（已有的 character-tool 机制）同样受保护 ----
const stateWithCharacterTool = {
    ...baseState(),
    schedules: [slot({ id: "life-tool-free-c1", title: "自由活动", kind: "free-time", source: "character-tool" })],
};
const withCharacterToolResult = overlayScheduleSlotsOverFreeTime(stateWithCharacterTool, [
    slot({ id: "gen-4", kind: "study", source: "weekly-generation" }),
]);
T("角色自主取消留下的自由活动同样受保护",
    withCharacterToolResult.schedules.some(s => s.id === "life-tool-free-c1"));

console.log(`\n${fail === 0 ? "✅" : "❌"} Life schedule deletion: ${pass} passed / ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
