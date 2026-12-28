import { once } from "es-toolkit/function/once";
import { sumBy } from "es-toolkit/math/sumBy";
import * as rpc from "./rpc.ts";
import type * as T from "./types.ts";

const { isPlainObject: isObj, parseJsonMessages, rpcValues, safeCall, threadRequest } = rpc;
export const decodeCompactIds = rpc.decodeCompactIds;

const SAMPLE_MS = 250;
const STORAGE_KEY = "t3code-tps:model-history:v2";
const SESSION_KEY = "t3code-tps:session-ids:v1";
const MAX_HISTORY = 200;
const MAX_SESSIONS = 500;
const setOf = (s: string) => new Set(s.split(" "));
const ACTIVE = setOf("pending running in_progress started waiting");
const OUTPUT = setOf("assistant_message reasoning proposed_plan");
const THREAD_EVENTS = setOf(
  "thread.updated thread.created thread.metadata-updated thread.model-selection-updated thread.provider-switched",
);
const NON_TOOL_TYPES = setOf(
  "user_message assistant_message reasoning proposed_plan todo_list notification context_handoff system_notice checkpoint compaction handoff fork thread_created run_interrupt_request run_interrupt_result error approval_request user_input_request",
);
const HAS_CJK = /[\u3000-\uffef]/;
const CJK_RE = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/g;

const running = (s: string) => s === "running" || s === "pending";
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown) => (typeof v === "string" && v.length ? v : null);
const clean = (v: unknown) => str(v)?.trim() || null;
const obj = (v: unknown) => (isObj(v) ? v : null);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const sec = (ms: number) => Math.round(ms / 10) / 100;
const formatInteger = new Intl.NumberFormat().format;
const rate2 = (v: unknown) => Math.round((num(v) ?? 0) * 100) / 100;
const isPartial = (u: rpc.PlainObject | null) =>
  u?.usageStatus === "partial" || u?.usageStatus === "unavailable";
const eachRow = (list: unknown, fn: (row: rpc.PlainObject) => void) => {
  if (Array.isArray(list)) for (const r of list) if (isObj(r)) fn(r);
};

const ts = rpc.timestamp;
const ctxAt = (u: rpc.PlainObject | null) => ts(u?.updatedAt) ?? -1;

export function formatModelName(model?: string | null) {
  const name = str(model)?.trim() || "Unknown Model";
  return name.slice(name.lastIndexOf("/") + 1) || name;
}
export function estimateTokensFromText(text: string): number {
  if (typeof text !== "string" || !text.length) return 0;
  if (!HAS_CJK.test(text)) return text.length / 4;
  const cjk = text.match(CJK_RE)?.length ?? 0;
  return cjk / 1.5 + (text.length - cjk) / 4;
}
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0.0s";
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)}s`;
  ms = Math.max(ms, 60_000);
  return `${Math.floor(ms / 60_000)}m ${Math.floor((ms / 1000) % 60)}s`;
}
export function formatTtft(ms: number | null | undefined) {
  if (ms == null || num(ms) === null) return "—";
  return ms < 1000 ? `${Math.round(ms)}ms` : formatDuration(ms);
}
export function formatTokens(n: number) {
  if (!num(n)) return "0";
  if (n >= 999_500) return (n / 1_000_000).toFixed(1) + "m";
  if (n >= 10_000) return (n / 1000).toFixed(n >= 100_000 ? 0 : 1) + "k";
  return formatInteger(Math.round(n));
}
export const formatTps = (tps: number): string =>
  Number.isFinite(tps) && tps > 0 ? (tps >= 1000 ? tps.toFixed(0) : tps.toFixed(1)) : "0.0";

type Interval = [start: number, end: number];
function merge(intervals: Interval[]) {
  if (intervals.length < 2) return intervals;
  intervals.sort((a, b) => a[0] - b[0]);
  let last = 0;
  for (const pair of intervals) {
    if (pair[0] <= intervals[last][1]) intervals[last][1] = Math.max(intervals[last][1], pair[1]);
    else intervals[++last] = pair;
  }
  intervals.length = last + 1;
  return intervals;
}
const duration = (tools: Interval[]) => sumBy(tools, ([from, to]) => to - from);
export function sumMergedIntervals(intervals: T.TimeInterval[], start: number, end: number) {
  if (!Array.isArray(intervals) || !Number.isFinite(start + end)) return 0;
  const pairs: Interval[] = [];
  for (const { startMs, endMs } of intervals) {
    const from = Math.max(start, startMs);
    const to = Math.min(end, endMs);
    if (to > from && Number.isFinite(from + to)) pairs.push([from, to]);
  }
  return duration(merge(pairs));
}

function toolInput(type: string, r: rpc.PlainObject) {
  if (type === "file_change") return str(r.newStr) ?? str(r.diffStr) ?? str(r.fileName);
  if (type === "command_execution") return str(r.input);
  if (type === "file_search") return str(r.pattern);
  if (type === "subagent") return str(r.prompt);
  if (type === "web_search")
    return str(r.query) ?? (Array.isArray(r.patterns) ? r.patterns.filter(str).join(" ") : null);
  if (type !== "dynamic_tool" && type !== "dynamic_tool_call" && type !== "mcp_tool_call")
    return null;
  const d = r.input ?? r.arguments;
  return d && typeof d === "object"
    ? safeCall(() => JSON.stringify(d))
    : (str(d) ?? str(r.viewedImagePath));
}

class Item {
  owner: Turn | null = null;
  type = "";
  status = "";
  startedAt: number | null = null;
  completedAt: number | null = null;
  updatedAt: number | null = null;
  phase: string | null = null;
  isTool = false;
  nonExec = false;
  length = 0;
  tokens = 0;
}

type Sample = { time: number; tokens: number; item?: Item };
class Turn {
  id: string;
  threadId: string;
  model: string | null;
  providerThreadId: string | null = null;
  status = "";
  ordinal = 0;
  promptDropped = false;
  startedAt: number;
  updatedAt: number;
  completedAt: number | null = null;
  firstToken = Infinity;
  usage: rpc.PlainObject | null = null;
  live: rpc.PlainObject | null = null;
  exact = 0;
  estimate = 0;
  sampled = 0;
  items = new Set<Item>();
  reply: Item | null = null;
  marks: number[] = [];
  usageTimes: number[] = [];
  samples: Sample[] = [];
  head = 0;
  sum = 0;
  points: T.TpsSeriesPoint[] = [];
  lastTick = -Infinity;
  batch: { from: number; at: number; tokens: number } | null = null;
  peak = 0;
  facts: ReturnType<typeof timeline> | null = null;
  cached: T.TurnMetrics | null = null;
  measuredAt = 0;
  constructor(id: string, threadId: string, model: string | null, now: number) {
    this.id = id;
    this.threadId = threadId;
    this.model = model;
    this.startedAt = this.updatedAt = now;
  }
  tick(at: number, total = Math.round(Math.max(this.estimate, this.exact))) {
    const s = this.samples;
    if (!s.length) return;
    const pts = this.points;
    const last = pts.at(-1);
    const elapsedSec = (at - this.startedAt) / 1000;
    const prev = last ? this.startedAt + last.elapsedSec * 1000 : -Infinity;
    if (at < prev) return;
    this.lastTick = at;
    while (this.head < s.length && s[this.head].time <= at - 1000)
      this.sum -= s[this.head++].tokens;
    if (this.head === s.length) this.sum = 0;
    const tps = Math.round(this.sum * 10) / 10;
    if (tps > this.peak) this.peak = tps;
    if (last && at - prev < SAMPLE_MS) {
      pts[pts.length - 1] = { ...last, tps, cumulativeTokens: total };
      return;
    }
    if (last && at - prev > 1000) {
      const decay = (t: number) => {
        let sum = 0;
        for (let i = s.length - 1; i >= 0 && s[i].time > t - 1000; i--)
          if (s[i].time <= t) sum += s[i].tokens;
        pts.push({ ...last, elapsedSec: (t - this.startedAt) / 1000, tps: sum });
      };
      if (last.tps) decay(prev + 1000);
      if (tps && at - SAMPLE_MS > prev + (last.tps ? 1000 : 0)) decay(at - SAMPLE_MS);
    }
    pts.push({ elapsedSec, tps, cumulativeTokens: total, phase: "gen" });
    while (pts.length > 242 || pts[0].elapsedSec < elapsedSec - 60.25) pts.shift();
    if (this.head >= 64 && this.head * 2 >= s.length) {
      this.samples = s.slice(this.head);
      this.head = 0;
    }
  }
  add(tokens: number, time: number, now: number, item?: Item, first = time, snap = false) {
    if (tokens <= 0) return;
    const at = clamp(time, this.startedAt, Math.max(now, this.startedAt));
    const issued = clamp(first, this.startedAt, at);
    if (issued < this.firstToken) this.firstToken = issued;
    if (item) {
      item.tokens += tokens;
      this.estimate += tokens;
    }
    this.sampled = snap ? Math.max(this.estimate, this.exact) : this.sampled + tokens;
    this.cached = null;
    if (snap) return;
    const s = this.samples;
    const prev = s.at(-1);
    const last = prev?.time ?? -Infinity;
    const tMs = Math.max(at, last);
    if (item?.isTool) this.addArgs(tokens, issued, last);
    else {
      const marks = item ? this.marks : this.usageTimes;
      if (marks.at(-1) !== tMs) marks.push(tMs);
      if (marks.length > 8192 && (marks.length & 4095) === 1) {
        const keep = new Set([marks[0]]);
        for (const it of this.items)
          if (it.isTool && it.completedAt !== null) keep.add(firstAfter(marks, it.completedAt));
        const cut = marks.length - 4096;
        marks.splice(0, cut, ...marks.slice(0, cut).filter((t) => keep.has(t)));
      }
      if (s.length > this.head && prev?.time === tMs && prev.item === item) prev.tokens += tokens;
      else s.push({ time: tMs, tokens, item });
      this.sum += tokens;
    }
    this.tick(Math.max(tMs, this.lastTick));
  }
  private addArgs(tokens: number, at: number, last: number) {
    const b = this.batch;
    const s = this.samples;
    let from = last;
    if (b && last === b.at && Math.abs(at - last) <= 250) {
      from = b.from;
      tokens += b.tokens;
      at = Math.max(at, last);
      while (s.length && s.at(-1)!.time > from) s.pop();
      this.head = 0;
      this.sum = sumBy(s, (sample) => sample.tokens);
    } else {
      if (at <= last) return;
      const { tools, marks } = timeline(this, at, true);
      const start = tools.at(-1)?.[1] ?? this.startedAt;
      if (last < start)
        from = start + Math.min(steps(this, marks, tools, at).wait, (at - start) / 2);
    }
    this.batch = { from, at, tokens };
    const bound = (from - this.startedAt) / 1000;
    while (this.points.length && this.points.at(-1)!.elapsedSec > bound) this.points.pop();
    const n = Math.max(1, Math.round((at - from) / SAMPLE_MS));
    const total = Math.max(this.estimate, this.exact);
    const step = tokens / n;
    for (let i = Math.max(1, n - 246); i <= n; i++) {
      const time = from + ((at - from) * i) / n;
      s.push({ time, tokens: step });
      this.sum += step;
      this.tick(time, Math.round(total - tokens * (1 - i / n)));
    }
  }
}

function timeline(turn: Turn, end: number, doneOnly = false) {
  const live = running(turn.status);
  const t0 = turn.startedAt;
  const intervals: Interval[] = [];
  const marks: number[] = [];
  let first = Infinity,
    reply: Item | null = null,
    reasoningMs = 0,
    active = 0,
    uses = 0,
    stable = true;
  for (const it of turn.items) {
    const { type, startedAt: s } = it;
    const think = type === "reasoning";
    if (think && !it.length) continue;
    if ((s ?? 0) > end || (it.completedAt ?? 0) > end || (think && !it.completedAt)) stable = false;
    const out = OUTPUT.has(type);
    if (type === "assistant_message" && (!it.phase || it.phase === "final_answer")) {
      if (!reply || (it.phase === reply.phase ? (s ?? 0) >= (reply.startedAt ?? 0) : it.phase))
        reply = it;
    }
    if ((!live || it.length || it.tokens) && s !== null && s >= t0 && s <= end) {
      if (out || it.isTool) first = Math.min(first, s);
      if (out) marks.push(s);
      if (think) reasoningMs += Math.max(0, (it.completedAt ?? end) - s);
    }
    if (!it.isTool) continue;
    uses++;
    const wait = ACTIVE.has(it.status) && it.completedAt === null;
    if (wait && live) active++;
    if (doneOnly && (it.completedAt === null || it.completedAt > end)) continue;
    const from = Math.max(t0, s ?? it.updatedAt ?? Infinity);
    const to = Math.min(end, it.completedAt ?? (wait ? end : (it.updatedAt ?? 0)));
    if (to > from) intervals.push([from, to]);
  }
  if (!doneOnly) turn.reply = reply;
  if (marks.length > 1) marks.sort((a, b) => a - b);
  const tools = merge(intervals);
  const spans = tools.map(([a, b]) => ({ startSec: sec(a - t0), endSec: sec(b - t0) }));
  stable = stable && !active;
  return { first, reasoningMs, active, uses, marks, tools, spans, stable };
}

function firstAfter(times: number[], start: number) {
  let left = 0,
    right = times.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (times[mid] < start) left = mid + 1;
    else right = mid;
  }
  return times[left] ?? Infinity;
}

function steps(turn: Turn, marks: number[], tools: Interval[], end: number) {
  const waits: number[] = [];
  const blind: number[] = [];
  let start = turn.startedAt,
    decode = 0;
  const firstOutput = () => Math.min(firstAfter(marks, start), firstAfter(turn.marks, start));
  for (const [from, to] of tools) {
    const first = firstOutput();
    if (first < from) {
      waits.push(first - start);
      decode += from - first;
    } else if (from > start) blind.push(from - start);
    start = to;
  }
  const first = firstOutput();
  if (first <= end) {
    waits.push(first - start);
    decode += end - first;
  } else if (!running(turn.status)) decode += end - start;
  else decode += Math.max(0, end - firstAfter(turn.usageTimes, start));
  const wait = waits.sort((a, b) => a - b)[(waits.length - 1) >> 1] ?? 0;
  const blindMs = sumBy(blind, (gap) => gap);
  decode += wait ? sumBy(blind, (gap) => Math.max(0, gap - wait)) : blindMs;
  return { decode, wait, estimated: blindMs > 0 && blindMs >= decode * 0.1 };
}

function counts(u?: rpc.PlainObject | null, live?: rpc.PlainObject | null, output?: number) {
  const outputTokens = output ?? num(u?.outputTokens) ?? num(live?.outputTokens) ?? 0;
  const ex = u?.otherUsage;
  const otherTokens = isObj(ex)
    ? (num(ex.inputTokens) ?? 0) + (num(ex.outputTokens) ?? 0)
    : (num(u?.otherTokens) ?? 0);
  const inputTokens = num(u?.inputTokens) ?? num(live?.inputTokens);
  const cap = (v: number | null) => (v === null ? null : Math.min(inputTokens ?? Infinity, v));
  const cachedInputTokens = cap(num(u?.cachedInputTokens) ?? num(live?.cachedInputTokens));
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningTokens: num(u?.reasoningTokens) ?? num(live?.reasoningOutputTokens),
    otherTokens,
    cacheCreationTokens: cap(num(u?.cacheCreationTokens)),
    cacheHitRate:
      inputTokens && cachedInputTokens !== null ? cachedInputTokens / inputTokens : null,
    totalTokens: (inputTokens ?? 0) + outputTokens + otherTokens,
  };
}

function liveSeries(turn: Turn, tools: Interval[], end: number) {
  const points = turn.points.slice();
  const start = turn.startedAt;
  while (points.length && points.at(-1)!.elapsedSec > (end - start) / 1000) points.pop();
  let i = 0;
  for (const [from, to] of tools) {
    while (i < points.length && points[i].elapsedSec < sec(from - start)) i++;
    while (i < points.length && points[i].elapsedSec <= sec(to - start)) {
      points[i] = { ...points[i], phase: "tool" };
      i++;
    }
    if (i === points.length) break;
  }
  return points;
}

function historySeries(turn: T.TurnMetrics, tools: Interval[]): T.TpsSeriesPoint[] {
  const { wallMs: wall, ttftMs: ttft, startedAtMs: start, outputTokens: output } = turn;
  const pts: T.TpsSeriesPoint[] = [];
  const rate = Math.round(turn.displayTps * 10) / 10;
  const add = (t: number, tps: number, cumulativeTokens: number, tool = false) => {
    const elapsedSec = sec(t);
    if (pts.at(-1)?.elapsedSec === elapsedSec) pts.pop();
    pts.push({ elapsedSec, tps, cumulativeTokens, phase: tool ? "tool" : "gen" });
  };
  const first = ttft && ttft >= 200 && ttft <= 30000 ? ttft : 0;
  if (first) {
    add(0, 0, 0);
    add(first - 30, 0, 0);
  }
  add(first, rate, 0);
  const span = Math.max(1, wall - duration(tools));
  let excl = 0;
  for (const [from, to] of tools) {
    const cnt = Math.round(((from - start - excl) * output) / span);
    excl += to - from;
    if (to - from < SAMPLE_MS || to - start <= first) continue;
    const edge = Math.max(first, from - start);
    if (edge > pts.at(-1)!.elapsedSec * 1000 + 60) add(edge - 30, rate, cnt);
    add(edge, 0, cnt, true);
    if (to - start < wall) add(to - start, rate, cnt);
  }
  const wait = tools.at(-1)?.[1] === start + wall;
  add(wall, wait ? 0 : rate, output, wait);
  return pts;
}

type TokenSrc = "none" | "turnTokenUsage" | "tokenUsage" | "liveTokenUsage" | "textDeltaEstimate";
function outputOf(turn: Turn, live: boolean): [number, TokenSrc] {
  const exact = num(turn.usage?.outputTokens);
  if (exact !== null && (exact > 0 || turn.usage?.usageStatus === "complete"))
    return [exact, "turnTokenUsage"];
  if (turn.exact > 0 && (!live || turn.exact >= turn.estimate))
    return [turn.exact, live ? "liveTokenUsage" : "tokenUsage"];
  return [turn.estimate, turn.estimate ? "textDeltaEstimate" : "none"];
}

function metrics(turn: Turn, now: number): T.TurnMetrics {
  if (turn.cached && (!running(turn.status) || turn.measuredAt === now)) return turn.cached;
  turn.measuredAt = now;
  return (turn.cached = getMetrics(turn, now));
}

export function getMetrics(turn: Turn, now: number, hist?: T.HistoryTurnEntry) {
  const isRunning = running(turn.status);
  const { startedAt: start, usage, live, model } = turn;
  const end = Math.max(start, isRunning ? now : (turn.completedAt ?? turn.updatedAt));
  const wallMs = end - start;
  const facts = turn.facts ?? timeline(turn, end);
  if (isRunning && facts.stable) turn.facts = facts;
  const { reasoningMs, active, uses, marks, tools, spans: toolSpans } = facts;
  const [out, src] = outputOf(turn, isRunning);
  const tokenSource: TokenSrc = hist && !hist.isEstimated ? "turnTokenUsage" : src;
  const info = counts(hist ?? usage, live, Math.round(out));
  const vis = Math.min(marks[0] ?? Infinity, turn.marks[0] ?? Infinity);
  const timed = reasoningMs >= 250 || (isRunning && turn.usageTimes[0] < vis);
  const hidden = timed || tokenSource === "textDeltaEstimate" ? 0 : (info.reasoningTokens ?? 0);
  const first =
    hidden && !tools.length && Number.isFinite(vis) ? vis : Math.min(facts.first, turn.firstToken);
  const decoded = hist?.decodeTokens ?? Math.max(0, out - hidden);
  const delay = first === Infinity ? null : clamp(first, start, end) - start;
  const late = !isRunning && !Number.isFinite(turn.firstToken) && delay && delay > 30000;
  const ttftMs =
    late && (delay > wallMs / 2 || decoded > 0.8 * Math.max(1, wallMs - delay)) ? null : delay;
  const ttftPending = isRunning && ttftMs === null;
  const toolWaitMs = hist?.toolWaitMs ?? duration(tools);
  const toolExcluded = toolWaitMs > 0 && (wallMs - toolWaitMs >= 200 || wallMs < 200);
  const genMs = hist?.genMs ?? (toolExcluded ? wallMs - toolWaitMs : wallMs);
  const m = tools.length && ttftMs !== null && !hist ? steps(turn, marks, tools, end) : null;
  const decodeMs = hist ? hist.decodeMs : (m?.decode ?? (ttftMs === null ? null : wallMs - ttftMs));
  const rate = (ms: number) => (ms >= 150 ? (out * 1000) / ms : 0);
  const genTps = hist?.genTps ?? rate(genMs);
  const decodeTps =
    hist?.decodeTps ??
    (decodeMs !== null && (isRunning || decodeMs >= 150)
      ? (decoded * 1000) / Math.max(isRunning ? 1000 : 150, decodeMs)
      : 0);
  const displayTps = decoded > 0 ? decodeTps || genTps : 0;
  if (isRunning && turn.lastTick !== end) turn.tick(end);
  const modelName = formatModelName(model);
  const names: unknown[] = Array.isArray(usage?.models) ? usage.models : [];
  const raw = names.filter((x): x is string => !!clean(x));
  const models = raw.length ? [...new Set(raw.map(formatModelName))] : model ? [modelName] : [];
  const estimated = tokenSource === "textDeltaEstimate" || usage?.usageStatus === "partial";
  const sampled = wallMs >= 150 && turn.points.length;
  const tpsSeries = sampled ? liveSeries(turn, tools, end) : [];
  const result = {
    ...info,
    turnId: turn.id,
    threadId: turn.threadId,
    ordinal: turn.ordinal,
    status: turn.status,
    model: modelName,
    rawModel: model,
    models,
    isRunning,
    waitingOnTool: isRunning && active > 0,
    activeToolCount: active,
    toolUses: hist?.toolUses ?? uses,
    hasSubagents: Boolean(usage?.hasSubagents),
    isPartialUsage: isPartial(usage),
    isEstimated: hist?.isEstimated ?? estimated,
    tokenSource,
    decodeTokens: Math.round(decoded),
    isSpeedEstimated: hist?.isSpeedEstimated ?? (!!m?.estimated && decodeTps > 0),
    wallMs,
    genMs,
    decodeMs,
    toolWaitMs,
    toolExcluded,
    ttftMs,
    ttftPending,
    liveTtftMs: ttftPending ? wallMs : ttftMs,
    genTps,
    decodeTps,
    displayTps,
    wallTps: hist?.wallTps ?? rate(wallMs),
    sparkBars: null as number[] | null,
    rollingTps: isRunning ? turn.sum : 0,
    peakTps: turn.peak || displayTps,
    tpsSeries,
    toolSpans,
    startedAtMs: start,
    firstTokenAtMs: ttftMs === null ? null : start + ttftMs,
    completedAtMs: isRunning ? null : end,
  };
  if (!isRunning && !sampled && displayTps && wallMs >= 150)
    Object.defineProperty(result, "tpsSeries", { get: once(() => historySeries(result, tools)) });
  return result;
}

function restore(e: T.HistoryTurnEntry) {
  const start = Math.max(0, e.completedAtMs - e.wallMs);
  const turn = Object.assign(new Turn(e.turnId, e.threadId, e.model, start), {
    status: "completed",
    completedAt: e.completedAtMs,
    firstToken: e.ttftMs === null ? Infinity : start + e.ttftMs,
    [e.isEstimated ? "estimate" : "exact"]: e.outputTokens,
  });
  return getMetrics(turn, e.completedAtMs, e);
}

type Provider = {
  id: string;
  driver: string | null;
  context: rpc.PlainObject | null;
  updated: number | null;
  ordinal: number;
  sessionId: string | null;
};

class Ledger {
  exact = false;
  missing = false;
  partial = false;
  missingCache = false;
  inputTokens = 0;
  outputTokens = 0;
  cachedInputTokens = 0;
  cacheCreationTokens = 0;
  reasoningTokens = 0;
  otherTokens = 0;
  latest: rpc.PlainObject | null = null;
  add(turn: Turn, pid: string | null) {
    const { usage: u, live } = turn;
    if (isPartial(u)) this.partial = true;
    const ok =
      u && (num(u.inputTokens) !== null || num(u.outputTokens) !== null || isObj(u.otherUsage));
    if (ok) {
      const i = counts(u);
      this.exact = true;
      if (i.inputTokens && i.cachedInputTokens === null) this.missingCache = true;
      this.inputTokens += i.inputTokens ?? 0;
      this.outputTokens += i.outputTokens;
      this.cachedInputTokens += i.cachedInputTokens ?? 0;
      this.cacheCreationTokens += i.cacheCreationTokens ?? 0;
      this.reasoningTokens += Math.min(i.outputTokens, i.reasoningTokens ?? 0);
      this.otherTokens += i.otherTokens;
    } else if (!running(turn.status)) this.missing = true;
    if (live && (!pid || !turn.providerThreadId || turn.providerThreadId === pid))
      if (!this.latest || ctxAt(live) > ctxAt(this.latest)) this.latest = live;
  }
}

export function sessionMetrics(thread: Thread, settled: Ledger, size: number) {
  const cur = thread.provider;
  const pid = thread.activeProvider ?? cur?.id ?? null;
  const ledger = thread.active.size ? Object.assign(new Ledger(), settled) : settled;
  for (const t of thread.active) ledger.add(t, pid);
  const ctx = cur?.context;
  const { latest, exact, partial, missing } = ledger;
  const newer = latest && (!ctx || ctxAt(latest) > (cur.updated ?? -1));
  const primary = newer ? latest : ctx;
  const fallback = newer ? ctx : latest;
  let at = newer ? ts(latest.updatedAt) : (cur?.updated ?? null);
  let used = num(primary?.usedTokens) ?? num(fallback?.usedTokens);
  const max = num(primary?.maxTokens) || num(fallback?.maxTokens) || null;
  const automatic = primary?.compactsAutomatically ?? fallback?.compactsAutomatically;
  const auto =
    automatic === false
      ? null
      : num(primary?.autoCompactThreshold) || num(fallback?.autoCompactThreshold) || null;
  const compactFirst = auto !== null && (max === null || auto <= max);
  const limit = compactFirst ? auto : max;
  for (const [k, c] of thread.compactions)
    if ((!k || !pid || k === pid) && c.at > (at ?? -1)) {
      at = c.at;
      used = c.after;
    }
  const has = (r?: rpc.PlainObject | null) =>
    num(r?.inputTokens) !== null || num(r?.outputTokens) !== null;
  const fb = has(ctx) ? ctx : has(latest) ? latest : undefined;
  const usageSource: "turns" | "context" | "none" = exact ? "turns" : fb ? "context" : "none";
  const totals = exact ? counts({ ...ledger }) : counts(null, fb);
  const cost = obj(ctx?.cost);
  const amt = num(cost?.amount);
  const currency = clean(cost?.currency);
  return {
    turns: size,
    usageSource,
    isPartial: partial || (exact ? missing : !!fb),
    ...totals,
    cacheHitRate: ledger.missingCache ? null : totals.cacheHitRate,
    inputTokens: totals.inputTokens ?? 0,
    cachedInputTokens: totals.cachedInputTokens ?? 0,
    cacheCreationTokens: totals.cacheCreationTokens ?? 0,
    reasoningTokens: Math.min(totals.outputTokens, totals.reasoningTokens ?? 0),
    toolUses: num(ctx?.toolUses) ?? (thread.id ? thread.toolCount : null),
    durationMs: num(ctx?.durationMs),
    cost: amt !== null && currency ? { amount: amt, currency } : null,
    contextUsedTokens: used,
    contextMaxTokens: max,
    contextUsedPercent: max && used !== null ? Math.min(100, (used / max) * 100) : null,
    contextAutoCompactTokens: auto,
    contextBudget:
      limit !== null && used !== null
        ? { limit, remaining: Math.max(0, limit - used), compactFirst }
        : null,
    updatedAtMs: at,
  };
}

class Thread {
  id: string;
  title = "";
  model: string | null = null;
  activeProvider: string | null = null;
  providers = new Map<string, Provider>();
  compactions = new Map<string, { at: number; before: number | null; after: number }>();
  turns = new Map<string, Turn>();
  messages = new Map<string, Item>();
  active = new Set<Turn>();
  private activeRuns = new Set<string>();
  private fallbackWork = new Set<Turn | Item>();
  changed = new Set<Turn>();
  lastTurn: Turn | null = null;
  toolCount = 0;
  updated = 0;
  version = 0;
  readAt = 0;
  summary: T.ThreadSummary | null = null;
  session: T.SessionMetrics | null = null;
  view: ReturnType<Thread["layout"]> | null = null;
  constructor(id: string) {
    this.id = id;
  }
  replaceRuns(runs: unknown[]) {
    this.activeRuns.clear();
    this.fallbackWork.clear();
    eachRow(runs, (row) => this.updateRun(row));
  }
  // One run can span several provider turns with tools executing between them.
  updateRun(row: rpc.PlainObject) {
    const id = str(row.id);
    if (!id || !row.status) return;
    if (rpc.isActiveRun(row.status)) {
      this.activeRuns.add(id);
      this.fallbackWork.clear();
    } else this.activeRuns.delete(id);
  }
  get busy() {
    return this.activeRuns.size > 0 || this.fallbackWork.size > 0;
  }
  get current() {
    let latest: Turn | undefined;
    for (const t of this.active) if (!latest || latest.ordinal <= t.ordinal) latest = t;
    return latest;
  }
  get provider() {
    if (this.activeProvider) return this.providers.get(this.activeProvider);
    const compare = (a: Provider, b: Provider) =>
      b.ordinal - a.ordinal || (b.updated ?? 0) - (a.updated ?? 0);
    return [...this.providers.values()].sort(compare).at(0);
  }
  layout() {
    const ordered = [...this.turns.values()].filter((t) => t.status && !t.promptDropped);
    ordered.sort((a, b) => b.ordinal - a.ordinal || b.startedAt - a.startedAt);
    const ledger = new Ledger();
    const pid = this.activeProvider ?? this.provider?.id ?? null;
    const live: Turn[] = [];
    const recent: T.TurnMetrics[] = [];
    const rows = ordered.map((turn) => {
      if (this.active.has(turn)) {
        live.push(turn);
        return null;
      }
      ledger.add(turn, pid);
      const row = metrics(turn, turn.updatedAt);
      if (recent.length < 5 && turn.status === "completed") recent.push(row);
      return row;
    });
    return { rows, live, ledger, recent: recent.reverse() };
  }
  private touch(turn: Turn) {
    if (!this.active.has(turn) && turn.status) {
      this.changed.add(turn);
      this.view = null;
    }
    turn.cached = turn.facts = null;
    this.session = null;
  }
  private turn(id: string, now: number) {
    if (this.lastTurn?.id === id) return this.lastTurn;
    let t = this.turns.get(id);
    if (!t) this.turns.set(id, (t = new Turn(id, this.id, this.model, now)));
    return (this.lastTurn = t);
  }
  metadata(r: rpc.PlainObject) {
    if (typeof r.title === "string") this.title = r.title;
    this.model = str(obj(r.modelSelection)?.model) ?? this.model;
    if (typeof r.activeProviderThreadId === "string" || r.activeProviderThreadId === null)
      this.activeProvider = r.activeProviderThreadId;
    this.view = this.session = null;
  }
  updateProvider(r: rpc.PlainObject, now: number, snap = false, turn?: Turn) {
    const fallback = turn?.providerThreadId ?? this.activeProvider;
    const id = turn ? (fallback ?? `turn:${turn.id}`) : str(r.id);
    if (!id) return;
    const old = this.providers.get(id);
    const at = turn
      ? (turn.completedAt ?? turn.startedAt)
      : (ts(r.updatedAt) ?? (!snap && r.contextUsage ? now : null));
    const ref = r.nativeThreadRef;
    const nat = obj(ref);
    const sessionId =
      clean(nat?.nativeId ?? ref) ?? (ref === null ? null : (old?.sessionId ?? null));
    if (turn && old?.sessionId && (old.ordinal > turn.ordinal || old.sessionId === sessionId))
      return;
    this.providers.set(id, {
      id,
      sessionId,
      driver: clean(nat?.driver) ?? clean(r.driver) ?? old?.driver ?? null,
      context: r.contextUsage === undefined ? (old?.context ?? null) : obj(r.contextUsage),
      ordinal: num(r.lastRunOrdinal) ?? turn?.ordinal ?? old?.ordinal ?? 0,
      updated: at ?? old?.updated ?? null,
    });
    const blank =
      r.status === "not_loaded" &&
      (r.firstRunOrdinal ?? r.nativeThreadRef ?? r.providerSessionId) == null;
    if (!snap && !turn && !blank && r.status !== "archived" && r.status !== "closed")
      this.activeProvider = id;
    this.view = this.session = null;
  }
  updateTurn(r: rpc.PlainObject, now: number, snap = false) {
    const id = str(r.id);
    if (!id) return;
    const t = this.turn(id, now);
    const was = this.active.has(t);
    if (!t.status && this.fallbackWork.size)
      for (const item of t.items) this.fallbackWork.delete(item);
    const ord = num(r.ordinal) ?? t.ordinal;
    if (!was && t.status) this.changed.add(t);
    if (!was || ord !== t.ordinal) this.view = null;
    t.ordinal = ord;
    t.model = str(r.model) ?? t.model;
    t.providerThreadId = str(r.providerThreadId) ?? t.providerThreadId;
    t.startedAt = ts(r.startedAt) ?? t.startedAt;
    t.completedAt = ts(r.completedAt) ?? t.completedAt;
    t.updatedAt = now;
    t.status = str(r.status) ?? (t.status || "running");
    if (typeof r.promptDropped === "boolean" && t.promptDropped !== r.promptDropped) {
      for (const it of t.items) if (it.isTool) this.toolCount += r.promptDropped ? -1 : 1;
      t.promptDropped = r.promptDropped;
    }
    if (r.nativeThreadRef) this.updateProvider(r, now, snap, t);
    if (!t.promptDropped && running(t.status)) this.active.add(t);
    else this.active.delete(t);
    // Only infer activity from turns and tools without a run. Cancellation can
    // end a run before the provider sends a final turn or tool event.
    if (!this.activeRuns.size && !t.promptDropped && rpc.isActiveRun(t.status))
      this.fallbackWork.add(t);
    else this.fallbackWork.delete(t);
    t.usage = obj(r.turnTokenUsage) ?? t.usage;
    const u = obj(r.tokenUsage);
    const at = ts(u?.updatedAt);
    if (u && (at === null || at >= ctxAt(t.live))) {
      const last = num(t.live?.outputTokens) ?? 0;
      const cnt = num(u.outputTokens) ?? last;
      const next = cnt >= last || (at !== null && at !== ctxAt(t.live)) ? cnt : last;
      t.live = { ...t.live, ...u };
      if (next || num(u.outputTokens) !== null) t.live.outputTokens = next;
      if (next !== last) {
        t.exact += next >= last ? next - last : next;
        t.lastTick = -Infinity;
        if (snap) t.sampled = Math.max(t.sampled, t.exact);
        else if (this.active.has(t)) t.add(t.exact - t.sampled, at ?? now, now);
      }
    }
    if (was && !this.active.has(t))
      t.tick(t.completedAt ?? now, num(t.usage?.outputTokens) ?? undefined);
    this.touch(t);
  }
  private item(id: string | null, alias: string | null) {
    const p = id ? this.messages.get(id) : null;
    const m = alias ? this.messages.get(alias) : null;
    const it = p ?? m ?? new Item();
    if (m && p && p !== m && m.owner) {
      const turn = m.owner;
      if (!p.owner) this.bind(p, turn);
      if (p.owner === turn) {
        let overlap = Math.min(p.tokens, m.tokens);
        turn.estimate -= overlap;
        turn.sampled = Math.max(turn.exact, turn.sampled - overlap);
        // Deduct the later copies, preserving other messages in the same millisecond.
        for (let i = turn.samples.length - 1; overlap > 0 && i >= turn.head; i--) {
          const sample = turn.samples[i];
          if (sample.item !== p && sample.item !== m) continue;
          const remove = Math.min(overlap, sample.tokens);
          sample.tokens -= remove;
          turn.sum -= remove;
          overlap -= remove;
        }
        p.tokens = Math.max(p.tokens, m.tokens);
        p.length = Math.max(p.length, m.length);
        turn.lastTick = -Infinity;
        turn.items.delete(m);
        this.touch(turn);
      }
    }
    if (id && !p) this.messages.set(id, it);
    if (alias && m !== it) this.messages.set(alias, it);
    return it;
  }
  private bind(it: Item, turn: Turn) {
    if (it.owner === turn) return;
    if (it.owner) {
      it.owner.items.delete(it);
      this.touch(it.owner);
    }
    it.owner = turn;
    turn.items.add(it);
  }
  updateItem(raw: rpc.PlainObject, now: number, snap = false) {
    const r = obj(raw.item) ?? raw;
    const id = str(r.id);
    if (!id) return;
    const it = this.item(id, str(r.messageId) ?? str(r.planId));
    const counted = it.isTool && !it.owner?.promptDropped;
    it.phase = str(r.phase) ?? it.phase;
    it.type = str(r.type) ?? it.type;
    it.status = str(r.status) ?? it.status;
    it.startedAt = ts(r.startedAt) ?? it.startedAt;
    it.completedAt = ts(r.completedAt) ?? it.completedAt;
    it.updatedAt = ts(r.updatedAt) ?? it.updatedAt;
    if (r.toolNonExecutionKind !== undefined) it.nonExec = !!r.toolNonExecutionKind;
    it.isTool = !!it.type && !NON_TOOL_TYPES.has(it.type) && !it.nonExec;
    const start = it.startedAt ?? it.completedAt ?? it.updatedAt;
    const act = snap ? undefined : this.current;
    const tid = str(r.providerTurnId);
    const turn = tid
      ? this.turn(tid, now)
      : (it.owner ?? (act && (start ?? now) >= act.startedAt ? act : undefined));
    if (turn) this.bind(it, turn);
    if (
      !this.activeRuns.size &&
      !turn?.status &&
      it.isTool &&
      ACTIVE.has(it.status) &&
      it.completedAt === null
    )
      this.fallbackWork.add(it);
    else this.fallbackWork.delete(it);
    this.toolCount += Number(it.isTool && !turn?.promptDropped) - Number(counted);
    const at = it.updatedAt ?? it.completedAt ?? start ?? now;
    const after = num(r.afterTokenCount);
    if (it.type === "compaction" && it.status === "completed" && after !== null) {
      const k = str(r.providerThreadId) ?? turn?.providerThreadId ?? "";
      const time = it.completedAt ?? at;
      const previous = this.compactions.get(k);
      if (time >= (previous?.at ?? 0)) {
        const before = num(r.beforeTokenCount) ?? (previous?.at === time ? previous.before : null);
        this.compactions.set(k, { before, after, at: time });
      }
    }
    if (OUTPUT.has(it.type)) {
      const text = str(r.text) ?? str(r.markdown) ?? "";
      if (turn && this.active.has(turn) && text.length > it.length)
        turn.add(estimateTokensFromText(text.slice(it.length)), at, now, it, start ?? at, snap);
      if (text.length > it.length) it.length = text.length;
    } else if (turn && it.isTool && this.active.has(turn)) {
      const tokens = estimateTokensFromText(toolInput(it.type, r) ?? "");
      turn.add(tokens - it.tokens, at, now, it, start ?? at, snap);
    }
    if (turn) this.touch(turn);
    else this.session = null;
  }
  delta(r: rpc.PlainObject, now: number) {
    const chunk = str(r.chunk);
    if (!chunk || !this.active.size) return false;
    const id = str(r.id);
    const mirror = str(r.mirrorItemId);
    const previous = mirror && id && this.messages.get(id);
    const it = this.item(mirror ?? id, mirror ? id : null);
    const turn = it.owner ?? this.current;
    if (!turn || !this.active.has(turn)) return false;
    if (id || mirror) this.bind(it, turn);
    const off = num(r.offset) ?? it.length;
    if (off + chunk.length <= it.length) return !!previous && previous !== it;
    const slice = it.length > off ? chunk.slice(it.length - off) : chunk;
    if (!it.length && it.type) turn.facts = null;
    it.length = off + chunk.length;
    const at = ts(r.occurredAt) ?? ts(r.updatedAt) ?? now;
    turn.add(estimateTokensFromText(slice), at, now, it);
    this.updated = Math.max(this.updated, Math.min(now, at));
    return true;
  }
}

const emptySession = sessionMetrics(new Thread(""), new Ledger(), 0);
export function historyEntry(r: rpc.PlainObject) {
  const turnId = str(r.turnId),
    threadId = str(r.threadId),
    model = clean(r.model),
    completedAtMs = num(r.completedAtMs),
    genMs = num(r.genMs),
    genTps = rate2(r.genTps),
    decodeTps = rate2(r.decodeTps);
  if (!turnId || !threadId || !model || completedAtMs === null || !genMs) return null;
  if (!num(r.outputTokens) || r.decodeTokens === 0 || !(genTps || decodeTps)) return null;
  return {
    ...counts(r),
    turnId,
    threadId,
    model,
    completedAtMs,
    genMs,
    decodeTps,
    genTps,
    wallTps: rate2(r.wallTps),
    wallMs: num(r.wallMs) ?? genMs,
    toolWaitMs: num(r.toolWaitMs) ?? 0,
    toolUses: num(r.toolUses) ?? 0,
    ttftMs: num(r.ttftMs),
    decodeMs: num(r.decodeMs),
    decodeTokens: num(r.decodeTokens) ?? Number(r.outputTokens),
    isEstimated: r.isEstimated === true,
    isSpeedEstimated: r.isSpeedEstimated === true,
  };
}

function buildLeaderboard(history: T.HistoryTurnEntry[]) {
  const groups = Map.groupBy(history, (row) => row.model);
  return Array.from(groups, ([model, rows]) => {
    const decoded = (r: T.HistoryTurnEntry) => r.decodeTps > 0 && (r.decodeMs ?? 0) >= 150;
    const totalDecodeTokens = sumBy(rows, (r) => (decoded(r) ? r.decodeTokens : r.outputTokens));
    const totalGenMs = sumBy(rows, (r) => (decoded(r) ? r.decodeMs! : r.genMs));
    const totalTtftMs = sumBy(rows, (r) => r.ttftMs ?? 0);
    const ttftCount = rows.filter((r) => r.ttftMs !== null).length;
    return {
      model,
      turns: rows.length,
      totalTokens: sumBy(rows, (r) => r.outputTokens),
      totalDecodeTokens,
      totalGenMs,
      totalTtftMs,
      ttftCount,
      peakTps: Math.max(...rows.map((r) => r.decodeTps || r.genTps)),
      lastSeenAtMs: rows.at(-1)!.completedAtMs,
      avgTps: (totalDecodeTokens * 1000) / totalGenMs,
      avgTtftMs: ttftCount ? totalTtftMs / ttftCount : null,
    };
  }).sort((a, b) => b.avgTps - a.avgTps);
}

const byDate = (a: T.HistoryTurnEntry, b: T.HistoryTurnEntry) => a.completedAtMs - b.completedAtMs;
const hKey = (threadId: string, turnId: string) => `${threadId}\0${turnId}`;
const sameEntry = (a: T.HistoryTurnEntry, b: T.HistoryTurnEntry) => {
  for (const k in b)
    if (a[k as keyof T.HistoryTurnEntry] !== b[k as keyof T.HistoryTurnEntry]) return false;
  return true;
};

export class TpsStore {
  now: () => number;
  storage: T.StorageLike | null;
  autoSwitchOnSubscribe: boolean;
  threads = new Map<string, Thread>();
  requestToThread = new Map<string, string>();
  private conns = new WeakMap<object, Map<string, string>>();
  sessionIds = new Map<string, T.ThreadSessionIdentity>();
  activeThreadId: string | null = null;
  private dirty = new Set<Thread>();
  private events = rpc.channel<[]>();
  subscribe = this.events.on;
  history: T.HistoryTurnEntry[] = [];
  private historyMap = new Map<string, T.HistoryTurnEntry>();
  historyVersion = 0;
  private replyVersion = 0;
  private leaderboard: ReturnType<typeof buildLeaderboard> | null = null;

  constructor(opts: T.TpsStoreOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.storage = opts.storage ?? null;
    this.autoSwitchOnSubscribe = opts.autoSwitchOnSubscribe !== false;
    const read = (k: string) => {
      const p: unknown = safeCall(() => JSON.parse(this.storage?.getItem(k) || "[]"));
      return Array.isArray(p) ? p.filter(isObj) : [];
    };
    const valid = read(STORAGE_KEY)
      .map(historyEntry)
      .filter((e) => e !== null);
    const loaded = valid.sort(byDate).slice(-MAX_HISTORY);
    for (const e of loaded) this.historyMap.set(hKey(e.threadId, e.turnId), e);
    this.history = [...this.historyMap.values()].sort(byDate);
    for (const r of read(SESSION_KEY).slice(0, MAX_SESSIONS)) {
      const threadId = clean(r.threadId),
        sessionId = clean(r.sessionId);
      if (!threadId || !sessionId) continue;
      const driver = clean(r.driver),
        providerThreadId = clean(r.providerThreadId);
      const updatedAtMs = num(r.updatedAtMs) ?? 0;
      this.sessionIds.set(threadId, { threadId, sessionId, driver, providerThreadId, updatedAtMs });
    }
  }
  private requests(conn?: object) {
    if (!conn) return this.requestToThread;
    let map = this.conns.get(conn);
    if (!map) this.conns.set(conn, (map = new Map()));
    return map;
  }
  private save = (k: string, d: unknown) =>
    safeCall(() => this.storage?.setItem(k, JSON.stringify(d)));
  private thread(id?: string | null) {
    return this.threads.get(id || this.activeThreadId || "");
  }
  getHistoryVersion = () => this.historyVersion;
  getReplyVersion = () => this.replyVersion;
  getThreadVersion = (id?: string | null) => this.thread(id)?.version ?? 0;
  hasActiveTurn = (id?: string | null) => !!this.thread(id)?.active.size;
  setActiveThreadId(id: string | null) {
    if (!id || this.activeThreadId === id) return;
    this.activeThreadId = id;
    this.events.emit();
  }
  private saveHistory() {
    this.history = [...this.historyMap.values()].sort(byDate).slice(-MAX_HISTORY);
    if (this.history.length !== this.historyMap.size)
      this.historyMap = new Map(this.history.map((r) => [hKey(r.threadId, r.turnId), r]));
    this.historyVersion++;
    this.leaderboard = null;
    this.save(STORAGE_KEY, this.history);
  }
  clearHistory() {
    this.historyMap.clear();
    this.saveHistory();
    for (const t of this.threads.values()) t.summary = null;
    this.events.emit();
  }
  private record(turn: Turn, now: number, cutoff: number) {
    const key = hKey(turn.threadId, turn.id);
    const old = this.historyMap.get(key);
    if (!old && (turn.completedAt ?? turn.updatedAt) <= cutoff) return false;
    const val = !turn.promptDropped && !running(turn.status) && historyEntry(metrics(turn, now));
    if (!val) return this.historyMap.delete(key);
    if (old && sameEntry(old, val)) return false;
    this.historyMap.set(key, val);
    return true;
  }
  private syncIdentity(thread: Thread) {
    const { provider: p, id } = thread;
    const prev = this.sessionIds.get(id);
    if (!p?.sessionId) {
      const ch = thread.activeProvider && thread.activeProvider !== prev?.providerThreadId;
      return ch || p ? this.sessionIds.delete(id) : false;
    }
    const { id: providerThreadId, sessionId, driver } = p;
    const same = prev?.providerThreadId === providerThreadId && prev.sessionId === sessionId;
    if (same && prev.driver === driver) return false;
    const updatedAtMs = p.updated ?? thread.updated;
    this.sessionIds.set(id, { threadId: id, providerThreadId, sessionId, driver, updatedAtMs });
    return true;
  }
  getSessionIdentity = (id?: string | null) =>
    this.sessionIds.get(clean(id) ?? this.activeThreadId ?? "") ?? null;
  handleOutboundMessage(raw: string, parsed?: T.RpcMessage[] | null, conn?: object) {
    if (parsed === null) return;
    const reqs = this.requests(conn);
    for (const m of parsed ?? parseJsonMessages(raw)) {
      if (m._tag === "Interrupt") reqs.delete(String(m.requestId));
      const id = threadRequest(m);
      if (!id || m.id == null) continue;
      reqs.set(String(m.id), id);
      const sel = this.autoSwitchOnSubscribe || !this.activeThreadId;
      if (sel && m.tag !== "orchestration.getThreadProjection") this.setActiveThreadId(id);
    }
  }
  private applyProjection(thread: Thread, projection: T.RpcMessage, now: number) {
    thread.updated = ts(projection.updatedAt) ?? now;
    const meta = obj(projection.thread);
    if (meta) thread.metadata(meta);
    if (Array.isArray(projection.runs)) thread.replaceRuns(projection.runs);
    eachRow(projection.providerThreads, (r) => thread.updateProvider(r, now, true));
    eachRow(projection.providerTurns, (r) => thread.updateTurn(r, now, true));
    eachRow(projection.turnItems, (r) => thread.updateItem(r, now, true));
    eachRow(projection.visibleTurnItems, (r) => thread.updateItem(r, now, true));
  }
  hydrateProjection(projection: T.RpcMessage) {
    const id = str(obj(projection.thread)?.id);
    if (!id) return;
    const thread = this.threads.get(id) ?? new Thread(id);
    const now = this.now();
    this.applyProjection(thread, projection, now);
    this.threads.set(id, thread);
    thread.version++;
    this.dirty.add(thread);
    this.flush(now);
  }
  handleInboundMessage(raw: string, parsed?: T.RpcMessage[] | null, conn?: object) {
    if (parsed === null) return;
    const reqs = this.requests(conn),
      now = this.now();
    for (const msg of parsed ?? parseJsonMessages(raw)) {
      const key = msg.requestId == null ? null : String(msg.requestId),
        req = key === null ? null : reqs.get(key),
        exit = msg._tag === "Exit";
      if (exit && key !== null) reqs.delete(key);
      for (const v of rpcValues(msg)) {
        if (!isObj(v)) continue;
        if (v.ids) decodeCompactIds(v);
        const direct =
          exit &&
          (Array.isArray(v.providerTurns) ||
            Array.isArray(v.providerThreads) ||
            Array.isArray(v.runs));
        const proj = obj(v.projection) ?? (direct ? v : null);
        const meta = obj(proj?.thread),
          ev = obj(v.event),
          row = obj(ev?.payload);
        const fb = str(v.threadId) ?? (key === null ? this.activeThreadId : null);
        const id = str(meta?.id) ?? req ?? str(ev?.threadId) ?? str(row?.threadId) ?? fb;
        if (!id) continue;
        const existing = this.threads.get(id);
        const t = existing ?? new Thread(id);
        if (proj) {
          this.applyProjection(t, proj, now);
          this.activeThreadId ??= id;
        } else if (v.kind === "text-delta") {
          if (!t.delta(v, now)) continue;
        } else if (row && ev) {
          t.updated = ts(ev.occurredAt) ?? now;
          const type = ev.type;
          if (type === "run.created" || type === "run.updated") t.updateRun(row);
          else if (type === "provider-turn.updated") t.updateTurn(row, now);
          else if (type === "turn-item.updated") t.updateItem(row, now);
          else if (type === "provider-thread.updated") t.updateProvider(row, now);
          else if (typeof type === "string" && THREAD_EVENTS.has(type)) t.metadata(row);
          else continue;
        } else continue;
        if (!existing) this.threads.set(id, t);
        t.version++;
        this.dirty.add(t);
      }
    }
    this.flush(now);
  }
  private flush(now: number) {
    if (!this.dirty.size) return;
    let saveTurns = false,
      saveIds = false;
    const cutoff = this.history.length >= MAX_HISTORY ? this.history[0].completedAtMs : -1;
    for (const t of this.dirty) {
      t.summary = null;
      if (!t.view && this.syncIdentity(t)) saveIds = true;
      if (!t.changed.size) continue;
      this.replyVersion++;
      for (const turn of t.changed) if (this.record(turn, now, cutoff)) saveTurns = true;
      t.changed.clear();
    }
    this.dirty.clear();
    if (saveTurns) this.saveHistory();
    if (saveIds) {
      const ids = [...this.sessionIds.values()]
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        .slice(0, MAX_SESSIONS);
      if (ids.length < this.sessionIds.size)
        this.sessionIds = new Map(ids.map((r) => [r.threadId, r]));
      this.save(SESSION_KEY, ids);
    }
    this.events.emit();
  }
  getTurnByMessageId(msg: string, id?: string | null, finalOnly = false) {
    if (!msg) return null;
    let it = this.thread(id)?.messages.get(msg);
    if (!it && !finalOnly)
      for (const t of this.threads.values()) if ((it = t.messages.get(msg))) break;
    const turn = it?.owner;
    if (!turn?.status || turn.promptDropped) return null;
    const res = metrics(turn, this.now());
    return finalOnly && it?.type === "assistant_message" && turn.reply !== it ? null : res;
  }
  getLatestHistoryTurn = (id?: string | null, exact = false) => {
    const latest = this.history.findLast((r) => r.threadId === (id || this.activeThreadId));
    const entry = latest ?? (exact ? undefined : this.history.at(-1));
    return entry ? restore(entry) : null;
  };
  getThreadSummary(id?: string | null): T.ThreadSummary {
    const thread = this.thread(id);
    const now = this.now();
    if (thread?.summary && (!thread.active.size || thread.readAt === now)) return thread.summary;
    const threadId = id || this.activeThreadId;
    const identity = this.getSessionIdentity(threadId);
    const view = thread && (thread.view ??= thread.layout());
    const rows = view?.rows ?? [];
    const live = view?.live.map((turn) => metrics(turn, now)) ?? [];
    const currentTurn =
      live[0] ??
      rows.find((r) => r?.displayTps) ??
      this.getLatestHistoryTurn(threadId, true) ??
      rows.find((r) => r?.outputTokens) ??
      rows[0] ??
      null;
    if (!view && currentTurn) rows.push(currentTurn);
    const size = rows.length;
    if (thread && view) thread.session ??= sessionMetrics(thread, view.ledger, size);
    const session = thread?.session ?? { ...emptySession, turns: size };
    let snapshot: T.TurnMetrics[] | undefined;
    const stamp = thread && size > 0 && session.updatedAtMs === null;
    const summary: T.ThreadSummary = {
      threadId,
      title: thread?.title ?? "",
      currentTurn,
      recentCompletedTurns: view?.recent ?? [],
      get turns() {
        let next = 0;
        return (snapshot ??= rows.map((row) => row ?? live[next++]));
      },
      model: thread
        ? formatModelName(currentTurn?.rawModel || thread.model)
        : (currentTurn?.model ?? null),
      sessionId: identity?.sessionId ?? null,
      driver: identity?.driver ?? null,
      session: stamp ? { ...session, updatedAtMs: thread.updated } : session,
    };
    if (thread) {
      thread.readAt = now;
      thread.summary = summary;
    }
    return summary;
  }
  getModelLeaderboard = () => (this.leaderboard ??= buildLeaderboard(this.history));
}

export const tpsEngineApi = {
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
globalThis.T3TpsEngine = tpsEngineApi;
