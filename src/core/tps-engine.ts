// T3HUD — Core TPS (Tokens Per Second) calculation & state engine.
import {
  decodeCompactIds,
  isPlainObject as isObj,
  parseJsonMessages,
  safeCall,
  type PlainObject,
} from "./rpc.ts";
import type * as T from "./types.ts";

export { decodeCompactIds };

const split = (s: string) => s.split(" ");
const setOf = (s: string) => new Set(split(s));
const objOf = (s: string, v: unknown) => Object.fromEntries(split(s).map((k) => [k, v]));
const fill = <V, K extends string>(v: V, ...keys: K[]) =>
  Object.fromEntries(keys.map((k) => [k, v])) as Record<K, V>;
const pick = (o: object, ks: string) =>
  Object.fromEntries(split(ks).map((k) => [k, (o as PlainObject)[k]]));
const getOrSet = <K, V>(m: Map<K, V>, k: K, init: () => V): V => {
  let v = m.get(k);
  if (v === undefined) m.set(k, (v = init()));
  return v;
};

const NON_TOOL_TYPES = setOf(
  "user_message assistant_message reasoning proposed_plan todo_list notification context_handoff system_notice checkpoint compaction handoff fork thread_created run_interrupt_request run_interrupt_result error approval_request user_input_request",
);
const MODEL_OUT_TYPES = setOf("assistant_message reasoning proposed_plan");
const ACTIVE_STATUSES = setOf("pending running in_progress started waiting");
const TERMINAL_STATUSES = setOf("completed interrupted failed cancelled");
const SUB_TAGS = setOf(
  "orchestration.subscribeThread orchestration.getThreadProjection peerLinks.subscribeThread",
);
const NON_NEG_USAGE_KEYS = split(
  "usedTokens totalProcessedTokens inputTokens cachedInputTokens outputTokens reasoningOutputTokens lastUsedTokens lastInputTokens lastCachedInputTokens lastOutputTokens lastReasoningOutputTokens toolUses durationMs",
);
const POS_USAGE_KEYS = ["maxTokens", "autoCompactThreshold"];
const HISTORY_EQ_KEYS = split(
  "outputTokens genMs decodeMs toolWaitMs ttftMs decodeTps isEstimated inputTokens cachedInputTokens cacheCreationTokens reasoningTokens otherTokens toolUses decodeTokens isSpeedEstimated",
) as (keyof T.HistoryTurnEntry)[];
const TOOL_TEXT_FIELDS: Record<string, string[]> = {
  command_execution: ["input"],
  file_change: ["newStr", "diffStr", "fileName"],
  file_search: ["pattern"],
  subagent: ["prompt"],
};
const CJK_RE = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/g;
// v2: speeds measured with per-step waits and hidden reasoning excluded; v1 entries are not comparable.
const STORAGE_KEY = "t3code-tps:model-history:v2";
const SESSION_ID_STORAGE_KEY = "t3code-tps:session-ids:v1";
const MAX_HISTORY_TURNS = 200;
const MAX_CACHED_SESSION_IDS = 500;
const ROLLING_WINDOW_MS = 1000;
const SERIES_SAMPLE_MS = 250;
const SERIES_WINDOW_MS = 60_000;
const SERIES_MAX_POINTS = Math.floor(SERIES_WINDOW_MS / SERIES_SAMPLE_MS) + 2;
const OUTPUT_TIME_RETENTION = 8192;
const PARALLEL_TOOL_MS = 250;
const MIN_REASONING_SPAN_MS = 250;
const SPEED_ESTIMATE_SHARE = 0.1;

type IntervalTuple = [number, number];
type UsageBag = { nums: Record<string, number>; cost: T.SessionMetrics["cost"] };
type PThread = {
  id: string;
  ctx: UsageBag | null;
  ord: number | null;
  upd: number | null;
  sessionId: string | null;
  driver: string | null;
};
type Compaction = { after: number; at: number };

const fin = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const pos = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
const trimStr = (v: unknown) => (typeof v === "string" && v.trim().length > 0 ? v.trim() : null);
function extractNativeSessionRef(
  raw: unknown,
): { sessionId: string; driver: string | null } | null {
  const direct = trimStr(raw);
  if (direct) return { sessionId: direct, driver: null };
  if (!isObj(raw)) return null;
  const sessionId = trimStr(raw.nativeId);
  if (!sessionId) return null;
  return { sessionId, driver: trimStr(raw.driver) };
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number, d: number) => Number(v.toFixed(d));
const isRun = (s: string) => s === "running" || s === "pending";
const ts = (v: unknown) =>
  typeof v === "number" ? fin(v) : typeof v === "string" && v ? fin(Date.parse(v)) : null;
type Phase = "gen" | "tool";
function mkPt(elapsedSec: number, tps: number, cumulativeTokens = 0, phase: Phase = "gen") {
  return { elapsedSec, tps, cumulativeTokens, phase };
}
const historyEntryTps = (e: T.HistoryTurnEntry | undefined) =>
  e ? (pos(e.decodeTps) ?? pos(e.genTps) ?? 0) : 0;

const byCompletedAt = (a: T.HistoryTurnEntry, b: T.HistoryTurnEntry) =>
  (fin(a.completedAtMs) ?? 0) - (fin(b.completedAtMs) ?? 0);

const EMPTY_SESSION = Object.assign(
  objOf(
    "turns inputTokens cachedInputTokens cacheCreationTokens outputTokens reasoningTokens otherTokens totalTokens",
    0,
  ),
  objOf(
    "cacheHitRate contextUsedTokens contextMaxTokens contextAutoCompactTokens contextUsedPercent toolUses durationMs cost updatedAtMs",
    null,
  ),
  { usageSource: "none", isPartial: false },
) as T.SessionMetrics;
const emptySessionMetrics = (turns = 0): T.SessionMetrics => ({ ...EMPTY_SESSION, turns });
const EMPTY_LB = Object.assign(
  objOf(
    "turns totalTokens totalDecodeTokens totalGenMs totalTtftMs ttftCount peakTps lastSeenAtMs avgTps",
    0,
  ),
  { avgTtftMs: null },
) as Omit<T.ModelLeaderboardEntry, "model">;
const EMPTY_HIST_TURN = Object.assign(
  objOf("ordinal activeToolCount rollingTps otherTokens toolUses", 0),
  objOf(
    "inputTokens cachedInputTokens cacheCreationTokens cacheHitRate reasoningTokens sparkBars",
    null,
  ),
  objOf("isRunning waitingOnTool ttftPending isSpeedEstimated hasSubagents isPartialUsage", false),
  { status: "completed", models: [] as string[] },
);

const TURN_BASE = {
  ...fill(0, "ordinal", "est", "sampled", "accExact", "lastStep", "sHead", "peakTps"),
  ...fill(null as number | null, "startedAt", "completedAt", "lastSample", "firstTok"),
  ...fill(null as string | null, "providerThreadId", "lastUsageAt"),
  ...fill(null as PlainObject | null, "tokenUsage", "turnTokenUsage"),
  status: "running",
  promptDropped: false,
  cachedMetrics: null as T.TurnMetrics | null,
};
const createTurn = (id: string, threadId: string, model: string | null, now: number) => ({
  ...TURN_BASE,
  id,
  threadId,
  model,
  firstSeen: now,
  updatedAt: now,
  samples: [] as Array<{ atMs: number; tokens: number }>,
  /** When visible model text arrived. */
  outputTimes: [] as number[],
  /** When provider usage counters advanced; these also cover output that is never shown. */
  usageTimes: [] as number[],
  /** Latest tool-call arguments, spread over the time spent generating them. */
  toolBatch: null as { from: number; at: number; tokens: number } | null,
  ratePoints: [] as Array<{ atMs: number; tps: number; cum: number }>,
});
type TurnRecord = ReturnType<typeof createTurn>;

const ITEM_BASE = {
  ...fill(null as string | null, "type", "msgId"),
  ...fill(null as number | null, "startedAt", "completedAt", "updatedAt"),
  ...fill(0, "textLen", "textTok", "inTok"),
  status: "running" as string | null,
  nonExec: false,
  isTool: false,
};
const createItem = (id: string, turnId: string | null = null) => ({ ...ITEM_BASE, id, turnId });
type ItemRecord = ReturnType<typeof createItem>;

const createThread = (threadId: string, now: number) => ({
  ...fill(null as string | null, "model", "activePtId"),
  threadId,
  title: "",
  turns: new Map<string, TurnRecord>(),
  sortedTurns: null as TurnRecord[] | null,
  items: new Map<string, ItemRecord>(),
  itemsByTurn: new Map<string, Map<string, ItemRecord>>(),
  runningIds: new Set<string>(),
  msgToTurn: new Map<string, string>(),
  frameText: new Map<string, { len: number; tokens: number }>(),
  pThreads: new Map<string, PThread>(),
  compactions: new Map<string, Compaction>(),
  version: 0,
  cachedSession: null as { v: number; val: T.SessionMetrics } | null,
  cachedSummary: null as { v: number; now: number; val: T.ThreadSummary } | null,
  updatedAt: now,
});
type ThreadState = ReturnType<typeof createThread>;

export function estimateTokensFromText(text: string): number {
  if (typeof text !== "string" || !text.length) return 0;
  const cjk = text.match(CJK_RE)?.length ?? 0;
  return cjk / 1.5 + (text.length - cjk) / 4;
}
function mergeIntervals(ivs: T.TimeInterval[], start: number, end: number): IntervalTuple[] {
  if (!Array.isArray(ivs) || !ivs.length || !(end > start) || !Number.isFinite(start + end))
    return [];
  const clipped: IntervalTuple[] = [];
  for (const { startMs, endMs } of ivs) {
    const [s, e] = [Math.max(start, startMs), Math.min(end, endMs)];
    if (Number.isFinite(s + e) && e > s) clipped.push([s, e]);
  }
  clipped.sort((a, b) => a[0] - b[0]);
  return clipped.reduce<IntervalTuple[]>((out, cur) => {
    const prev = out[out.length - 1];
    if (prev && cur[0] <= prev[1]) prev[1] = Math.max(prev[1], cur[1]);
    else out.push(cur);
    return out;
  }, []);
}
export const sumMergedIntervals = (ivs: T.TimeInterval[], s: number, e: number): number =>
  mergeIntervals(ivs, s, e).reduce((t, [a, b]) => t + b - a, 0);
const sumMergedUpTo = (m: IntervalTuple[], u: number) =>
  m.reduce((t, [s, e]) => (s < u ? t + Math.min(e, u) - s : t), 0);

function extractToolInputText(it: PlainObject): string {
  const type = str(it.type);
  if (!type || MODEL_OUT_TYPES.has(type) || NON_TOOL_TYPES.has(type)) return "";
  if (TOOL_TEXT_FIELDS[type])
    return TOOL_TEXT_FIELDS[type].map((f) => str(it[f])).find(Boolean) ?? "";
  if (type === "web_search")
    return (
      str(it.query) ??
      (Array.isArray(it.patterns) ? it.patterns.filter((p) => typeof p === "string").join(" ") : "")
    );
  if (type === "dynamic_tool" || type === "dynamic_tool_call" || type === "mcp_tool_call") {
    const s = str(it.input) ?? str(it.arguments);
    const raw =
      isObj(it.input) || Array.isArray(it.input)
        ? it.input
        : isObj(it.arguments)
          ? it.arguments
          : null;
    return s ?? (raw ? safeCall(() => JSON.stringify(raw)) : null) ?? str(it.viewedImagePath) ?? "";
  }
  return "";
}
export function formatModelName(m: string | null | undefined): string {
  const t = typeof m === "string" ? m.trim() : "";
  return !t ? "Unknown Model" : t.slice(t.lastIndexOf("/") + 1) || t;
}
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0.0s";
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)}s`;
  ms = Math.max(ms, 60_000);
  return `${Math.floor(ms / 60_000)}m ${Math.floor((ms / 1000) % 60)}s`;
}
export function formatTtft(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : formatDuration(ms);
}
export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(1)}m`;
  if (n >= 100_000) return `${(n / 1000).toFixed(0)}k`;
  return n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : Math.round(n).toLocaleString();
}
export const formatTps = (tps: number): string =>
  Number.isFinite(tps) && tps > 0 ? (tps >= 1000 ? tps.toFixed(0) : tps.toFixed(1)) : "0.0";

function lowerBound(arr: number[], target: number, strict = false): number {
  let [lo, hi] = [0, arr.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (strict ? arr[mid] <= target : arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function insertTime(t: number[], atMs: number): void {
  if (!t.length || atMs > t[t.length - 1]) t.push(atMs);
  else if (atMs < t[t.length - 1]) {
    const i = lowerBound(t, atMs);
    if (t[i] !== atMs) t.splice(i, 0, atMs);
  }
  if (t.length > OUTPUT_TIME_RETENTION) t.splice(0, t.length - OUTPUT_TIME_RETENTION);
}
function trailingTokens(turn: TurnRecord, atMs: number): number {
  let tok = 0;
  for (let i = turn.samples.length - 1; i >= turn.sHead; i--) {
    const s = turn.samples[i];
    if (s.atMs <= atMs - ROLLING_WINDOW_MS) break;
    if (s.atMs <= atMs) tok += s.tokens;
  }
  return tok;
}
/** Extra marks let the caller add item start times to the streamed text times. */
function textMarks(t: TurnRecord, starts: number[]): number[] {
  return starts.length ? [...t.outputTimes, ...starts].sort((a, b) => a - b) : t.outputTimes;
}
/**
 * Splits a turn into model steps separated by tool runs. Each step is `wait + decode`. The wait is
 * exact when text shows up in the step. A step that only writes tool arguments never reveals its
 * first token, so its wait is taken as the typical (median) wait observed in the same turn.
 */
function measureSteps(marks: number[], tools: IntervalTuple[], start: number, end: number) {
  const waits: number[] = [];
  const blind: number[] = [];
  let decodeMs = 0;
  let lo = start;
  for (const [a, b] of tools) {
    const f = marks[lowerBound(marks, lo)];
    if (f !== undefined && f < a) {
      waits.push(f - lo);
      decodeMs += a - f;
    } else if (a > lo) blind.push(a - lo);
    lo = b;
  }
  const f = marks[lowerBound(marks, lo)];
  const tailFirst = f !== undefined && f <= end ? f : null;
  if (tailFirst !== null) {
    waits.push(tailFirst - lo);
    decodeMs += end - tailFirst;
  }
  waits.sort((a, b) => a - b);
  const typicalWait = waits.length ? waits[(waits.length - 1) >> 1] : 0;
  let blindMs = 0;
  for (const len of blind) {
    blindMs += len;
    decodeMs += len - Math.min(len, typicalWait);
  }
  return { decodeMs, blindMs, typicalWait, tailStart: lo, tailFirst };
}
function refreshRatePoints(t: TurnRecord, now: number, createIfEmpty: boolean): void {
  const pts = t.ratePoints;
  if (!Number.isFinite(now) || (!pts.length && !createIfEmpty)) return;
  const atMs = Math.max(t.startedAt ?? now, now);
  const tpsAt = (x: number) => round(trailingTokens(t, x) / (ROLLING_WINDOW_MS / 1000), 1);
  const tps = tpsAt(atMs);
  const cum = Math.max(Math.round(t.est), Math.round(t.accExact));
  const last = pts[pts.length - 1];
  const push = (a: number, r: number, c: number) => pts.push({ atMs: a, tps: r, cum: c });
  if (!last) push(atMs, tps, cum);
  else if (atMs - last.atMs >= SERIES_SAMPLE_MS) {
    if (atMs - last.atMs > ROLLING_WINDOW_MS) {
      const dec = last.atMs + ROLLING_WINDOW_MS;
      if (last.tps > 0 && dec < atMs) push(dec, tpsAt(dec), last.cum);
      const pre = atMs - SERIES_SAMPLE_MS;
      if (tps > 0 && pre > (last.tps > 0 ? dec : last.atMs)) push(pre, tpsAt(pre), last.cum);
    }
    push(atMs, tps, cum);
  } else if (atMs >= last.atMs) Object.assign(last, { tps, cum });
  t.peakTps = Math.max(t.peakTps, tps);
  const cut = atMs - SERIES_WINDOW_MS - SERIES_SAMPLE_MS;
  while (pts.length > SERIES_MAX_POINTS || (pts.length && pts[0].atMs < cut)) pts.shift();
}
const compactSeries = (pts: T.TpsSeriesPoint[], minGap: number) =>
  pts
    .sort((a, b) => a.elapsedSec - b.elapsedSec)
    .reduce<T.TpsSeriesPoint[]>((out, pt) => {
      if (out.length && pt.elapsedSec - out[out.length - 1].elapsedSec < minGap)
        out[out.length - 1] = pt;
      else out.push(pt);
      return out;
    }, []);

function computeTurnMetrics(t: TurnRecord, items: Iterable<ItemRecord> | null, now: number) {
  const start = t.startedAt ?? t.firstSeen ?? now;
  const [run, floor] = [isRun(t.status), Math.max(now, start)];
  const end = run ? floor : (t.completedAt ?? t.updatedAt ?? floor);
  const wallMs = Math.max(0, end - start);
  const [toolIvs, starts]: [T.TimeInterval[], number[]] = [[], []];
  let [actTools, toolUses, reasoningMs] = [0, 0, 0];
  const liveFirst = typeof t.firstTok === "number";
  let firstTok = liveFirst ? t.firstTok : null;
  for (const it of items ?? []) {
    const s0 = it.startedAt;
    const isOut = Boolean(it.type && MODEL_OUT_TYPES.has(it.type));
    if (s0 !== null && s0 >= start) {
      if ((isOut || it.isTool) && (!run || it.textLen > 0 || it.inTok > 0))
        firstTok = firstTok === null ? s0 : Math.min(firstTok, s0);
      if (isOut && s0 <= end && (!run || it.textLen > 0)) starts.push(s0);
      if (it.type === "reasoning") reasoningMs += Math.max(0, (it.completedAt ?? end) - s0);
    }
    if (!it.isTool) continue;
    toolUses += 1;
    const ts0 = s0 ?? it.updatedAt;
    if (ts0 === null) continue;
    const act = it.status !== null && ACTIVE_STATUSES.has(it.status) && it.completedAt === null;
    if (act && run) actTools += 1;
    const te0 = it.completedAt ?? (act ? now : it.updatedAt);
    if (te0 !== null && te0 > ts0) toolIvs.push({ startMs: ts0, endMs: te0 });
  }
  const reas = num(t.turnTokenUsage?.reasoningTokens) ?? num(t.tokenUsage?.reasoningOutputTokens);
  const marks = textMarks(t, starts);
  // Reasoning that was never shown happens before the first visible token, so its time is part of
  // the wait. Its tokens must then leave the numerator too. Live usage updates do cover that time.
  const reasoningTimed =
    reasoningMs >= MIN_REASONING_SPAN_MS ||
    (run && t.usageTimes.length > 0 && t.usageTimes[0] < (marks[0] ?? Infinity));
  const hiddenTokens = reasoningTimed ? 0 : (reas ?? 0);
  if (firstTok !== null) {
    firstTok = clamp(firstTok, start, end);
    const dt = firstTok - start;
    const allOut = fin(t.turnTokenUsage?.outputTokens) ?? fin(t.tokenUsage?.outputTokens) ?? 0;
    const exOut = Math.max(0, allOut - hiddenTokens);
    const tail = exOut / (Math.max(1, end - firstTok) / 1000);
    if (!liveFirst && !run && dt > 30_000 && (tail > 800 || dt > wallMs * 0.5)) firstTok = null;
  }
  const ttftPending = run && firstTok === null;
  const ttftMs = firstTok !== null ? Math.max(0, firstTok - start) : null;
  const tools = mergeIntervals(toolIvs, start, end);
  const toolWaitMs = sumMergedUpTo(tools, end);
  const rawGen = Math.max(0, wallMs - toolWaitMs);
  const tooShort = rawGen < 200 && wallMs >= 200;
  const genMs = tooShort ? wallMs : rawGen;
  let decodeMs: number | null = null;
  let isSpeedEstimated = false;
  if (firstTok !== null) {
    const steps = measureSteps(marks, tools, start, end);
    decodeMs = steps.decodeMs;
    if (steps.tailFirst === null) {
      // No text after the last tool (or at all): fall back to usage updates, else to whole-gap rules.
      const u = t.usageTimes[lowerBound(t.usageTimes, steps.tailStart)];
      if (!tools.length) decodeMs += end - firstTok;
      else if (!run) decodeMs += end - steps.tailStart;
      else if (u !== undefined && u <= end) decodeMs += end - u;
    }
    isSpeedEstimated = steps.blindMs > 0 && steps.blindMs >= decodeMs * SPEED_ESTIMATE_SHARE;
  }
  const exT = pos(t.turnTokenUsage?.outputTokens);
  const exL = pos(t.accExact) ?? fin(t.tokenUsage?.outputTokens);
  const est = pos(t.est) ?? 0;
  const [out, isEstimated, tokenSource]: [number, boolean, T.TokenSource] =
    exT !== null
      ? [exT, t.turnTokenUsage?.usageStatus === "partial", "turnTokenUsage"]
      : !run && exL !== null && exL > 0
        ? [exL, false, "tokenUsage"]
        : run && exL !== null && (exL >= est || !est)
          ? [exL, false, "liveTokenUsage"]
          : est > 0
            ? [est, true, "textDeltaEstimate"]
            : [0, false, "none"];
  const u = t.turnTokenUsage;
  const rawIn = num(u?.inputTokens) ?? num(t.tokenUsage?.inputTokens);
  const inputTokens = rawIn !== null ? Math.round(rawIn) : null;
  const rawCached = num(u?.cachedInputTokens) ?? num(t.tokenUsage?.cachedInputTokens);
  const cachedInputTokens =
    rawCached !== null
      ? Math.round(inputTokens !== null ? Math.min(inputTokens, rawCached) : rawCached)
      : null;
  const rawCacheCreate = num(u?.cacheCreationTokens);
  const cacheCreationTokens =
    rawCacheCreate !== null
      ? Math.round(inputTokens !== null ? Math.min(inputTokens, rawCacheCreate) : rawCacheCreate)
      : null;
  const cacheHitRate =
    inputTokens !== null && inputTokens > 0 && cachedInputTokens !== null
      ? cachedInputTokens / inputTokens
      : null;
  const ou = u && isObj(u.otherUsage) ? u.otherUsage : null;
  const otherTokens = ou ? Math.round((num(ou.inputTokens) ?? 0) + (num(ou.outputTokens) ?? 0)) : 0;
  const outTokens = Math.round(out);
  const totalTokens = (inputTokens ?? 0) + outTokens + otherTokens;
  const rawModels = Array.isArray(u?.models)
    ? u.models.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
    : [];
  const models = rawModels.length
    ? [...new Set(rawModels.map((m) => formatModelName(m)))]
    : t.model && t.model.trim()
      ? [formatModelName(t.model)]
      : [];
  const hasSubagents = Boolean(u?.hasSubagents);
  const isPartialUsage = u?.usageStatus === "partial" || u?.usageStatus === "unavailable";
  const decodeTokens =
    tokenSource === "textDeltaEstimate" ? out : Math.max(0, out - Math.min(out, hiddenTokens));
  const rate = (ms: number) => (ms >= 150 && out > 0 ? out / (ms / 1000) : 0);
  const genTps = rate(genMs);
  const decodeTps =
    decodeMs !== null && decodeTokens > 0 && (run || decodeMs >= 150)
      ? decodeTokens / ((run ? Math.max(decodeMs, 1000) : decodeMs) / 1000)
      : 0;
  const tps = decodeTps > 0 ? decodeTps : genTps;
  if (run) refreshRatePoints(t, end, t.samples.length > t.sHead);
  const sec = (x: number) => round((x - start) / 1000, 2);
  const inTool = (x: number) => tools.some(([a, b]) => x >= a && x <= b);
  let tpsSeries: T.TpsSeriesPoint[] = [];
  if (wallMs >= 150) {
    if (t.ratePoints.length) {
      const pts: T.TpsSeriesPoint[] = [];
      for (const p of t.ratePoints) {
        if (p.atMs < start - 50 || p.atMs > end + 50) continue;
        const c = clamp(p.atMs, start, end);
        pts.push(mkPt(sec(c), p.tps, p.cum, inTool(c) ? "tool" : "gen"));
      }
      tpsSeries = compactSeries(pts, 0.01).slice(-SERIES_MAX_POINTS);
    } else if (!run && out > 0 && tps > 0) {
      const pts: T.TpsSeriesPoint[] = [];
      const ttftEnd = ttftMs !== null && ttftMs > 0 && ttftMs <= 30_000 ? firstTok! : start;
      const [r, genSpan, outR] = [round(tps, 1), Math.max(1, wallMs - toolWaitMs), Math.round(out)];
      const add = (at: number, v: number, ph: Phase = "gen") => {
        const c = clamp(at, start, end);
        const cum = Math.round((Math.max(0, c - start - sumMergedUpTo(tools, c)) / genSpan) * out);
        pts.push(mkPt(sec(c), v, Math.min(outR, cum), ph));
      };
      const edge = (a: number, b: number, v: number, ph: Phase = "gen") =>
        b - a > 60 && add(b - 30, v, ph);
      if (ttftEnd - start >= 200) {
        add(start, 0);
        edge(start, ttftEnd, 0);
        add(ttftEnd, r);
      } else add(start, r);
      for (const [a, b] of tools) {
        if (b - a < 250 || b <= ttftEnd) continue;
        const eff = Math.max(a, ttftEnd);
        edge(ttftEnd, eff, r);
        add(eff, 0, "tool");
        edge(eff, b, 0, "tool");
        if (b < end) add(b, r);
      }
      const et = inTool(end);
      add(end, et ? 0 : r, et ? "tool" : "gen");
      tpsSeries = compactSeries(pts, 0.02);
    }
  }
  return {
    turnId: t.id,
    threadId: t.threadId,
    ordinal: t.ordinal ?? 0,
    model: formatModelName(t.model),
    rawModel: t.model || null,
    status: t.status,
    isRunning: run,
    waitingOnTool: run && actTools > 0,
    activeToolCount: actTools,
    toolUses,
    inputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    cacheHitRate,
    outputTokens: outTokens,
    reasoningTokens: reas !== null ? Math.round(reas) : null,
    otherTokens,
    totalTokens,
    hasSubagents,
    models,
    isPartialUsage,
    isEstimated,
    decodeTokens: Math.round(decodeTokens),
    isSpeedEstimated: isSpeedEstimated && decodeTps > 0,
    tokenSource,
    wallMs,
    toolWaitMs,
    genMs,
    decodeMs,
    ttftMs,
    liveTtftMs: ttftPending ? Math.max(0, now - start) : ttftMs,
    ttftPending,
    toolExcluded: toolWaitMs > 0 && !tooShort,
    genTps,
    decodeTps,
    wallTps: rate(wallMs),
    rollingTps: run ? trailingTokens(t, now) / (ROLLING_WINDOW_MS / 1000) : 0,
    displayTps: tps,
    peakTps: t.peakTps > 0 ? t.peakTps : tps,
    sparkBars: null,
    tpsSeries,
    toolSpans: tools.map(([a, b]) => ({ startSec: sec(a), endSec: sec(b) })),
    startedAtMs: start,
    firstTokenAtMs: firstTok,
    completedAtMs: run ? null : end,
  };
}

function parseRawThreadTokenUsage(val: unknown): UsageBag | null {
  if (!isObj(val)) return null;
  const nums: Record<string, number> = {};
  for (const k of NON_NEG_USAGE_KEYS) if (num(val[k]) !== null) nums[k] = val[k] as number;
  for (const k of POS_USAGE_KEYS) if (pos(val[k]) !== null) nums[k] = val[k] as number;
  const rc = isObj(val.cost) ? val.cost : null;
  const amt = rc ? num(rc.amount) : null;
  const cur = rc && typeof rc.currency === "string" ? rc.currency.trim() : "";
  return { nums, cost: amt !== null && cur ? { amount: amt, currency: cur } : null };
}

function buildTurnMetricsFromHistory(e: T.HistoryTurnEntry): T.TurnMetrics {
  const [decodeTps, genTps] = [pos(e.decodeTps) ?? 0, pos(e.genTps) ?? 0];
  const tps = decodeTps > 0 ? decodeTps : genTps;
  const [wallMs, toolWaitMs, ttftMs] = [num(e.wallMs) ?? 0, num(e.toolWaitMs) ?? 0, num(e.ttftMs)];
  const out = Math.round(num(e.outputTokens) ?? 0);
  const rawIn = num(e.inputTokens);
  const inputTokens = rawIn !== null ? Math.round(rawIn) : null;
  const rawCached = num(e.cachedInputTokens);
  const cachedInputTokens =
    rawCached !== null
      ? Math.round(inputTokens !== null ? Math.min(inputTokens, rawCached) : rawCached)
      : null;
  const rawCacheCreate = num(e.cacheCreationTokens);
  const cacheCreationTokens =
    rawCacheCreate !== null
      ? Math.round(inputTokens !== null ? Math.min(inputTokens, rawCacheCreate) : rawCacheCreate)
      : null;
  const cacheHitRate =
    inputTokens !== null && inputTokens > 0 && cachedInputTokens !== null
      ? cachedInputTokens / inputTokens
      : null;
  const rawReas = num(e.reasoningTokens);
  const reasoningTokens = rawReas !== null ? Math.round(rawReas) : null;
  const otherTokens = Math.round(num(e.otherTokens) ?? 0);
  const totalTokens = (inputTokens ?? 0) + out + otherTokens;
  const toolUses = Math.round(num(e.toolUses) ?? 0);
  const models = e.model && e.model.trim() ? [formatModelName(e.model)] : [];
  const completedAtMs = fin(e.completedAtMs) ?? 0;
  const startedAtMs = Math.max(0, completedAtMs - wallMs);
  const tpsSeries: T.TpsSeriesPoint[] = [];
  if (wallMs >= 150 && out > 0 && tps > 0) {
    const r = round(tps, 1);
    if (ttftMs !== null && ttftMs >= 200 && ttftMs < wallMs) {
      const s = round(ttftMs / 1000, 2);
      tpsSeries.push(mkPt(0, 0), ...(s > 0.06 ? [mkPt(round(s - 0.03, 2), 0)] : []), mkPt(s, r));
    } else tpsSeries.push(mkPt(0, r));
    tpsSeries.push(mkPt(round(wallMs / 1000, 2), r, out));
  }
  return {
    ...(EMPTY_HIST_TURN as T.TurnMetrics),
    turnId: e.turnId,
    threadId: e.threadId,
    model: formatModelName(e.model),
    rawModel: e.model || null,
    models,
    inputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    cacheHitRate,
    outputTokens: out,
    reasoningTokens,
    otherTokens,
    totalTokens,
    toolUses,
    isEstimated: Boolean(e.isEstimated),
    decodeTokens: Math.round(num(e.decodeTokens) ?? out),
    isSpeedEstimated: Boolean(e.isSpeedEstimated),
    tokenSource: e.isEstimated ? "textDeltaEstimate" : "turnTokenUsage",
    wallMs,
    toolWaitMs,
    genMs: num(e.genMs) ?? 0,
    decodeMs: num(e.decodeMs),
    ttftMs,
    liveTtftMs: ttftMs,
    toolExcluded: toolWaitMs > 0,
    genTps,
    decodeTps,
    wallTps: pos(e.wallTps) ?? 0,
    displayTps: tps,
    peakTps: tps,
    tpsSeries,
    toolSpans: [],
    startedAtMs,
    firstTokenAtMs: ttftMs !== null ? startedAtMs + ttftMs : null,
    completedAtMs,
  };
}

function computeSessionMetrics(st: ThreadState, sortedTurns: TurnRecord[]): T.SessionMetrics {
  const turns = sortedTurns.filter((t) => !t.promptDropped);
  const s = emptySessionMetrics(turns.length);
  const pts = st.pThreads;
  const pt =
    pts.get(st.activePtId ?? "") ??
    turns.reduceRight<PThread | null>(
      (a, t) => a ?? pts.get(t.providerThreadId ?? "") ?? null,
      null,
    ) ??
    [...pts.values()].sort(
      (a, b) => (b.upd ?? 0) - (a.upd ?? 0) || (b.ord ?? 0) - (a.ord ?? 0),
    )[0] ??
    null;
  const [ptCtx, ptUpd] = [pt?.ctx ?? null, pt?.ctx ? (pt.upd ?? null) : null];
  let [usageTurns, missing] = [0, false];
  let [lCtx, lAt]: [UsageBag | null, number | null] = [null, null];
  const cap = (v: unknown, lim: number | null) => Math.min(lim ?? Infinity, num(v) ?? 0);
  for (const t of turns) {
    const u = t.turnTokenUsage;
    const [inp, out] = u ? [num(u.inputTokens), num(u.outputTokens)] : [null, null];
    const ou = u && isObj(u.otherUsage) ? u.otherUsage : null;
    const oth = ou ? (num(ou.inputTokens) ?? 0) + (num(ou.outputTokens) ?? 0) : 0;
    if (u && (u.usageStatus === "partial" || u.usageStatus === "unavailable")) s.isPartial = true;
    if (!u || (inp === null && out === null && !oth)) {
      if (!isRun(t.status)) missing = true;
    } else {
      usageTurns += 1;
      s.inputTokens += inp ?? 0;
      s.outputTokens += out ?? 0;
      s.cachedInputTokens += cap(u.cachedInputTokens, inp);
      s.cacheCreationTokens += cap(u.cacheCreationTokens, inp);
      s.reasoningTokens += cap(u.reasoningTokens, out);
      s.otherTokens += oth;
    }
    if (pt && t.providerThreadId && t.providerThreadId !== pt.id) continue;
    const parsed = parseRawThreadTokenUsage(t.tokenUsage);
    const n = parsed?.nums;
    if (!parsed || !n || (n.usedTokens ?? n.maxTokens ?? n.inputTokens ?? n.outputTokens) == null)
      continue;
    const upd = ts(t.tokenUsage?.updatedAt);
    if (!lCtx || (upd !== null ? lAt === null || upd >= lAt : lAt === null))
      [lCtx, lAt] = [parsed, upd];
  }
  if (usageTurns > 0 && missing) s.isPartial = true;
  const useTurn = lCtx !== null && (!ptCtx || (lAt !== null && (ptUpd === null || lAt > ptUpd)));
  const [p, q] = [(useTurn ? lCtx : ptCtx)?.nums, (useTurn ? ptCtx : lCtx)?.nums];
  let ctxUpd = useTurn ? lAt : ptUpd;
  s.contextUsedTokens = num(p?.usedTokens) ?? num(q?.usedTokens);
  s.contextMaxTokens = pos(p?.maxTokens) ?? pos(q?.maxTokens);
  s.contextAutoCompactTokens = pos(p?.autoCompactThreshold) ?? pos(q?.autoCompactThreshold);
  let comp: Compaction | null = null;
  const cands = pt
    ? [st.compactions.get("__default__"), st.compactions.get(pt.id)]
    : st.compactions.values();
  for (const c of cands) if (c && (!comp || c.at >= comp.at)) comp = c;
  if (comp && (ctxUpd === null || comp.at > ctxUpd))
    [s.contextUsedTokens, ctxUpd] = [comp.after, comp.at];
  const [cu, cm] = [s.contextUsedTokens, s.contextMaxTokens];
  s.contextUsedPercent = cu !== null && cm !== null ? clamp((cu / cm) * 100, 0, 100) : null;
  const fb =
    ptCtx && (ptCtx.nums.inputTokens ?? ptCtx.nums.outputTokens) != null ? ptCtx.nums : lCtx?.nums;
  if (usageTurns > 0) s.usageSource = "turns";
  else if (fb && (fb.inputTokens ?? fb.outputTokens) != null)
    Object.assign(s, {
      inputTokens: fb.inputTokens ?? 0,
      outputTokens: fb.outputTokens ?? 0,
      cachedInputTokens: fb.cachedInputTokens ?? 0,
      reasoningTokens: fb.reasoningOutputTokens ?? 0,
      usageSource: "context",
      isPartial: true,
    });
  s.cachedInputTokens = Math.min(s.inputTokens, s.cachedInputTokens);
  s.cacheCreationTokens = Math.min(s.inputTokens, s.cacheCreationTokens);
  s.reasoningTokens = Math.min(s.outputTokens, s.reasoningTokens);
  s.totalTokens = s.inputTokens + s.outputTokens + s.otherTokens;
  s.cacheHitRate = s.inputTokens > 0 ? s.cachedInputTokens / s.inputTokens : null;
  s.toolUses = num(ptCtx?.nums.toolUses) ?? [...st.items.values()].filter((it) => it.isTool).length;
  s.cost = ptCtx?.cost ?? null;
  s.durationMs = num(ptCtx?.nums.durationMs);
  const hasAny =
    turns.length > 0 ||
    s.totalTokens > 0 ||
    s.toolUses > 0 ||
    (cu ?? s.durationMs ?? s.cost) !== null;
  s.updatedAtMs = ctxUpd ?? pt?.upd ?? (hasAny ? st.updatedAt : null);
  return s;
}

const bumpFrameText = (s: ThreadState, k: string, len: number, tok: number) => {
  const p = s.frameText.get(k);
  s.frameText.set(k, { len: Math.max(p?.len ?? 0, len), tokens: Math.max(p?.tokens ?? 0, tok) });
};

export class TpsStore implements T.TpsStoreLike {
  now: () => number;
  storage: T.StorageLike | null;
  autoSwitchOnSubscribe: boolean;
  threads = new Map<string, ThreadState>();
  requestToThread = new Map<string, string>();
  sessionIds = new Map<string, T.ThreadSessionIdentity>();
  activeThreadId: string | null = null;
  listeners = new Set<() => void>();
  history: T.HistoryTurnEntry[] = [];
  historyVersion = 0;
  private _lbCache: { v: number; list: T.ModelLeaderboardEntry[] } | null = null;
  private _batchDepth = 0;
  private _historyDirty = false;
  private _sessionIdsDirty = false;
  constructor(options: T.TpsStoreOptions = {}) {
    this.now = typeof options.now === "function" ? options.now : () => Date.now();
    this.storage = options.storage !== undefined ? options.storage : null;
    this.autoSwitchOnSubscribe = options.autoSwitchOnSubscribe !== false;
    const parsed = safeCall<unknown>(() => JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? ""));
    if (Array.isArray(parsed))
      this.history = (parsed as unknown[])
        .filter((e): e is T.HistoryTurnEntry => isObj(e) && str(e.turnId) !== null)
        .sort(byCompletedAt)
        .slice(-MAX_HISTORY_TURNS);
    const parsedIds = safeCall<unknown>(() =>
      JSON.parse(this.storage?.getItem(SESSION_ID_STORAGE_KEY) ?? ""),
    );
    if (Array.isArray(parsedIds)) {
      for (const entry of parsedIds) {
        if (!isObj(entry)) continue;
        const threadId = trimStr(entry.threadId);
        const sessionId = trimStr(entry.sessionId);
        if (!threadId || !sessionId) continue;
        this.sessionIds.set(threadId, {
          threadId,
          sessionId,
          driver: trimStr(entry.driver),
          providerThreadId: trimStr(entry.providerThreadId),
          updatedAtMs: fin(entry.updatedAtMs) ?? 0,
        });
      }
    }
  }
  subscribe = (fn: () => void) => (this.listeners.add(fn), () => void this.listeners.delete(fn));
  private _emit = () => void this.listeners.forEach((fn) => safeCall(fn));
  private _thread = (t: string | null) => this.threads.get(t || this.activeThreadId || "") ?? null;
  private _getOrCreateThread = (id: string) =>
    getOrSet(this.threads, id, () => createThread(id, this.now()));
  getHistoryVersion = () => this.historyVersion;
  getThreadVersion = (id: string | null = this.activeThreadId) => this._thread(id)?.version ?? 0;
  hasActiveTurn = (id: string | null = this.activeThreadId) =>
    (this._thread(id)?.runningIds.size ?? 0) > 0;
  setActiveThreadId(id: string | null): void {
    if (!id || id === this.activeThreadId) return;
    this.activeThreadId = id;
    this._emit();
  }
  clearHistory(): void {
    this.history = [];
    this.historyVersion += 1;
    this._lbCache = null;
    this._saveHistory();
    this._emit();
  }
  private _saveHistory(): void {
    if (!this.storage) return;
    if (this._batchDepth > 0) return void (this._historyDirty = true);
    this._historyDirty = false;
    const data = JSON.stringify(this.history.slice(-MAX_HISTORY_TURNS));
    safeCall(() => this.storage!.setItem(STORAGE_KEY, data));
  }
  private _saveSessionIds(): void {
    if (!this.storage) return;
    if (this._batchDepth > 0) return void (this._sessionIdsDirty = true);
    this._sessionIdsDirty = false;
    const list = [...this.sessionIds.values()]
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, MAX_CACHED_SESSION_IDS);
    if (list.length < this.sessionIds.size) {
      this.sessionIds = new Map(list.map((e) => [e.threadId, e]));
    }
    const data = JSON.stringify(list);
    safeCall(() => this.storage!.setItem(SESSION_ID_STORAGE_KEY, data));
  }
  private _pickProviderThreadWithSession(s: ThreadState): PThread | null {
    const active = s.activePtId ? (s.pThreads.get(s.activePtId) ?? null) : null;
    if (active?.sessionId) return active;
    const ranked = [...s.pThreads.values()]
      .filter((p) => Boolean(p.sessionId))
      .sort((a, b) => (b.ord ?? -1) - (a.ord ?? -1) || (b.upd ?? -1) - (a.upd ?? -1));
    return ranked[0] ?? null;
  }
  private _syncThreadSessionIdentity(s: ThreadState): void {
    const pt = this._pickProviderThreadWithSession(s);
    if (!pt?.sessionId) return;
    const prev = this.sessionIds.get(s.threadId);
    const next: T.ThreadSessionIdentity = {
      threadId: s.threadId,
      sessionId: pt.sessionId,
      driver: pt.driver ?? prev?.driver ?? null,
      providerThreadId: pt.id,
      updatedAtMs: pt.upd ?? this.now(),
    };
    if (
      prev &&
      prev.sessionId === next.sessionId &&
      prev.driver === next.driver &&
      prev.providerThreadId === next.providerThreadId
    )
      return;
    this.sessionIds.set(s.threadId, next);
    this._saveSessionIds();
  }
  private _applyThreadMeta(s: ThreadState, o: PlainObject): void {
    if (typeof o.title === "string") s.title = o.title;
    if (isObj(o.modelSelection) && typeof o.modelSelection.model === "string")
      s.model = o.modelSelection.model;
    if (typeof o.activeProviderThreadId === "string" || o.activeProviderThreadId === null) {
      s.activePtId = o.activeProviderThreadId;
      this._syncThreadSessionIdentity(s);
    }
    s.version += 1;
  }
  private _upsertProviderThread(s: ThreadState, raw: unknown, fromEvent: boolean): void {
    const id = isObj(raw) ? str(raw.id) : null;
    if (!id || !isObj(raw)) return;
    const [now, cur, hasCtx] = [this.now(), s.pThreads.get(id), Object.hasOwn(raw, "contextUsage")];
    const ctx = hasCtx ? parseRawThreadTokenUsage(raw.contextUsage) : (cur?.ctx ?? null);
    const upd = ts(raw.updatedAt) ?? (fromEvent && hasCtx && ctx ? now : (cur?.upd ?? null));
    const nativeRef = extractNativeSessionRef(raw.nativeThreadRef);
    const sessionId = nativeRef?.sessionId ?? cur?.sessionId ?? null;
    const driver = nativeRef?.driver ?? trimStr(raw.driver) ?? cur?.driver ?? null;
    s.pThreads.set(id, {
      id,
      ord: fin(raw.lastRunOrdinal) ?? cur?.ord ?? null,
      upd,
      ctx,
      sessionId,
      driver,
    });
    const ph =
      raw.status === "not_loaded" &&
      (raw.firstRunOrdinal ?? raw.nativeThreadRef ?? raw.providerSessionId) == null;
    if (fromEvent && !ph) s.activePtId = id;
    this._syncThreadSessionIdentity(s);
    s.updatedAt = now;
    s.version += 1;
  }
  private _recordTurnHistory(s: ThreadState, turn: TurnRecord, now: number): void {
    if (!TERMINAL_STATUSES.has(turn.status) || turn.promptDropped) return;
    const m = this._getTurnMetrics(s, turn, now);
    if (m.outputTokens <= 0 || m.displayTps <= 0 || m.genMs < 150) return;
    const entry = {
      ...pick(
        m,
        "turnId threadId model outputTokens genMs decodeMs wallMs toolWaitMs ttftMs isEstimated inputTokens cachedInputTokens cacheCreationTokens reasoningTokens otherTokens toolUses decodeTokens isSpeedEstimated",
      ),
      genTps: round(m.genTps, 2),
      decodeTps: round(m.decodeTps, 2),
      wallTps: round(m.wallTps, 2),
      completedAtMs: m.completedAtMs || now,
    } as T.HistoryTurnEntry;
    const idx = this.history.findIndex((h) => h.turnId === turn.id);
    if (idx >= 0) {
      if (HISTORY_EQ_KEYS.every((k) => this.history[idx][k] === entry[k])) return;
      this.history[idx] = entry;
    } else {
      // Snapshots of old threads replay old turns: they must not evict more recent history.
      const full = this.history.length >= MAX_HISTORY_TURNS;
      if (full && byCompletedAt(entry, this.history[0]) <= 0) return;
      if (full) this.history.shift();
      this.history.push(entry);
    }
    this.history.sort(byCompletedAt);
    this.historyVersion += 1;
    this._lbCache = null;
    this._saveHistory();
  }
  private _upsertTurn(s: ThreadState, raw: unknown, deferHist = false, snap = false) {
    const id = isObj(raw) ? str(raw.id) : null;
    if (!id || !isObj(raw)) return null;
    const now = this.now();
    let t = s.turns.get(id);
    const wasRun = t ? isRun(t.status) : false;
    if (!t) {
      s.turns.set(id, (t = createTurn(id, s.threadId, s.model, now)));
      s.sortedTurns = null;
    }
    if (typeof raw.providerThreadId === "string") t.providerThreadId = raw.providerThreadId;
    const turnRef = extractNativeSessionRef(raw.nativeThreadRef);
    if (turnRef) {
      const ptId = t.providerThreadId || s.activePtId || `turn:${t.id}`;
      const curPt = s.pThreads.get(ptId);
      const ord = fin(raw.ordinal) ?? curPt?.ord ?? null;
      const upd = ts(raw.completedAt) ?? ts(raw.startedAt) ?? curPt?.upd ?? now;
      if (!curPt || !curPt.sessionId || curPt.sessionId !== turnRef.sessionId) {
        s.pThreads.set(ptId, {
          id: ptId,
          ctx: curPt?.ctx ?? null,
          ord,
          upd,
          sessionId: turnRef.sessionId,
          driver: turnRef.driver ?? curPt?.driver ?? null,
        });
        this._syncThreadSessionIdentity(s);
      }
    }
    if (typeof raw.promptDropped === "boolean") t.promptDropped = raw.promptDropped;
    if (typeof raw.ordinal === "number" && raw.ordinal !== t.ordinal)
      [t.ordinal, s.sortedTurns] = [raw.ordinal, null];
    if (typeof raw.status === "string") t.status = raw.status;
    s.runningIds[!t.promptDropped && isRun(t.status) ? "add" : "delete"](id);
    t.model = str(raw.model) ?? t.model;
    if (typeof raw.startedAt === "string") t.startedAt = ts(raw.startedAt);
    if (typeof raw.completedAt === "string") t.completedAt = ts(raw.completedAt);
    if (isObj(raw.tokenUsage)) {
      const out = pos(raw.tokenUsage.outputTokens);
      const updAt = typeof raw.tokenUsage.updatedAt === "string" ? raw.tokenUsage.updatedAt : null;
      if (out !== null) {
        const isNew = Boolean(updAt && updAt !== t.lastUsageAt);
        if (isNew || !t.accExact) {
          t.accExact += isNew && out >= t.lastStep ? out - t.lastStep : out;
          [t.lastStep, t.lastUsageAt] = [out, updAt];
        }
        if (snap) t.sampled = Math.max(t.sampled, t.accExact);
        else if (isRun(t.status)) {
          const [obs, delta] = [ts(updAt) ?? now, t.accExact - t.sampled];
          if (delta > 0) this._addTokens(s, t, delta, obs, obs, "exact");
          else if (t.firstTok === null)
            insertTime(t.usageTimes, (t.firstTok = clamp(obs, t.startedAt ?? -Infinity, now)));
        }
      }
      t.tokenUsage = raw.tokenUsage;
    }
    if (isObj(raw.turnTokenUsage)) t.turnTokenUsage = raw.turnTokenUsage;
    if (wasRun && TERMINAL_STATUSES.has(t.status) && t.ratePoints.length)
      refreshRatePoints(t, t.completedAt ?? t.outputTimes[t.outputTimes.length - 1] ?? now, false);
    t.updatedAt = s.updatedAt = now;
    t.cachedMetrics = null;
    s.version += 1;
    if (!deferHist) this._recordTurnHistory(s, t, now);
    return t;
  }
  private _upsertItem(s: ThreadState, rawItem: unknown, snap = false): void {
    const it = isObj(rawItem) ? (isObj(rawItem.item) ? rawItem.item : rawItem) : null;
    const id = it ? str(it.id) : null;
    if (!it || !id) return;
    const existing = s.items.get(id);
    const rec = existing ?? createItem(id);
    const prevTid = existing?.turnId ?? null;
    const isOut = typeof it.type === "string" && MODEL_OUT_TYPES.has(it.type);
    const text = isOut ? (typeof it.text === "string" ? it.text : (str(it.markdown) ?? "")) : "";
    const msgId = str(it.messageId) ?? rec.msgId;
    const mKey = msgId ? `message:${msgId}` : "";
    const pKey = str(it.planId) ? `plan:${it.planId}` : "";
    const prevText = Math.max(
      rec.textTok,
      s.frameText.get(mKey)?.tokens ?? 0,
      s.frameText.get(pKey)?.tokens ?? 0,
    );
    const [prevIn, nextText] = [rec.inTok, Math.max(prevText, estimateTokensFromText(text))];
    const nextIn = Math.max(prevIn, estimateTokensFromText(extractToolInputText(it)));
    rec.type = str(it.type) ?? rec.type;
    rec.status = str(it.status) ?? (existing ? rec.status : null);
    rec.msgId = msgId;
    if (it.toolNonExecutionKind != null) rec.nonExec = Boolean(it.toolNonExecutionKind);
    rec.startedAt = ts(it.startedAt) ?? rec.startedAt;
    rec.completedAt = ts(it.completedAt) ?? rec.completedAt;
    rec.updatedAt = ts(it.updatedAt) ?? rec.updatedAt;
    rec.textLen = Math.max(rec.textLen, text.length);
    [rec.textTok, rec.inTok] = [nextText, nextIn];
    rec.isTool = typeof rec.type === "string" && !NON_TOOL_TYPES.has(rec.type) && !rec.nonExec;
    const runTurn = !snap ? this._findRunningTurn(s) : null;
    const itemTime = rec.startedAt ?? rec.completedAt ?? rec.updatedAt;
    const belongsToRunning =
      runTurn !== null &&
      (runTurn.startedAt === null || itemTime === null || itemTime >= runTurn.startedAt) &&
      (runTurn.startedAt === null ||
        rec.completedAt === null ||
        rec.completedAt >= runTurn.startedAt);
    const nextTid = (rec.turnId =
      str(it.providerTurnId) ??
      prevTid ??
      (msgId ? s.msgToTurn.get(msgId) : null) ??
      s.msgToTurn.get(id) ??
      (belongsToRunning ? runTurn.id : null));
    s.items.set(id, rec);
    const after =
      rec.type === "compaction" && rec.status === "completed" ? num(it.afterTokenCount) : null;
    if (after !== null) {
      const at = rec.completedAt ?? rec.updatedAt ?? rec.startedAt ?? this.now();
      const key =
        str(it.providerThreadId) ?? s.turns.get(nextTid ?? "")?.providerThreadId ?? "__default__";
      const prev = s.compactions.get(key);
      if (!prev || at >= prev.at) s.compactions.set(key, { after: Math.round(after), at });
    }
    if (text.length)
      for (const k of [mKey, pKey]) if (k) bumpFrameText(s, k, text.length, nextText);
    if (prevTid && prevTid !== nextTid) {
      s.itemsByTurn.get(prevTid)?.delete(id);
      const oldT = s.turns.get(prevTid);
      if (oldT) oldT.cachedMetrics = null;
    }
    if (nextTid) {
      getOrSet(s.itemsByTurn, nextTid, () => new Map()).set(id, rec);
      const t = s.turns.get(nextTid);
      if (t) {
        t.cachedMetrics = null;
        if (!snap && TERMINAL_STATUSES.has(t.status)) this._recordTurnHistory(s, t, this.now());
      }
      if (rec.msgId) s.msgToTurn.set(rec.msgId, nextTid);
      s.msgToTurn.set(id, nextTid);
    }
    const turn = s.turns.get(nextTid ?? "") ?? null;
    const [textDelta, inDelta] = [nextText - prevText, nextIn - prevIn];
    if (turn && isRun(turn.status)) {
      const t0 = rec.updatedAt ?? rec.completedAt ?? rec.startedAt;
      const at = t0 ?? (snap ? turn.startedAt : null) ?? this.now();
      const from = rec.startedAt ?? at;
      if (textDelta > 0) this._addTokens(s, turn, textDelta, at, from, snap ? "snap" : "");
      if (inDelta > 0) this._addToolInput(s, turn, inDelta, at, from, snap);
    }
    s.version += 1;
  }
  private _getTurnMetrics(s: ThreadState, t: TurnRecord, now: number): T.TurnMetrics {
    const run = isRun(t.status);
    if (!run && t.cachedMetrics) return t.cachedMetrics;
    const m = computeTurnMetrics(t, s.itemsByTurn.get(t.id)?.values() ?? null, now);
    if (!run) t.cachedMetrics = m;
    return m;
  }
  private _findRunningTurn(s: ThreadState): TurnRecord | null {
    let best: TurnRecord | null = null;
    for (const id of s.runningIds) {
      const t = s.turns.get(id);
      if (t && (!best || t.ordinal >= best.ordinal)) best = t;
    }
    return best;
  }
  private _addTokens(s: ThreadState, t: TurnRecord, est: number, at0: number, f0 = at0, mode = "") {
    if (est <= 0) return;
    const [now, snap] = [this.now(), mode === "snap"];
    let at = clamp(fin(at0) ?? now, t.startedAt ?? -Infinity, now);
    if (!snap && t.lastSample !== null) at = Math.max(t.lastSample, at);
    const fAt = clamp(fin(f0) ?? at, t.startedAt ?? -Infinity, at);
    t.firstTok = t.firstTok === null ? fAt : Math.min(t.firstTok, fAt);
    if (mode !== "exact") t.est += est;
    t.sampled += est;
    insertTime(mode === "exact" ? t.usageTimes : t.outputTimes, at);
    if (!snap) {
      t.lastSample = at;
      t.samples.push({ atMs: at, tokens: est });
      refreshRatePoints(t, Math.max(at, t.ratePoints[t.ratePoints.length - 1]?.atMs ?? at), true);
    }
    while (t.sHead < t.samples.length && t.samples[t.sHead].atMs < at - ROLLING_WINDOW_MS * 2)
      t.sHead += 1;
    if (t.sHead > 64 && t.sHead * 2 >= t.samples.length)
      [t.samples, t.sHead] = [t.samples.slice(t.sHead), 0];
    t.updatedAt = s.updatedAt = at;
    t.cachedMetrics = null;
    s.version += 1;
  }
  /**
   * Tool arguments arrive in one piece when the call is issued. Spread them back over the time the
   * model spent writing them, otherwise a large edit shows up as a one-second burst.
   */
  private _addToolInput(
    s: ThreadState,
    t: TurnRecord,
    est: number,
    at0: number,
    issued0: number,
    snap: boolean,
  ): void {
    const now = this.now();
    const start = t.startedAt ?? t.firstSeen;
    const at = clamp(at0, start, Math.max(start, now));
    const issued = clamp(issued0, start, at);
    t.firstTok = t.firstTok === null ? issued : Math.min(t.firstTok, issued);
    t.est += est;
    t.sampled += est;
    const prev = t.toolBatch;
    const last = t.lastSample ?? -Infinity;
    let batch: typeof prev = null;
    if (prev && last === prev.at && Math.abs(issued - prev.at) <= PARALLEL_TOOL_MS) {
      // Parallel calls come from one step: respread their combined arguments.
      batch = { from: prev.from, at: Math.max(prev.at, issued), tokens: prev.tokens + est };
    } else if (issued > last) {
      const toolIvs: T.TimeInterval[] = [];
      const starts: number[] = [];
      for (const it of s.itemsByTurn.get(t.id)?.values() ?? []) {
        if (it.startedAt === null) continue;
        if (it.isTool && it.completedAt !== null && it.completedAt <= issued)
          toolIvs.push({ startMs: it.startedAt, endMs: it.completedAt });
        else if (it.type && MODEL_OUT_TYPES.has(it.type) && it.textLen > 0)
          if (it.startedAt >= start) starts.push(it.startedAt);
      }
      const tools = mergeIntervals(toolIvs, start, issued);
      const stepStart = tools[tools.length - 1]?.[1] ?? start;
      let from = last;
      if (last < stepStart || !Number.isFinite(last)) {
        const { typicalWait } = measureSteps(textMarks(t, starts), tools, start, issued);
        from = stepStart + Math.min(typicalWait, (issued - stepStart) / 2);
      }
      batch = { from, at: issued, tokens: est };
    }
    if (batch && !snap) {
      const { from, at: to, tokens } = batch;
      const pts = t.ratePoints;
      while (t.samples.length > t.sHead && t.samples[t.samples.length - 1].atMs > from)
        t.samples.pop();
      while (pts.length && pts[pts.length - 1].atMs > from) pts.pop();
      const total = Math.max(Math.round(t.est), Math.round(t.accExact));
      refreshRatePoints(t, from, true);
      if (pts.length) pts[pts.length - 1].cum = Math.max(0, Math.round(total - tokens));
      const n = Math.max(1, Math.round((to - from) / SERIES_SAMPLE_MS));
      for (let i = 1; i <= n; i++) {
        const x = from + ((to - from) * i) / n;
        t.samples.push({ atMs: x, tokens: tokens / n });
        const tps = round(trailingTokens(t, x) / (ROLLING_WINDOW_MS / 1000), 1);
        pts.push({ atMs: x, tps, cum: Math.max(0, Math.round(total - tokens * (1 - i / n))) });
        t.peakTps = Math.max(t.peakTps, tps);
      }
      t.toolBatch = batch;
      t.lastSample = to;
      refreshRatePoints(t, Math.max(at, to), true);
    }
    t.updatedAt = s.updatedAt = at;
    t.cachedMetrics = null;
    s.version += 1;
  }
  private _applyTextDelta(s: ThreadState, f: PlainObject): void {
    const chunk = str(f.chunk);
    if (!chunk) return;
    const [mId, fId] = [str(f.mirrorItemId), str(f.id)];
    const itemId = mId || (f.target === "turn-item" ? fId : null);
    const mapped = s.msgToTurn.get(mId ?? "") ?? s.msgToTurn.get(fId ?? "");
    const turn = s.turns.get(mapped ?? "") ?? this._findRunningTurn(s);
    if (!turn || !isRun(turn.status)) return;
    if (mId) s.msgToTurn.set(mId, turn.id);
    if (fId) s.msgToTurn.set(fId, turn.id);
    const consume = (prevLen: number) => {
      const off = Math.max(0, fin(f.offset) ?? prevLen);
      const skip = Math.max(0, prevLen - off);
      if (skip >= chunk.length) return null;
      const tok = estimateTokensFromText(chunk.slice(skip));
      return [Math.max(prevLen, off + chunk.length), tok] as const;
    };
    let est = estimateTokensFromText(chunk);
    if (itemId) {
      let it = s.items.get(itemId);
      if (!it) {
        s.items.set(itemId, (it = createItem(itemId, turn.id)));
        getOrSet(s.itemsByTurn, turn.id, () => new Map()).set(itemId, it);
      } else if (!it.turnId) {
        it.turnId = turn.id;
        getOrSet(s.itemsByTurn, turn.id, () => new Map()).set(itemId, it);
      }
      if (f.target === "message" && fId && !it.msgId) it.msgId = fId;
      const c = consume(it.textLen);
      if (!c) return;
      [it.textLen, it.textTok] = [c[0], it.textTok + (est = c[1])];
    } else if (fId) {
      const key = `${typeof f.target === "string" ? f.target : "frame"}:${fId}`;
      const prev = s.frameText.get(key) ?? { len: 0, tokens: 0 };
      const c = consume(prev.len);
      if (!c) return;
      s.frameText.set(key, { len: c[0], tokens: prev.tokens + (est = c[1]) });
    }
    if (est <= 0) return;
    const at = ts(f.occurredAt) ?? ts(f.updatedAt) ?? this.now();
    this._addTokens(s, turn, est, at, at);
  }
  private _ingestProjection(tid: string | null, proj: unknown): void {
    if (!isObj(proj)) return;
    const tObj = isObj(proj.thread) ? proj.thread : null;
    const id = (tObj && str(tObj.id)) || tid;
    if (!id) return;
    const s = this._getOrCreateThread(id);
    if (tObj) this._applyThreadMeta(s, tObj);
    if (Array.isArray(proj.providerThreads))
      for (const pt of proj.providerThreads) this._upsertProviderThread(s, pt, false);
    const turns = Array.isArray(proj.providerTurns)
      ? proj.providerTurns.map((r) => this._upsertTurn(s, r, true, true)).filter(Boolean)
      : [];
    for (const list of [proj.turnItems, proj.visibleTurnItems])
      if (Array.isArray(list)) for (const it of list) this._upsertItem(s, it, true);
    const now = this.now();
    for (const t of turns) this._recordTurnHistory(s, t!, now);
    if (!this.activeThreadId) this.activeThreadId = id;
  }
  private _ingestSubscribeFrame(tid: string | null, f: unknown): boolean {
    if (!isObj(f)) return false;
    decodeCompactIds(f);
    if (f.kind === "snapshot" && isObj(f.projection)) this._ingestProjection(tid, f.projection);
    else if (f.kind === "event" && isObj(f.event)) {
      const { type, payload: p, threadId: evTid } = f.event;
      const id = tid || str(evTid) || (isObj(p) ? str(p.threadId) : null);
      if (typeof type === "string" && id) {
        const s = this._getOrCreateThread(id);
        if (type === "provider-turn.updated") this._upsertTurn(s, p);
        else if (type === "provider-thread.updated") this._upsertProviderThread(s, p, true);
        else if (type === "turn-item.updated") this._upsertItem(s, p);
        else if (type === "thread.updated" && isObj(p)) this._applyThreadMeta(s, p);
      }
    } else if (f.kind === "text-delta" && (tid || this.activeThreadId))
      this._applyTextDelta(this._getOrCreateThread((tid || this.activeThreadId)!), f);
    else return false;
    return true;
  }
  private _msgs(raw: string, parsed?: T.RpcMessage[] | null): T.RpcMessage[] {
    // `null` means the host already classified this frame as irrelevant; only `undefined` parses.
    return parsed === undefined ? parseJsonMessages(raw) : (parsed ?? []);
  }
  handleOutboundMessage(raw: string, parsed?: T.RpcMessage[] | null): void {
    for (const m of this._msgs(raw, parsed)) {
      if (!isObj(m)) continue;
      if (m._tag === "Request" && m.id !== undefined) {
        const [tag, tid] = [str(m.tag), isObj(m.payload) ? str(m.payload.threadId) : null];
        if (!tid || !tag || !SUB_TAGS.has(tag)) continue;
        this.requestToThread.set(String(m.id), tid);
        if (
          tag !== "orchestration.getThreadProjection" &&
          (this.autoSwitchOnSubscribe || !this.activeThreadId)
        ) {
          this.activeThreadId = tid;
          this._emit();
        }
      } else if (m._tag === "Interrupt" && m.requestId !== undefined)
        this.requestToThread.delete(String(m.requestId));
    }
  }
  handleInboundMessage(raw: string, parsed?: T.RpcMessage[] | null): void {
    const msgs = this._msgs(raw, parsed);
    if (!msgs.length) return;
    let changed = false;
    this._batchDepth += 1;
    try {
      for (const m of msgs) {
        if (!isObj(m)) continue;
        const reqId = m.requestId !== undefined ? String(m.requestId) : null;
        const tid = reqId ? this.requestToThread.get(reqId) || null : null;
        if (m._tag === "Chunk" && Array.isArray(m.values)) {
          for (const v of m.values) if (this._ingestSubscribeFrame(tid, v)) changed = true;
        } else if (m._tag === "Exit") {
          const exit = isObj(m.exit) && m.exit._tag === "Success" ? m.exit.value : null;
          const val = isObj(exit) ? decodeCompactIds(exit) : null;
          const proj = isObj(val?.projection)
            ? val.projection
            : Array.isArray(val?.providerTurns)
              ? val
              : null;
          if (proj) {
            this._ingestProjection(tid, proj);
            changed = true;
          }
          if (reqId) this.requestToThread.delete(reqId);
        }
      }
    } finally {
      this._batchDepth -= 1;
      if (this._batchDepth === 0 && this._historyDirty) this._saveHistory();
      if (this._batchDepth === 0 && this._sessionIdsDirty) this._saveSessionIds();
    }
    if (changed) this._emit();
  }
  private _findHistory(tid: string | null, exactOnly: boolean): T.HistoryTurnEntry | null {
    let fallback: T.HistoryTurnEntry | null = null;
    for (let i = this.history.length - 1; i >= 0; i--) {
      const e = this.history[i];
      if (!e || historyEntryTps(e) <= 0 || e.outputTokens <= 0) continue;
      if (tid && e.threadId === tid) return e;
      if (!fallback) fallback = e;
    }
    return exactOnly ? null : fallback;
  }
  getTurnByMessageId(
    messageId: string,
    threadId: string | null = this.activeThreadId,
  ): T.TurnMetrics | null {
    if (typeof messageId !== "string" || !messageId) return null;
    const primary = this._thread(threadId);
    const resolve = (s: ThreadState): T.TurnMetrics | null | undefined => {
      const turnId = s.msgToTurn.get(messageId);
      if (!turnId) return undefined;
      const turn = s.turns.get(turnId);
      if (!turn || turn.promptDropped) return null;
      return this._getTurnMetrics(s, turn, this.now());
    };
    if (primary) {
      const hit = resolve(primary);
      if (hit !== undefined) return hit;
    }
    for (const s of this.threads.values()) {
      if (s === primary) continue;
      const hit = resolve(s);
      if (hit !== undefined) return hit;
    }
    return null;
  }
  getLatestHistoryTurn = (tid: string | null = this.activeThreadId): T.TurnMetrics | null => {
    const e = this._findHistory(tid || this.activeThreadId, false);
    return e ? buildTurnMetricsFromHistory(e) : null;
  };
  getSessionIdentity(
    threadId: string | null = this.activeThreadId,
  ): T.ThreadSessionIdentity | null {
    const tid = trimStr(threadId) || this.activeThreadId;
    if (!tid) return null;
    const s = this.threads.get(tid);
    if (s) {
      const pt = this._pickProviderThreadWithSession(s);
      if (pt?.sessionId) {
        return {
          threadId: tid,
          sessionId: pt.sessionId,
          driver: pt.driver,
          providerThreadId: pt.id,
          updatedAtMs: pt.upd ?? s.updatedAt,
        };
      }
    }
    return this.sessionIds.get(tid) ?? null;
  }
  getThreadSummary(threadId: string | null = this.activeThreadId): T.ThreadSummary {
    const tid = threadId || this.activeThreadId;
    const s = tid ? this.threads.get(tid) : null;
    const identity = this.getSessionIdentity(tid);
    if (!s) {
      const h = this._findHistory(tid, true);
      const t = h ? buildTurnMetricsFromHistory(h) : null;
      return {
        threadId: tid || null,
        title: "",
        model: t?.model ?? null,
        sessionId: identity?.sessionId ?? null,
        driver: identity?.driver ?? null,
        currentTurn: t,
        turns: t ? [t] : [],
        session: emptySessionMetrics(t ? 1 : 0),
      };
    }
    const now = this.now();
    if (s.cachedSummary?.v === s.version && (!s.runningIds.size || s.cachedSummary.now === now))
      return s.cachedSummary.val;
    const sorted = (s.sortedTurns ??= [...s.turns.values()].sort(
      (a, b) => a.ordinal - b.ordinal || a.firstSeen - b.firstSeen,
    ));
    const computed: T.TurnMetrics[] = [];
    let [runT, spdT, tokT]: Array<T.TurnMetrics | null> = [null, null, null];
    for (const t of sorted) {
      if (t.promptDropped) continue;
      const m = this._getTurnMetrics(s, t, now);
      computed.push(m);
      if (m.isRunning) runT = m;
      if (m.displayTps > 0) spdT = m;
      if (m.outputTokens > 0) tokT = m;
    }
    computed.reverse();
    let latest = spdT || tokT || computed[0] || null;
    const h = !runT && (!latest || latest.displayTps <= 0) && this._findHistory(s.threadId, true);
    if (h) latest = buildTurnMetricsFromHistory(h);
    if (s.cachedSession?.v !== s.version)
      s.cachedSession = { v: s.version, val: computeSessionMetrics(s, sorted) };
    const val: T.ThreadSummary = {
      threadId: s.threadId,
      title: s.title,
      model: formatModelName(runT?.rawModel || latest?.rawModel || s.model),
      sessionId: identity?.sessionId ?? null,
      driver: identity?.driver ?? null,
      currentTurn: runT || latest,
      turns: computed,
      session: s.cachedSession.val,
    };
    s.cachedSummary = { v: s.version, now, val };
    return val;
  }
  getModelLeaderboard(): T.ModelLeaderboardEntry[] {
    if (this._lbCache?.v === this.historyVersion) return this._lbCache.list;
    const byModel = new Map<string, T.ModelLeaderboardEntry>();
    for (const e of this.history) {
      const tps = historyEntryTps(e);
      if (!e?.model || tps <= 0) continue;
      const decoded = (fin(e.decodeMs) ?? 0) >= 150 && pos(e.decodeTps) !== null;
      const ms = decoded ? e.decodeMs! : e.genMs;
      const a = getOrSet(byModel, e.model, () => ({ model: e.model, ...EMPTY_LB }));
      a.turns += 1;
      a.totalTokens += e.outputTokens || 0;
      a.totalDecodeTokens += (decoded ? num(e.decodeTokens) : null) ?? (e.outputTokens || 0);
      a.totalGenMs += ms || 0;
      const ttft = fin(e.ttftMs);
      if (ttft !== null) [a.totalTtftMs, a.ttftCount] = [a.totalTtftMs + ttft, a.ttftCount + 1];
      a.peakTps = Math.max(a.peakTps, tps);
      a.lastSeenAtMs = Math.max(a.lastSeenAtMs, e.completedAtMs || 0);
    }
    const list = [...byModel.values()];
    for (const a of list) {
      a.avgTps = a.totalGenMs > 0 ? a.totalDecodeTokens / (a.totalGenMs / 1000) : 0;
      a.avgTtftMs = a.ttftCount > 0 ? a.totalTtftMs / a.ttftCount : null;
    }
    list.sort((a, b) => b.avgTps - a.avgTps);
    return (this._lbCache = { v: this.historyVersion, list }).list;
  }
}

export const tpsEngineApi: T.TpsEngineApi = {
  TpsStore,
  decodeCompactIds,
  estimateTokensFromText,
  sumMergedIntervals,
  formatModelName,
  formatDuration,
  formatTtft,
  formatTokens,
  formatTps,
};
if (typeof globalThis !== "undefined") globalThis.T3TpsEngine = tpsEngineApi;
