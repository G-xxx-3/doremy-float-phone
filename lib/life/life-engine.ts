import type {
  LifeActorState,
  LifeEvent,
  LifeEventStatus,
  LifeInvitation,
  LifeScheduleSlot,
  LifeSceneParticipant,
  LifeSceneState,
  VirtualLifeState,
} from "./life-types";

export function findCurrentScheduleSlot(
  slots: LifeScheduleSlot[],
  ownerType: LifeScheduleSlot["ownerType"],
  ownerId: string,
  at: Date,
): LifeScheduleSlot | undefined {
  const time = at.getTime();
  return slots
    .filter(slot => slot.ownerType === ownerType && slot.ownerId === ownerId)
    .filter(slot => new Date(slot.startAt).getTime() <= time && new Date(slot.endAt).getTime() > time)
    .sort((a, b) => b.startAt.localeCompare(a.startAt))[0];
}

/** Plan slots can suggest whereabouts; they must never overwrite actual location. */
export function getPlannedLocationHint(
  slots: LifeScheduleSlot[],
  ownerType: LifeScheduleSlot["ownerType"],
  ownerId: string,
  at: Date,
): { locationId?: string | null; locationName?: string | null } | null {
  const slot = findCurrentScheduleSlot(slots, ownerType, ownerId, at);
  if (!slot) return null;
  return { locationId: slot.plannedLocationId, locationName: slot.plannedLocationName };
}

export type EncounterPerception = {
  distance: "near" | "medium" | "far";
  lineOfSight: boolean;
  audible: boolean;
  attention: "focused" | "normal" | "distracted";
  activity: "busy" | "casual" | "waiting";
  noticing: number;
  environmentNoise: number;
};

/** Awareness is evaluated independently; sharing a location alone does not imply noticing. */
export function evaluateEncounterAwareness(input: EncounterPerception, seed = 0): "unaware" | "suspects" | "aware" {
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  const distanceScore = input.distance === "near" ? 0.38 : input.distance === "medium" ? 0.17 : 0.02;
  const sightScore = input.lineOfSight ? 0.28 : 0;
  const soundScore = input.audible ? 0.14 * (1 - clamp(input.environmentNoise)) : 0;
  const attentionScore = input.attention === "focused" ? 0.02 : input.attention === "normal" ? 0.1 : 0.18;
  const activityScore = input.activity === "waiting" ? 0.16 : input.activity === "casual" ? 0.08 : 0;
  const score = clamp(distanceScore + sightScore + soundScore + attentionScore + activityScore + clamp(input.noticing) * 0.2);
  // Small stable variation prevents every encounter with identical inputs feeling scripted.
  const adjusted = clamp(score + ((Math.abs(seed) % 11) - 5) * 0.012);
  if (adjusted >= 0.55) return "aware";
  if (adjusted >= 0.3) return "suspects";
  return "unaware";
}

/**
 * Pick the foreground room deterministically. Legacy event-linked rooms are
 * lower priority than ordinary location rooms when old data contains duplicates.
 */
export function findCurrentLifeScene(scenes: LifeSceneState[]): LifeSceneState | undefined {
  return scenes.filter(scene => scene.status === "active" || scene.status === "paused").slice().sort((left, right) =>
    Number(Boolean(left.eventId)) - Number(Boolean(right.eventId))
    || Number(left.status === "paused") - Number(right.status === "paused")
    || right.updatedAt.localeCompare(left.updatedAt)
  )[0];
}

/**
 * Resolve the canonical chat room for a location. Legacy event-linked rooms are
 * compatibility data, not separate destinations; prefer a normal location room,
 * then a reusable room over a completed legacy record.
 */
export function findLifeSceneForLocation(
  scenes: LifeSceneState[],
  locationId: string,
  locationName?: string,
): LifeSceneState | undefined {
  return scenes
    .filter(scene => scene.locationId === locationId || (!scene.locationId && !!locationName && scene.locationName === locationName))
    .slice()
    .sort((left, right) =>
      Number(Boolean(left.eventId)) - Number(Boolean(right.eventId))
      || Number(left.status === "completed") - Number(right.status === "completed")
      || right.updatedAt.localeCompare(left.updatedAt)
    )[0];
}

/**
 * Merge the people already belonging to a destination room with newly arrived
 * participants. Existing membership is kept; incoming activity/awareness refreshes
 * matching members without creating duplicate participant records.
 */
export function mergeLifeSceneParticipants(
  existing: LifeSceneParticipant[],
  incoming: LifeSceneParticipant[],
): LifeSceneParticipant[] {
  const merged = new Map<string, LifeSceneParticipant>();
  for (const participant of [...existing, ...incoming]) {
    const key = participant.ownerType + ":" + participant.ownerId;
    const previous = merged.get(key);
    merged.set(key, previous ? {
      ...previous,
      ...participant,
      activity: participant.activity || previous.activity,
      awarenessByActorId: { ...previous.awarenessByActorId, ...participant.awarenessByActorId },
    } : { ...participant, awarenessByActorId: { ...participant.awarenessByActorId } });
  }
  return [...merged.values()];
}

/** Detect shared activities that should invite a wider group response. */
export function isCollectiveLifeSceneInteraction(text: string): boolean {
  const value = String(text || "").replace(/\s+/g, "");
  const sharedActivities = /聚餐|吃饭|晚饭|午饭|早餐|做饭|火锅|烧烤|聚会|团建|生日|庆祝|合照|逛街|购物|旅行|出游|散步|看电影|桌游|唱歌|露营|野餐|接机|送行|集体活动|多人活动/;
  if (sharedActivities.test(value)) return true;
  const groupCue = /大家|所有人|全员|全体|你们|我们|一起|一块|一同|同行|集合|碰面|见面|多人/;
  const activityCue = /吃|喝|做|准备|出去|出门|散步|逛|玩|看|拍照|唱|旅行|庆祝|参加|集合|见面|聊天|坐下|出发/;
  return groupCue.test(value) && activityCue.test(value);
}

export type LifeSceneResponderSignal = {
  characterId: string;
  activity?: string;
  awareness?: "unaware" | "suspects" | "aware";
  personality?: string;
  mentioned?: boolean;
  recentSpeakCount?: number;
  sharedMemoryCount?: number;
};

function responderSignalScore(signal: LifeSceneResponderSignal | undefined, seed: number): number {
  if (!signal) return 0;
  let score = 0;
  if (signal.mentioned) score += 100;
  if (signal.awareness === "aware") score += 28;
  else if (signal.awareness === "suspects") score += 12;
  else if (signal.awareness === "unaware") score -= 6;
  const activity = signal.activity || "";
  if (/聊天|闲聊|等待|休息|吃饭|喝咖啡|做饭|散步|看着|准备|陪伴|观察|玩/.test(activity)) score += 6;
  if (/睡眠|睡觉|入睡|开会|专注工作|专注学习|离开/.test(activity)) score -= 18;
  const personality = signal.personality || "";
  if (/外向|开朗|健谈|活泼|热情|主动|好奇/.test(personality)) score += 5;
  if (/内向|慢热|寡言|安静|不爱说话/.test(personality)) score -= 2;
  score += Math.min(12, Math.max(0, signal.sharedMemoryCount || 0) * 2);
  score -= Math.min(18, Math.max(0, signal.recentSpeakCount || 0) * 5);
  const nameSeed = [...signal.characterId].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0);
  score += ((seed ^ nameSeed) % 7) - 3;
  return score;
}

/**
 * Flexible scene participation. Ordinary moments use at most two responders;
 * collective activities can involve up to six. Candidates are ranked by who
 * was addressed, awareness, current activity, personality, shared experiences
 * and recent speaking frequency rather than by a fixed rotating order.
 */
export function buildLifeSceneResponderQueue(input: {
    presentCharacterIds: string[];
    randomEnabled: boolean;
    randomSeed: number;
    /** 单独指定的发言角色（兼容旧调用方）。 */
    selectedCharacterId?: string;
    /**
     * 本次用户明确选中的多个角色（多选场景）。
     * 选中的角色都应有机会发言，且优先于随机补充。
     */
    selectedCharacterIds?: string[];
    awarenessCharacterId?: string;
    mentionedCharacterIds?: string[];
    candidateSignals?: LifeSceneResponderSignal[];
    interactionKind?: "ordinary" | "collective";
    interactionText?: string;
    maxCollectiveResponders?: number;
    /** 普通互动中，被明确选中的角色最多允许几个人发言。 */
    maxSelectedResponders?: number;
}): string[] {
    const present = [...new Set(input.presentCharacterIds.filter(Boolean))];
    if (!present.length) return [];

    const seed = Math.abs(Math.floor(input.randomSeed));
    const collective = input.interactionKind === "collective";
    const wholeGroupRequested = /大家(都|一起)|所有人(都|一起)|全员(都|一起)|全体(都|一起)|所有角色|一个都别少|谁都别落下|都参加|都来|每个人|全都一起/.test(input.interactionText || "");
    const maxCollective = Math.max(1, Math.min(6, Math.floor(input.maxCollectiveResponders ?? 6)));
    // 用户明确选中的角色：多人见面时每个被选的人都应有机会发言，
    // 不能因为「普通互动只让两个人说话」而被无声地砍掉。
    const explicitlySelected = [...new Set([
        ...(input.selectedCharacterIds || []),
        ...(input.selectedCharacterId ? [input.selectedCharacterId] : []),
    ].filter(Boolean))].filter(id => present.includes(id));
    const maxSelected = Math.max(1, Math.min(6, Math.floor(input.maxSelectedResponders ?? 6)));
    // 选中人数决定了本轮最少要有多少角色发言；集体活动再按人数比例放大。
    const selectedFloor = Math.min(present.length, Math.min(explicitlySelected.length, maxSelected));
    const targetCount = collective
        ? Math.min(present.length, maxCollective, wholeGroupRequested ? 6 : Math.max(3, Math.min(5, Math.ceil(present.length * 0.75))))
        : Math.min(present.length, Math.max(2, selectedFloor));

    const signals = new Map((input.candidateSignals || []).map(signal => [signal.characterId, signal]));
    const queue: string[] = [];
    const add = (characterId?: string) => {
        if (characterId && present.includes(characterId) && !queue.includes(characterId) && queue.length < targetCount) queue.push(characterId);
    };
    // 明确选中的角色优先入场。
    for (const characterId of explicitlySelected) add(characterId);
    for (const characterId of input.mentionedCharacterIds || []) add(characterId);
    add(input.awarenessCharacterId);

    if (!input.randomEnabled) return queue;

    const remaining = present
        .filter(characterId => !queue.includes(characterId))
        .map(characterId => ({
            characterId,
            score: responderSignalScore(signals.get(characterId), seed),
            tie: [...characterId].reduce((sum, char) => sum + char.charCodeAt(0), 0),
        }))
        .sort((left, right) => right.score - left.score || ((left.tie + seed) % 97) - ((right.tie + seed) % 97));
    for (const candidate of remaining) {
        if (queue.length >= targetCount) break;
        add(candidate.characterId);
    }
    return queue;
}

export function findActorState(
  state: VirtualLifeState,
  ownerType: LifeActorState["ownerType"],
  ownerId: string,
): LifeActorState | undefined {
  return state.actorStates.find(actor => actor.ownerType === ownerType && actor.ownerId === ownerId);
}

export function upsertActorState(state: VirtualLifeState, nextActor: LifeActorState): VirtualLifeState {
  const actorStates = state.actorStates.filter(actor =>
    !(actor.ownerType === nextActor.ownerType && actor.ownerId === nextActor.ownerId),
  );
  actorStates.push({ ...nextActor, updatedAt: new Date().toISOString() });
  return { ...state, actorStates };
}

export function upsertLifeEvent(state: VirtualLifeState, nextEvent: LifeEvent): VirtualLifeState {
  const events = state.events.filter(event => event.id !== nextEvent.id);
  events.push(nextEvent);
  events.sort((a, b) => (a.startsAt || a.createdAt).localeCompare(b.startsAt || b.createdAt));
  return { ...state, events };
}

export function transitionLifeEvent(
  state: VirtualLifeState,
  eventId: string,
  nextStatus: LifeEventStatus,
): VirtualLifeState {
  const current = state.events.find(event => event.id === eventId);
  if (!current) return state;
  const allowed: Record<LifeEventStatus, LifeEventStatus[]> = {
    planned: ["confirmed", "active", "cancelled"],
    confirmed: ["active", "cancelled"],
    active: ["completed", "cancelled"],
    completed: [],
    cancelled: [],
  };
  if (!allowed[current.status].includes(nextStatus)) return state;
  const now = new Date().toISOString();
  const updated: LifeEvent = {
    ...current,
    status: nextStatus,
    updatedAt: now,
    ...(nextStatus === "completed" ? { completedAt: now } : {}),
    ...(nextStatus === "cancelled" ? { cancelledAt: now } : {}),
  };
  return { ...state, events: state.events.map(event => event.id === eventId ? updated : event) };
}

export function transitionInvitation(
  state: VirtualLifeState,
  invitationId: string,
  action: "confirm" | "decline" | "cancel",
): VirtualLifeState {
  const current = state.invitations.find(invite => invite.id === invitationId);
  if (!current || current.status !== "proposed") return state;
  const now = new Date().toISOString();
  const status: LifeInvitation["status"] = action === "confirm" ? "confirmed" : action === "decline" ? "declined" : "cancelled";
  const next = { ...current, status, updatedAt: now, ...(action === "confirm" ? { confirmedAt: now } : {}) };
  return { ...state, invitations: state.invitations.map(invite => invite.id === invitationId ? next : invite) };
}

export function upsertLifeScene(state: VirtualLifeState, scene: LifeSceneState): VirtualLifeState {
  const scenes = state.scenes.filter(item => item.id !== scene.id);
  scenes.push(scene);
  return { ...state, scenes };
}
