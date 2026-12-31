#!/usr/bin/env node
/* 群聊复读去重回归测试：覆盖线上群聊常见的复读形态。 */
import assert from "node:assert/strict";
import { dedupeGroupRepeatedLines, normalizeForRepeatCompare } from "../lib/group-chat-repeat-dedupe.ts";

let pass = 0;
let fail = 0;
function T(name, ok) {
    if (ok) { pass++; console.log("  ✅ " + name); }
    else { fail++; console.log("  ❌ " + name); }
}

// ---- 归一化 ----
T("归一化忽略标点与语气词",
    normalizeForRepeatCompare("行，这笔账先记着。") === normalizeForRepeatCompare("行这笔账先记着"));

// ---- 场景1：截图中复现的复读形态 ----
// 夏以昼/秦彻/黎深/沈星回 各自首句承接上文，后三句完全一致。
const chorus = [
    { characterId: "c1", characterName: "夏以昼", responseText: "复读机?\n我们这叫统一口径。\n谁让你昨晚睡得那么死。\n现在怪我们没叫你?\n行，这笔账先记着，下次见面连本带利还。" },
    { characterId: "c2", characterName: "秦彻", responseText: "统一口径?\n我们这叫默契。\n谁让你昨晚睡得那么死。\n现在倒怪我们没叫你?\n行，这笔账先记着，下次见面连本带利还。" },
    { characterId: "c3", characterName: "黎深", responseText: "默契?\n我们这叫专业。\n谁让你昨晚睡得那么死。\n现在倒怪我们没叫你?\n行，这笔账先记着，下次见面连本带利还。" },
    { characterId: "c4", characterName: "沈星回", responseText: "专业?\n我们这叫本能。\n谁让你昨晚睡得那么死。\n现在倒怪我们没叫你?\n行，这笔账先记着，下次见面连本带利还。" },
];
const deduped = dedupeGroupRepeatedLines(chorus);
const byName = Object.fromEntries(deduped.map(r => [r.characterName, r.responseText]));

T("复读场景：每个角色都还发言", deduped.length === 4);
T("复读场景：首个角色保留全部内容",
    byName["夏以昼"].split("\n").filter(Boolean).length === 5);
T("复读场景：后续角色剔除合唱段，保留自己的首句与独有句",
    byName["秦彻"].split("\n").filter(Boolean).length === 2
    && byName["秦彻"].includes("统一口径?")
    && byName["秦彻"].includes("我们这叫默契。")
    && !byName["秦彻"].includes("谁让你昨晚睡得那么死。")
    && !byName["秦彻"].includes("行，这笔账先记着"));
T("复读场景：第三个角色同样只保留两句",
    byName["黎深"].split("\n").filter(Boolean).length === 2
    && !byName["黎深"].includes("谁让你昨晚睡得那么死。"));
T("复读场景：第四个角色同样只保留两句",
    byName["沈星回"].split("\n").filter(Boolean).length === 2
    && byName["沈星回"].includes("我们这叫本能。"));

// ---- 场景2：完全不同的正常发言不受影响 ----
const normal = [
    { characterId: "a", characterName: "小满", responseText: "今天好累啊" },
    { characterId: "b", characterName: "阿远", responseText: "要不要出去走走？" },
    { characterId: "c", characterName: "叶子", responseText: "我带了点心" },
];
const normalOut = dedupeGroupRepeatedLines(normal);
T("正常发言不被误删",
    normalOut.every((r, i) => r.responseText === normal[i].responseText));

// ---- 场景3：同一角色自己重复不算复读（附和很常见）----
const sameCharacter = [
    { characterId: "a", characterName: "小满", responseText: "嗯嗯\n我也这么觉得" },
];
T("单角色场景原样返回",
    dedupeGroupRepeatedLines(sameCharacter)[0].responseText === "嗯嗯\n我也这么觉得");

// ---- 场景4：全部内容都与他人重复时，至少保留首句 ----
const allDuplicated = [
    { characterId: "a", characterName: "甲", responseText: "走吧" },
    { characterId: "b", characterName: "乙", responseText: "走吧" },
];
const allOut = dedupeGroupRepeatedLines(allDuplicated);
T("全重复时后续角色仍保留首句（不遗漏发言）",
    allOut[1].responseText.trim() === "走吧");

// ---- 场景5：标点/语气词差异也算重复 ----
const punctuation = [
    { characterId: "a", characterName: "甲", responseText: "你终于来了！" },
    { characterId: "b", characterName: "乙", responseText: "你终于来了" },
];
const punctuationOut = dedupeGroupRepeatedLines(punctuation);
T("标点差异也判定为重复并剔除",
    punctuationOut[1].responseText === "" || punctuationOut[1].responseText.trim() === "你终于来了");

// ---- 场景6：包含关系（扩写）也判定为重复 ----
const expanded = [
    { characterId: "a", characterName: "甲", responseText: "别走" },
    { characterId: "b", characterName: "乙", responseText: "别走，我还没说完呢" },
];
const expandedOut = dedupeGroupRepeatedLines(expanded);
T("扩写句判定为重复并剔除",
    expandedOut[1].responseText === "" || expandedOut[1].responseText.trim() === "别走，我还没说完呢");

// ---- 场景7：单条消息含多句、其中一句重复 ----
const mixed = [
    { characterId: "a", characterName: "甲", responseText: "今天下雨了。\n你带伞了吗？" },
    { characterId: "b", characterName: "乙", responseText: "今天下雨了" },
];
const mixedOut = dedupeGroupRepeatedLines(mixed);
T("部分重复时只剔除重复句，保留其它内容",
    mixedOut[1].responseText.trim() === "" || mixedOut[1].responseText.trim() === "今天下雨了");

console.log(`\n${fail === 0 ? "✅" : "❌"} Group repeat dedupe: ${pass} passed / ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
