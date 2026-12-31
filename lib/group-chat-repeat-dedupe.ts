/**
 * 群聊复读去重
 *
 * 背景：线上群聊用一次 LLM 调用产出所有角色的发言。模型偶尔会把某段
 * “合唱式”台词（例：“谁让你昨晚睡得那么死。”）原样写给每个角色，于是
 * 界面出现多个角色一字不差地重复同一句话，用户形容为“复读机”。
 *
 * 处理原则（只动内容重复，不动语义）：
 *   1. 以句子为单位比对。同一角色自己的连续短消息允许内容相近（真实群聊
 *      里“我也是”“对”这类附和很常见），不做处理。
 *   2. 只有当后一个角色的某句与**更早的其他角色**说过的话高度重复时，
 *      才把该句从后一个角色名下移除，从而保证每个角色有自己独立的表达。
 *   3. 保留每个角色至少一句内容；若某角色全部被移除，则退回保留其首句，
 *      避免出现“该角色完全没发言”的遗漏。
 *   4. 归一化比较时忽略标点、空白与常见的语气词差异，
 *      “真的？。” 与 “真的?” 视为同一句。
 */

/** 归一化：去掉空白、标点、常见语气词，仅保留实义字符。 */
export function normalizeForRepeatCompare(text: string): string {
    return String(text || "")
        .replace(/[\s　]+/g, "")
        // 常见语气/口头禅，比较时忽略，避免把「行，这笔账先记着」和
        // 「行，这笔账先记着吧」判成不同句。
        .replace(/(呀|啊|呢|吧|啦|哦|噢|嘛|喔|咯|嗯|哈|呵|嘿|喂|哎)/g, "")
        .replace(/[，。！？、；：""''「」『』（）()《》〈〉【】\[\]{}~·…—\-–_,.!?;:'"\/\\|]/g, "");
}

/** 把一段文本切成用于逐句比对的片段（按换行与句末标点切）。 */
function splitIntoComparableUnits(text: string): string[] {
    return String(text || "")
        .split(/\n+/)
        .flatMap(line =>
            line
                .split(/(?<=[。！？!?；;…])\s*/)
                .map(part => part.trim())
                .filter(Boolean),
        );
}

/**
 * 最长公共子序列长度（用于相似度判定）。
 * 复读常见形态是「同一句话中间多了/少了一个语气字」，
 * 例如「现在怪我们没叫你?」与「现在倒怪我们没叫你?」——
 * 这种插入/删除一个字的差异用简单的相等或包含都判不出来。
 */
function lcsLength(a: string, b: string): number {
    if (!a.length || !b.length) return 0;
    let prev = new Array(b.length + 1).fill(0);
    let curr = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i += 1) {
        for (let j = 1; j <= b.length; j += 1) {
            curr[j] = a[i - 1] === b[j - 1]
                ? prev[j - 1] + 1
                : Math.max(prev[j], curr[j - 1]);
        }
        const swap = prev; prev = curr; curr = swap; curr.fill(0);
    }
    return prev[b.length];
}

/** 相似度阈值：0.85 表示两句实义内容高度重合。 */
const REPEAT_SIMILARITY_THRESHOLD = 0.85;
/** 参与相似度判定的最小长度：太短的句子（嗯、对、好吧）容易误判。 */
const REPEAT_SIMILARITY_MIN_LENGTH = 6;

/**
 * 语义等价判定：以归一化后的字符序列比对。
 *
 * 判定顺序：
 *   1. 完全一致 → 复读。
 *   2. 高相似度（≥0.85）且两��都不短于 6 字 → 复读。
 *      覆盖「同一句多了/少了一个字」的常见复读形态。
 *   3. 短句被长句完整包含且短句 ≥8 字 → 复读（模型扩写同一句）。
 */
function isRepeatOf(candidate: string, previous: string): boolean {
    const a = normalizeForRepeatCompare(candidate);
    const b = normalizeForRepeatCompare(previous);
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length < REPEAT_SIMILARITY_MIN_LENGTH || b.length < REPEAT_SIMILARITY_MIN_LENGTH) {
        // 太短的句子不走相似度判定，避免「嗯」「对」这类附和被误删。
        return false;
    }
    const similarity = (2 * lcsLength(a, b)) / (a.length + b.length);
    if (similarity >= REPEAT_SIMILARITY_THRESHOLD) return true;
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    if (short.length >= 8 && long.includes(short)) return true;
    return false;
}

export type GroupRepeatDedupeInput = {
    characterId: string;
    characterName: string;
    responseText: string;
};

/**
 * 剔除群聊中不同角色之间的重复发言。
 *
 * @param results 解析出的各角色回复（顺序即发言顺序）
 * @returns 去重后的回复；角色顺序与数量保持不变（内容被清空时用空串占位，
 *          由调用方决定是否跳过该角色）
 */
export function dedupeGroupRepeatedLines(results: GroupRepeatDedupeInput[]): GroupRepeatDedupeInput[] {
    if (results.length < 2) return results;

    // 已说过的句子 → 说话人（按发言顺序累积，后面的角色会与前面的比对）
    const spokenBy: { speakerId: string; text: string }[] = [];

    const result = results.map(item => {
        const units = splitIntoComparableUnits(item.responseText);
        if (!units.length) return item;

        const kept: string[] = [];
        let removed = 0;

        for (const unit of units) {
            const duplicated = spokenBy.some(
                prev => prev.speakerId !== item.characterId && isRepeatOf(unit, prev.text),
            );
            if (duplicated) {
                removed += 1;
                continue;
            }
            kept.push(unit);
            spokenBy.push({ speakerId: item.characterId, text: unit });
        }

        // 该角色的全部内容都与其他角色重复：保留首句，至少让他开口一次。
        if (kept.length === 0 && units.length > 0) {
            kept.push(units[0]);
            spokenBy.push({ speakerId: item.characterId, text: units[0] });
            removed = units.length - 1;
        }

        if (removed === 0) return item;

        const text = kept.join("\n").trim();
        return { ...item, responseText: text };
    });

    return result;
}
