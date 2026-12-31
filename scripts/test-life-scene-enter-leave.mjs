#!/usr/bin/env node
/* 生活系统角色进出场景回归测试：自然离开 + 中途抵达加入。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const runtimeSrc = readFileSync(new URL("../lib/life/life-runtime.ts", import.meta.url), "utf8");
const typesSrc = readFileSync(new URL("../lib/life/life-types.ts", import.meta.url), "utf8");
const engineSrc = readFileSync(new URL("../lib/life/life-engine.ts", import.meta.url), "utf8");

const compile = (s) => ts.transpileModule(s, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const typesBox = { exports: {} };
new Function("module", "exports", compile(typesSrc))(typesBox, typesBox.exports);

const engineBox = { exports: {} };
new Function("module", "exports", "require", compile(engineSrc))(engineBox, engineBox.exports,
    (id) => { if (id.includes("life-types")) return typesBox.exports; return new Proxy({}, { get: () => () => undefined }); });

const runtimeBox = { exports: {} };
const stub = new Proxy({}, { get: () => () => undefined });
new Function("module", "exports", "require", compile(runtimeSrc))(runtimeBox, runtimeBox.exports,
    (id) => {
        if (id.includes("life-types")) return typesBox.exports;
        if (id.includes("life-engine")) return engineBox.exports;
        if (id.includes("life-storage") || id.includes("life-timeline-subject") || id.includes("user-macro")
            || id.includes("settings-storage") || id.includes("life-scene-visibility") || id.includes("life-output")
            || id.includes("kv-db") || id.includes("wallet-storage") || id.includes("life-proactive-scheduler")
            || id.includes("life-autonomy")) return stub;
        throw new Error("unexpected require " + id);
    });

const { settleActorTimelineToNow, syncScheduleLocationsToLibrary, getCurrentActorSchedule, findActorState } = runtimeBox.exports;

let pass = 0;
let fail = 0;
function T(name, ok) {
    if (ok) { pass++; console.log("  ✅ " + name); }
    else { fail++; console.log("  ❌ " + name); }
}

const NOW = new Date("2026-03-02T12:00:00.000Z");

function baseState(overrides = {}) {
    return {
        schemaVersion: 1, schedules: [], locations: [], actorStates: [], scenes: [],
        events: [], memories: [], sceneMessages: [], timeline: [], invitations: [],
        settings: { saveConfirmedEventsToMemory: true },
        ...overrides,
    };
}

// 一个 active 场景：咖啡店，角色 c1 在场
function sceneAt(locationId, locationName, participants) {
    return {
        id: "scene-" + locationId, locationId, locationName,
        startedAt: "2026-03-02T08:00:00.000Z", updatedAt: "2026-03-02T08:00:00.000Z",
        status: "active", participants, lastSettledEventIds: [],
    };
}

// ---- 场景1：角色日程到期去了别处 → 自然离开场景 ----
{
    const state = baseState({
        locations: [
            { id: "cafe", name: "咖啡馆" },
            { id: "office", name: "公司" },
        ],
        scenes: [sceneAt("cafe", "咖啡馆", [
            { ownerType: "player", ownerId: "player", activity: "坐着", awarenessByActorId: { c1: "aware" } },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", awarenessByActorId: { player: "aware" } },
        ])],
        actorStates: [
            { ownerType: "player", ownerId: "player", activity: "坐着", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "manual" },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "schedule", scheduleSlotId: "slot-1" },
        ],
        // 角色 c1 的日程在 11:00 结束，现在 12:00，下一个日程在公司
        schedules: [
            { id: "slot-1", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T10:00:00.000Z", endAt: "2026-03-02T11:00:00.000Z", title: "喝咖啡", kind: "special", source: "weekly-generation", plannedLocationId: "cafe", plannedLocationName: "咖啡馆" },
            { id: "slot-2", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T11:00:00.000Z", endAt: "2026-03-02T13:00:00.000Z", title: "工作", kind: "work", source: "weekly-generation", plannedLocationId: "office", plannedLocationName: "公司" },
        ],
    });
    const next = settleActorTimelineToNow(state, "character", "c1", NOW);
    const scene = next.scenes.find(s => s.id === "scene-cafe");
    const c1 = scene.participants.find(p => p.ownerType === "character" && p.ownerId === "c1");
    T("角色日程到期去了别处后，场景中标记为「离开」", c1 && c1.activity === "离开");
    T("角色 actorState 位置更新到公司", findActorState(next, "character", "c1").actualLocationId === "office");
}

// ---- 场景2：角色来到场景所在地点 → 中途抵达加入 ----
{
    const state = baseState({
        locations: [
            { id: "cafe", name: "咖啡馆" },
            { id: "office", name: "公司" },
        ],
        scenes: [sceneAt("cafe", "咖啡馆", [
            { ownerType: "player", ownerId: "player", activity: "坐着", awarenessByActorId: {} },
        ])],
        actorStates: [
            { ownerType: "player", ownerId: "player", activity: "坐着", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "manual" },
            { ownerType: "character", ownerId: "c1", activity: "前往咖啡馆", actualLocationId: "office", actualLocationName: "公司", locationSource: "schedule", scheduleSlotId: "slot-1" },
        ],
        schedules: [
            { id: "slot-1", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T10:00:00.000Z", endAt: "2026-03-02T11:00:00.000Z", title: "通勤", kind: "special", source: "weekly-generation", plannedLocationId: "office", plannedLocationName: "公司" },
            { id: "slot-2", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T11:00:00.000Z", endAt: "2026-03-02T13:00:00.000Z", title: "喝咖啡", kind: "special", source: "weekly-generation", plannedLocationId: "cafe", plannedLocationName: "咖啡馆" },
        ],
    });
    const next = settleActorTimelineToNow(state, "character", "c1", NOW);
    const scene = next.scenes.find(s => s.id === "scene-cafe");
    const c1 = scene.participants.find(p => p.ownerType === "character" && p.ownerId === "c1");
    T("角色来到场景地点后，自然加入场景", Boolean(c1));
    T("新加入角色对玩家的 awareness 为 aware", c1 && c1.awarenessByActorId["player"] === "aware");
}

// ---- 场景3：角色仍在原地点，场景不产生无谓变化 ----
{
    const state = baseState({
        locations: [{ id: "cafe", name: "咖啡馆" }],
        scenes: [sceneAt("cafe", "咖啡馆", [
            { ownerType: "player", ownerId: "player", activity: "坐着", awarenessByActorId: {} },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", awarenessByActorId: { player: "aware" } },
        ])],
        actorStates: [
            { ownerType: "player", ownerId: "player", activity: "坐着", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "manual" },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "schedule", scheduleSlotId: "slot-1" },
        ],
        schedules: [
            { id: "slot-1", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T10:00:00.000Z", endAt: "2026-03-02T14:00:00.000Z", title: "喝咖啡", kind: "special", source: "weekly-generation", plannedLocationId: "cafe", plannedLocationName: "咖啡馆" },
        ],
    });
    const next = settleActorTimelineToNow(state, "character", "c1", NOW);
    const scene = next.scenes.find(s => s.id === "scene-cafe");
    const c1 = scene.participants.find(p => p.ownerType === "character" && p.ownerId === "c1");
    T("角色仍在原地点时场景不变", c1 && c1.activity === "喝咖啡" && scene.participants.length === 2);
}

// ---- 场景4：player 结算不影响角色进出 ----
{
    const state = baseState({
        locations: [{ id: "cafe", name: "咖啡馆" }],
        scenes: [sceneAt("cafe", "咖啡馆", [
            { ownerType: "player", ownerId: "player", activity: "坐着", awarenessByActorId: {} },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", awarenessByActorId: { player: "aware" } },
        ])],
        actorStates: [
            { ownerType: "player", ownerId: "player", activity: "坐着", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "manual" },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "schedule", scheduleSlotId: "slot-1" },
        ],
        schedules: [
            { id: "slot-1", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T10:00:00.000Z", endAt: "2026-03-02T14:00:00.000Z", title: "喝咖啡", kind: "special", source: "weekly-generation", plannedLocationId: "cafe", plannedLocationName: "咖啡馆" },
        ],
    });
    const next = settleActorTimelineToNow(state, "player", "player", NOW);
    const scene = next.scenes.find(s => s.id === "scene-cafe");
    T("结算玩家时不误动角色进出（场景参与者不变）",
        scene.participants.length === 2
        && scene.participants.some(p => p.ownerType === "character" && p.ownerId === "c1" && p.activity === "喝咖啡"));
}

// ---- 场景5：角色离开后，其他角色仍在场正常 ----
{
    const state = baseState({
        locations: [{ id: "cafe", name: "咖啡馆" }, { id: "office", name: "公司" }],
        scenes: [sceneAt("cafe", "咖啡馆", [
            { ownerType: "player", ownerId: "player", activity: "坐着", awarenessByActorId: {} },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", awarenessByActorId: { player: "aware" } },
            { ownerType: "character", ownerId: "c2", activity: "看书", awarenessByActorId: { player: "aware" } },
        ])],
        actorStates: [
            { ownerType: "player", ownerId: "player", activity: "坐着", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "manual" },
            { ownerType: "character", ownerId: "c1", activity: "喝咖啡", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "schedule", scheduleSlotId: "s1" },
            { ownerType: "character", ownerId: "c2", activity: "看书", actualLocationId: "cafe", actualLocationName: "咖啡馆", locationSource: "schedule", scheduleSlotId: "s2" },
        ],
        schedules: [
            { id: "s1", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T10:00:00.000Z", endAt: "2026-03-02T11:00:00.000Z", title: "喝咖啡", kind: "special", source: "weekly-generation", plannedLocationId: "cafe", plannedLocationName: "咖啡馆" },
            { id: "s1b", ownerType: "character", ownerId: "c1", startAt: "2026-03-02T11:00:00.000Z", endAt: "2026-03-02T13:00:00.000Z", title: "工作", kind: "work", source: "weekly-generation", plannedLocationId: "office", plannedLocationName: "公司" },
            { id: "s2", ownerType: "character", ownerId: "c2", startAt: "2026-03-02T10:00:00.000Z", endAt: "2026-03-02T14:00:00.000Z", title: "看书", kind: "special", source: "weekly-generation", plannedLocationId: "cafe", plannedLocationName: "咖啡馆" },
        ],
    });
    const next = settleActorTimelineToNow(state, "character", "c1", NOW);
    const scene = next.scenes.find(s => s.id === "scene-cafe");
    const c1 = scene.participants.find(p => p.ownerType === "character" && p.ownerId === "c1");
    const c2 = scene.participants.find(p => p.ownerType === "character" && p.ownerId === "c2");
    T("角色 c1 离开后，c2 仍在场不受影响", c1 && c1.activity === "离开" && c2 && c2.activity === "看书");
}

console.log(`\n${fail === 0 ? "✅" : "❌"} Life scene enter/leave: ${pass} passed / ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
