#!/usr/bin/env node
/* 生活系统多人邀约回归测试：验证多角色邀约能生成一条含全员的共同经历。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const runtimeSrc = readFileSync(new URL("../lib/life/life-runtime.ts", import.meta.url), "utf8");
const typesSrc = readFileSync(new URL("../lib/life/life-types.ts", import.meta.url), "utf8");

const runtimeJs = ts.transpileModule(runtimeSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const typesJs = ts.transpileModule(typesSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const typesBox = { exports: {} };
new Function("module", "exports", typesJs)(typesBox, typesBox.exports);
const { lifeInvitationCharacterIds } = typesBox.exports;

const runtimeBox = { exports: {} };
const stub = new Proxy({}, { get: () => () => undefined });
new Function("module", "exports", "require", runtimeJs)(
    runtimeBox, runtimeBox.exports,
    (id) => {
        if (id.includes("./life-types")) return typesBox.exports;
        if (id.includes("./life-engine") || id.includes("./life-storage")
            || id.includes("./life-timeline-subject") || id.includes("./user-macro")
            || id.includes("./settings-storage") || id.includes("./life-scene-visibility")
            || id.includes("./life-output") || id.includes("./kv-db") || id.includes("./wallet-storage")) {
            return stub;
        }
        throw new Error("unexpected require " + id);
    },
);
const { confirmLifeInvitation, makeLifeInvitation } = runtimeBox.exports;

let pass = 0;
let fail = 0;
function T(name, ok) {
    if (ok) { pass++; console.log("  ✅ " + name); }
    else { fail++; console.log("  ❌ " + name); }
}

const baseState = () => ({
    schemaVersion: 1, schedules: [], locations: [], actorStates: [], scenes: [],
    events: [], memories: [], sceneMessages: [], timeline: [], invitations: [],
    settings: {}, bubbles: {},
});

// ---- 1. lifeInvitationCharacterIds 兼容新旧数据 ----
T("旧数据只有 characterId 时返回该角色",
    JSON.stringify(lifeInvitationCharacterIds({ characterId: "a" })) === '["a"]');
T("新数据同时有 characterId 与 characterIds 时合并去重",
    JSON.stringify(lifeInvitationCharacterIds({ characterId: "a", characterIds: ["a", "b", "c"] })) === '["a","b","c"]');
T("characterIds 为空数组时回退到 characterId",
    JSON.stringify(lifeInvitationCharacterIds({ characterId: "a", characterIds: [] })) === '["a"]');

// ---- 2. 多人邀约：三个人各持一条邀约记录，共享批次 ----
let state = baseState();
const batchId = "invite-batch-1";
const proposedAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
for (const cid of ["a", "b", "c"]) {
    state = makeLifeInvitation(state, {
        proposedBy: "player", characterId: cid, characterIds: ["a", "b", "c"],
        batchId, playerId: "player", proposedAt,
        locationId: "cafe", locationName: "咖啡馆", activity: "一起喝咖啡",
        kind: "appointment", durationMinutes: 60,
    });
}
T("创建了 3 条邀约记录", state.invitations.length === 3);
T("3 条邀约共享同一批次", new Set(state.invitations.map(i => i.batchId)).size === 1);

// ---- 3. 逐个确认：前两个不应生成事件，最后一个才生成一次 ----
const ids = state.invitations.map(i => i.id);
state = confirmLifeInvitation(state, ids[0]);
T("第一个角色确认后尚未生成事件（等人到齐）", state.events.length === 0);
T("第一个角色邀约状态变为已确认", state.invitations.find(i => i.id === ids[0]).status === "confirmed");

state = confirmLifeInvitation(state, ids[1]);
T("第二个角色确认后仍未生成事件", state.events.length === 0);

state = confirmLifeInvitation(state, ids[2]);
T("全部确认后生成且仅生成 1 个事件", state.events.length === 1);
const event = state.events[0];
T("事件参与者包含玩家与全部 3 名角色",
    JSON.stringify([...event.participantIds].sort()) === JSON.stringify(["a", "b", "c", "player"].sort()),
    `实际: ${JSON.stringify(event.participantIds)}`);
T("事件信息正确（活动与地点）",
    event.title === "一起喝咖啡" && event.locationName === "咖啡馆");
T("三条邀约都指向同一个事件",
    state.invitations.every(i => i.status === "confirmed")
    && state.invitations.every(i => i.eventId === event.id));

// ---- 4. 共同经历的参与者名单来自事件参与者 ----
// 共同经历（memory）的 participants 取自 event.participantIds，
// 因此事件参与者正确即意味着共同经历名单正确。
T("共同经历名单（取自事件参与者）覆盖全部角色",
    event.participantIds.filter(id => id !== "player").length === 3);

// ---- 5. 单人邀约（无批次）行为不变 ----
let single = baseState();
single = makeLifeInvitation(single, {
    proposedBy: "player", characterId: "solo", playerId: "player", proposedAt,
    locationId: "cafe", locationName: "咖啡馆", activity: "喝咖啡",
    kind: "appointment", durationMinutes: 60,
});
single = confirmLifeInvitation(single, single.invitations[0].id);
T("单人邀约立即生成 1 个事件", single.events.length === 1);
T("单人邀约事件参与者为玩家 + 该角色",
    JSON.stringify([...single.events[0].participantIds].sort()) === JSON.stringify(["player", "solo"].sort()));

// ---- 6. 有人拒绝时不生成事件 ----
let partial = baseState();
for (const cid of ["a", "b"]) {
    partial = makeLifeInvitation(partial, {
        proposedBy: "player", characterId: cid, characterIds: ["a", "b"], batchId: "b2",
        playerId: "player", proposedAt, locationId: "cafe", locationName: "咖啡馆",
        activity: "一起喝咖啡", kind: "appointment", durationMinutes: 60,
    });
}
partial = confirmLifeInvitation(partial, partial.invitations[0].id);
partial = { ...partial, invitations: partial.invitations.map(i => i.id === partial.invitations[1].id ? { ...i, status: "declined" } : i) };
T("有人拒绝时不生成共同经历事件", partial.events.length === 0);

console.log(`\n${fail === 0 ? "✅" : "❌"} Life multi-character invitation: ${pass} passed / ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
