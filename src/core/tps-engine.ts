import { isPlainObject as isObj, safeCall } from "./common.ts";
import { TpsSeries, type Interval } from "./tps-series.ts";
import type { RetainedCurve, SpeedHistory, SpeedRecord } from "./tps-history.ts";

export type Row = Record<string, unknown>;
const running = (status: string) =>
  ["running", "pending", "waiting", "in_progress", "started"].includes(status);
const OUTPUT = new Set(["assistant_message", "reasoning", "proposed_plan"]);
const NON_TOOL_TYPES = new Set(
  "user_message assistant_message reasoning proposed_plan todo_list notification context_handoff system_notice checkpoint compaction handoff fork thread_created run_interrupt_request run_interrupt_result error approval_request user_input_request".split(
    " ",
  ),
);
const HAS_CJK = /[\u3000-\uffef]/;
const CJK_RE = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/g;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown) => (typeof v === "string" && v.length ? v : null);
const clean = (v: unknown) => str(v)?.trim() || null;
const obj = (v: unknown) => (isObj(v) ? v : null);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

const formatInteger = new Intl.NumberFormat().format;

const isPartial = (u: Row | null) =>
  u?.usageStatus === "partial" || u?.usageStatus === "unavailable";

// T3 decodes dates in an open chat to Effect DateTime values.
function ts(input: unknown) {
  const v = isObj(input) ? (input.epochMilliseconds ?? input.epochMillis) : input;
  const ms = typeof v === "string" ? Date.parse(v) : v;
  return typeof ms === "number" && ms >= 0 && ms <= 8.64e15 ? ms : null;
}
const ctxAt = (u: Row | null) => ts(u?.updatedAt) ?? -1;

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

const duration = (tools: Interval[]) => tools.reduce((sum, [from, to]) => sum + to - from, 0);
function toolInput(type: string, r: Row) {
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
  length = 0;
  tokens = 0;
}

// A meter belongs to one open chat. Store counts and timings for the displayed turns.
class Turn {
  readonly items = new Set<Item>();
  reply: Item | null = null;
  id: string;
  status = "";
  ordinal = 0;
  model: string | null = null;
  providerThreadId: string | null = null;
  startedAt = 0;
  completedAt: number | null = null;
  updatedAt = 0;
  usage: Row | null = null;
  live: Row | null = null;
  exact = 0;
  estimate = 0;
  firstToken = Infinity;
  usageTimes: number[] = [];
  stepStarts: number[] = [];
  series?: TpsSeries;
  pendingTextAt?: number;
  pendingArgs?: { tokens: number; end: number };
  measuredAt = -1;
  cached: TurnMetrics | null = null;

  constructor(id: string) {
    this.id = id;
  }
  update(row: Row, now: number) {
    this.status = str(row.status) ?? "";
    this.ordinal = num(row.ordinal) ?? 0;
    this.model = str(row.model);
    this.providerThreadId = str(row.providerThreadId);
    this.completedAt = ts(row.completedAt);
    this.startedAt = ts(row.startedAt) ?? this.completedAt ?? now;
    this.updatedAt = ts(row.updatedAt) ?? now;
    this.usage = obj(row.turnTokenUsage);
    const live = obj(row.tokenUsage);
    const at = ts(live?.updatedAt);
    if (live && (at === null || at >= ctxAt(this.live))) {
      const previous = num(this.live?.outputTokens) ?? 0;
      const value = num(live.outputTokens) ?? previous;
      // Providers may restart the output counter at a tool boundary.
      const next = value >= previous || (at !== null && at !== ctxAt(this.live)) ? value : previous;
      this.live = { ...this.live, ...live, outputTokens: next };
      if (next !== previous) {
        this.exact += next >= previous ? next - previous : next;
        const time = at ?? now;
        if (running(this.status) && time >= this.startedAt && time <= now) {
          this.firstToken = Math.min(this.firstToken, time);
          if (this.usageTimes.at(-1) !== time) this.usageTimes.push(time);
        }
      }
    }
    this.cached = null;
  }

  updateItem(row: Row, item: Item, now: number) {
    item.type = str(row.type) ?? "";
    item.status = str(row.status) ?? "";
    item.phase = str(row.phase);
    item.startedAt = ts(row.startedAt);
    item.completedAt = ts(row.completedAt);
    item.updatedAt = ts(row.updatedAt);
    item.isTool = !!item.type && !NON_TOOL_TYPES.has(item.type) && !row.toolNonExecutionKind;
    const output = OUTPUT.has(item.type);
    if (output || item.isTool) {
      const needEstimate = running(this.status) || num(this.usage?.outputTokens) === null;
      const body = output
        ? (str(row.text) ?? str(row.markdown) ?? "")
        : needEstimate
          ? (toolInput(item.type, row) ?? "")
          : "";
      if (body.length !== item.length) {
        const amount = !needEstimate
          ? 0
          : body.length > item.length
            ? item.tokens + estimateTokensFromText(body.slice(item.length))
            : estimateTokensFromText(body);
        const delta = amount - item.tokens;
        this.estimate += delta;
        if (this.series && delta > 0 && running(this.status)) {
          if (item.isTool) {
            const end = Math.min(item.startedAt ?? item.updatedAt ?? now, now);
            this.pendingArgs = { tokens: (this.pendingArgs?.tokens ?? 0) + delta, end };
          } else {
            this.pendingTextAt = clamp(item.updatedAt ?? now, this.startedAt, now);
          }
        }
        item.tokens = amount;
        item.length = body.length;
      }
    }
    this.items.add(item);
    this.cached = null;
  }

  private rememberStep(time: number) {
    const last = this.stepStarts.at(-1);
    if (last === undefined) {
      this.stepStarts.push(time);
      return;
    }
    for (const item of this.items) {
      if (!item.isTool || item.completedAt === null) continue;
      if (item.completedAt > last && item.completedAt <= time) {
        this.stepStarts.push(time);
        return;
      }
    }
  }

  private get sampleTotal() {
    return Math.max(this.estimate, this.exact, num(this.usage?.outputTokens) ?? 0);
  }

  restoreCurve(curve: RetainedCurve, now: number) {
    this.series = curve.series;
    this.series.resume(now, this.sampleTotal);
    this.stepStarts = curve.stepStarts;
    this.firstToken = Math.min(this.firstToken, curve.firstToken);
    this.usageTimes = curve.usageTimes.concat(
      this.usageTimes.filter((t) => t > (curve.usageTimes.at(-1) ?? -1)),
    );
    this.cached = null;
  }

  sample(now: number, initial: boolean) {
    const total = this.sampleTotal;
    // The first projection may already contain minutes of text. Only new
    // deltas belong to the one-second rate.
    this.series ??= new TpsSeries(this.startedAt, initial ? total : 0);
    // T3 can append to the same message and finish a tool in one projection,
    // in either order. Measure the step only once both items have landed.
    if (this.pendingTextAt !== undefined) {
      this.rememberStep(this.pendingTextAt);
      this.pendingTextAt = undefined;
    }
    let args;
    if (this.pendingArgs) {
      const { tokens, end } = this.pendingArgs;
      const { marks, tools } = timeline(this, end);
      const previous = tools.at(-1)?.[1] ?? this.startedAt;
      const wait = steps(this, marks, tools, end).wait;
      const from = previous + Math.min(wait, (end - previous) / 2);
      args = { tokens, from, end };
      this.pendingArgs = undefined;
    }
    this.series.observe(total, Math.max(this.startedAt, now), args);
  }
}

function timeline(turn: Turn, end: number) {
  const live = running(turn.status);
  const t0 = turn.startedAt;
  const intervals: Interval[] = [];
  const marks: number[] = [];
  let first = Infinity,
    reply: Item | null = null,
    reasoningMs = 0,
    active = 0,
    uses = 0;
  for (const it of turn.items) {
    const { type, startedAt: s } = it;
    const think = type === "reasoning";
    if (think && !it.length) continue;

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
    const wait = running(it.status) && it.completedAt === null;
    if (wait && live) active++;

    const from = Math.max(t0, s ?? it.updatedAt ?? Infinity);
    const to = Math.min(end, it.completedAt ?? (wait ? end : (it.updatedAt ?? 0)));
    if (to > from) intervals.push([from, to]);
  }
  turn.reply = reply;
  if (marks.length > 1) marks.sort((a, b) => a - b);
  const tools = merge(intervals);
  return { first, reasoningMs, active, uses, marks, tools };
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
  const firstOutput = () => Math.min(firstAfter(marks, start), firstAfter(turn.stepStarts, start));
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
  const blindMs = blind.reduce((n, gap) => n + gap, 0);
  decode += wait ? blind.reduce((n, gap) => n + Math.max(0, gap - wait), 0) : blindMs;
  return { decode, wait, estimated: blindMs > 0 && blindMs >= decode * 0.1 };
}

function counts(u?: Row | null, live?: Row | null, output?: number) {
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

type TokenSrc = "none" | "turnTokenUsage" | "tokenUsage" | "liveTokenUsage" | "textDeltaEstimate";
function outputOf(turn: Turn, live: boolean): [number, TokenSrc] {
  const exact = num(turn.usage?.outputTokens);
  if (exact !== null && (exact > 0 || turn.usage?.usageStatus === "complete"))
    return [exact, "turnTokenUsage"];
  if (turn.exact > 0 && (!live || turn.exact >= turn.estimate))
    return [turn.exact, live ? "liveTokenUsage" : "tokenUsage"];
  return [turn.estimate, turn.estimate ? "textDeltaEstimate" : "none"];
}

function getMetrics(turn: Turn, now: number) {
  const isRunning = running(turn.status);
  const { startedAt: start, usage, live, model } = turn;
  const end = Math.max(start, isRunning ? now : (turn.completedAt ?? turn.updatedAt));
  const wallMs = end - start;
  const facts = timeline(turn, end);

  const { reasoningMs, active, uses, marks, tools } = facts;
  const [out, tokenSource] = outputOf(turn, isRunning);

  const info = counts(usage, live, Math.round(out));
  const vis = Math.min(marks[0] ?? Infinity, turn.stepStarts[0] ?? Infinity);
  const timed = reasoningMs >= 250 || (isRunning && turn.usageTimes[0] < vis);
  const hidden = timed || tokenSource === "textDeltaEstimate" ? 0 : (info.reasoningTokens ?? 0);
  const first =
    hidden && !tools.length && Number.isFinite(vis)
      ? vis
      : Math.min(facts.first, turn.firstToken, vis);
  const decoded = Math.max(0, out - hidden);
  const delay = first === Infinity ? null : clamp(first, start, end) - start;
  const late = !isRunning && !Number.isFinite(turn.firstToken) && delay && delay > 30000;
  const ttftMs =
    late && (delay > wallMs / 2 || decoded > 0.8 * Math.max(1, wallMs - delay)) ? null : delay;
  const ttftPending = isRunning && ttftMs === null;
  const toolWaitMs = duration(tools);
  const toolExcluded = toolWaitMs > 0 && (wallMs - toolWaitMs >= 200 || wallMs < 200);
  const genMs = toolExcluded ? wallMs - toolWaitMs : wallMs;
  const m = tools.length && ttftMs !== null ? steps(turn, marks, tools, end) : null;
  const decodeMs = m?.decode ?? (ttftMs === null ? null : wallMs - ttftMs);
  const rate = (ms: number) => (ms >= 150 ? (out * 1000) / ms : 0);
  const genTps = rate(genMs);
  const decodeTps =
    decodeMs !== null && (isRunning || decodeMs >= 150)
      ? (decoded * 1000) / Math.max(isRunning ? 1000 : 150, decodeMs)
      : 0;
  const displayTps = decoded > 0 ? decodeTps || genTps : 0;

  const modelName = formatModelName(model);
  const names: unknown[] = Array.isArray(usage?.models) ? usage.models : [];
  const raw = names.filter((x): x is string => !!clean(x));
  const models = raw.length ? [...new Set(raw.map(formatModelName))] : model ? [modelName] : [];
  const estimated = tokenSource === "textDeltaEstimate" || usage?.usageStatus === "partial";
  turn.series?.tick(end, out);

  return {
    ...info,
    turnId: turn.id,
    model: model ? modelName : (models[0] ?? modelName),
    completedAtMs: isRunning ? null : turn.completedAt,
    ordinal: turn.ordinal,
    models,
    status: turn.status,
    isRunning,
    waitingOnTool: isRunning && active > 0,
    toolUses: uses,
    hasSubagents: usage?.hasSubagents === true,
    isPartialUsage: isPartial(usage),
    isEstimated: estimated,
    tokenSource,
    decodeTokens: Math.round(decoded),
    isSpeedEstimated: (!!m?.estimated && decodeTps > 0) || (!decodeTps && displayTps > 0),
    wallMs,
    genMs,
    decodeMs,
    toolWaitMs,
    ttftMs,
    ttftPending,
    liveTtftMs: ttftPending ? wallMs : ttftMs,
    genTps,
    decodeTps,
    displayTps,
    rollingTps: isRunning ? (turn.series?.rate ?? 0) : 0,
    peakTps: turn.series?.peak || displayTps,
    tpsSeries: turn.series?.snapshot(tools, end) ?? [],
    toolSpans: tools.map(([from, to]) => ({
      startSec: (from - start) / 1000,
      endSec: (to - start) / 1000,
    })),
  };
}
export type TurnMetrics = ReturnType<typeof getMetrics>;
function metrics(turn: Turn, now: number) {
  if (turn.cached && (!running(turn.status) || turn.measuredAt === now)) return turn.cached;
  turn.measuredAt = now;
  return (turn.cached = getMetrics(turn, now));
}

function restoreSpeed(saved: SpeedRecord): TurnMetrics {
  const turn = new Turn(saved.turnId);
  turn.model = saved.model;
  turn.status = "completed";
  turn.startedAt = saved.completedAtMs - saved.wallMs;
  turn.completedAt = saved.completedAtMs;
  turn.exact = saved.outputTokens;
  const decodeTps = saved.decodeMs ? (saved.decodeTokens * 1000) / saved.decodeMs : 0;
  const genTps = (saved.outputTokens * 1000) / saved.genMs;
  return {
    ...getMetrics(turn, saved.completedAtMs),
    ...saved,
    genTps,
    decodeTps,
    displayTps: decodeTps || genTps,
    peakTps: decodeTps || genTps,
  };
}
function rows(raw: unknown): Row[] {
  return Array.isArray(raw) ? raw.filter(isObj) : [];
}
function* turnItems(projection: Row) {
  const seen = new Set<string>();
  for (const list of [projection.turnItems, projection.visibleTurnItems]) {
    for (const wrapper of rows(list)) {
      const item = obj(wrapper.item) ?? wrapper;
      const id = str(item.id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      yield item;
    }
  }
}

type Totals = ReturnType<typeof counts>;
function emptyTotals() {
  return {
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
    otherTokens: 0,
    missingCache: false,
    partial: false,
  };
}
function accumulate(sum: ReturnType<typeof emptyTotals>, info: Totals) {
  sum.turns++;
  sum.inputTokens += info.inputTokens ?? 0;
  sum.outputTokens += info.outputTokens;
  sum.cachedInputTokens += info.cachedInputTokens ?? 0;
  sum.cacheCreationTokens += info.cacheCreationTokens ?? 0;
  sum.reasoningTokens += Math.min(info.outputTokens, info.reasoningTokens ?? 0);
  sum.otherTokens += info.otherTokens;
  if (info.inputTokens && info.cachedInputTokens === null) sum.missingCache = true;
}

// Older pages contribute only counters. Loaded turns always win over a late
// history response, including corrections and dropped prompts.
export function olderTurnCounts(values: unknown) {
  const history = new Map<string, Turn>();
  for (const row of rows(values)) {
    const id = str(row.id);
    if (!id || row.promptDropped || running(str(row.status) ?? "")) continue;
    const turn = new Turn(id);
    turn.update(row, ts(row.completedAt) ?? ts(row.startedAt) ?? 0);
    history.set(id, turn);
  }
  return history;
}

export class TpsStore {
  private turns = new Map<string, Turn>();
  private messages = new Map<string, Item>();
  private items = new Map<string, Item>();
  private sourceRows = new WeakMap<Turn | Item, WeakRef<Row>>();
  private ordered: Turn[] = [];
  private history?: ReturnType<typeof olderTurnCounts>;
  private dropped = new Set<string>();
  private providerId: string | null = null;
  private truncated = false;
  private context: Row | null = null;
  private contextAt = -1;
  private compacted: { at: number; after: number } | undefined;
  private totals?: ReturnType<typeof this.aggregate>;
  private summary?: {
    currentTurn: TurnMetrics | null;
    recentCompletedTurns: TurnMetrics[];
    session: ReturnType<TpsStore["aggregate"]>;
  };
  private previousUpdate?: number;
  private recent?: TurnMetrics[];

  readonly threadId: string;
  private readonly speeds?: SpeedHistory;
  private readonly environmentId: string;

  constructor(threadId: string, speeds?: SpeedHistory, environmentId = "") {
    this.threadId = threadId;
    this.speeds = speeds;
    this.environmentId = environmentId;
  }

  get needsHistory() {
    return this.truncated;
  }

  retainCurrentCurve() {
    const current = this.summary?.currentTurn;
    if (!current?.tpsSeries.length) return;
    const turn = this.turns.get(current.turnId);
    if (!turn?.series) return;
    const { series, stepStarts, firstToken, usageTimes } = turn;
    this.speeds?.keepCurve(this.environmentId, this.threadId, turn.id, {
      series,
      stepStarts,
      firstToken,
      usageTimes,
    });
  }

  setHistory(counts: ReturnType<typeof olderTurnCounts>) {
    if (!this.truncated) return;
    this.history = counts;
    this.recent = undefined;
    this.totals = undefined;
    this.summary = undefined;
  }

  update(projection: Row, truncated = false, now = Date.now()) {
    const thread = obj(projection.thread);
    if (!thread || thread.id !== this.threadId) return false;
    this.truncated = truncated;
    const providers = rows(projection.providerThreads);
    const provider =
      providers.find((row) => row.id === thread.activeProviderThreadId) ??
      providers.toSorted(
        (a, b) =>
          (num(b.lastRunOrdinal) ?? 0) - (num(a.lastRunOrdinal) ?? 0) || ctxAt(b) - ctxAt(a),
      )[0];
    this.context = obj(provider?.contextUsage);
    this.providerId = str(provider?.id);
    this.contextAt = ctxAt(provider ?? null);
    this.compacted = undefined;
    const next = new Map<string, Turn>();
    for (const row of rows(projection.providerTurns)) {
      const id = str(row.id);
      if (!id) continue;
      if (row.promptDropped) {
        this.dropped.add(id);
        this.speeds?.remove(this.environmentId, this.threadId, id);
        continue;
      }
      this.dropped.delete(id);
      const turn = this.turns.get(id) ?? new Turn(id);
      if (this.sourceRows.get(turn)?.deref() !== row) {
        turn.update(row, now);
        this.sourceRows.set(turn, new WeakRef(row));
      }
      next.set(id, turn);
    }
    // T3 can finish paging the timeline while keeping only a bounded set
    // of provider turns. The two windows have independent lifetimes.
    const projectedItems = [...turnItems(projection)];
    for (const row of projectedItems) {
      const id = str(row.providerTurnId);
      if (!id || next.has(id) || this.dropped.has(id)) continue;
      this.truncated = true;
      const previous = this.history?.get(id) ?? this.turns.get(id);
      if (previous && !running(previous.status)) next.set(id, previous);
    }
    if (!this.truncated) this.history = undefined;
    if (this.history)
      for (const [id, turn] of this.turns) {
        if (next.has(id) || this.dropped.has(id) || running(turn.status)) continue;
        this.history.set(id, turn);
      }
    this.turns = next;
    this.ordered = [...next.values()].sort(
      (a, b) =>
        Number(running(b.status)) - Number(running(a.status)) ||
        b.ordinal - a.ordinal ||
        b.startedAt - a.startedAt,
    );
    const active = this.ordered.find((t) => running(t.status));
    const items = new Map<string, Item>();
    this.messages.clear();
    for (const row of projectedItems) {
      const id = str(row.id)!;
      const after = num(row.afterTokenCount);
      if (
        row.type === "compaction" &&
        row.status === "completed" &&
        after !== null &&
        (!provider || !row.providerThreadId || row.providerThreadId === provider.id)
      ) {
        const at = ts(row.completedAt) ?? ctxAt(row);
        if (at > (this.compacted?.at ?? -1)) this.compacted = { at, after };
      }
      const item = this.items.get(id) ?? new Item();
      const turnId = str(row.providerTurnId);
      const turn = turnId ? next.get(turnId) : (item.owner ?? active);
      if (!turn || !next.has(turn.id)) continue;
      if (item.owner !== turn || this.sourceRows.get(item)?.deref() !== row) {
        if (item.owner !== turn && item.owner) this.remove(item);
        item.owner = turn;
        turn.updateItem(row, item, now);
        this.sourceRows.set(item, new WeakRef(row));
      }
      items.set(id, item);
      if (item.type === "assistant_message") this.messages.set(str(row.messageId) ?? id, item);
    }
    for (const [id, item] of this.items) if (!items.has(id)) this.remove(item);
    this.items = items;
    const latest = this.ordered[0];
    if (latest && !latest.series && this.speeds) {
      const curve = this.speeds.takeCurve(
        this.environmentId,
        this.threadId,
        latest.id,
        latest.startedAt,
      );
      if (curve) latest.restoreCurve(curve, now);
    }
    for (const turn of this.ordered) {
      if (running(turn.status)) {
        turn.sample(now, this.previousUpdate === undefined || turn.startedAt < this.previousUpdate);
      } else if (!turn.cached && this.speeds) {
        this.speeds.record(this.environmentId, this.threadId, metrics(turn, now));
      }
    }
    this.speeds?.save();
    this.previousUpdate = now;
    this.recent = undefined;
    this.totals = undefined;
    this.summary = undefined;
    return true;
  }
  private remove(item: Item) {
    const owner = item.owner;
    if (!owner) return;
    owner.items.delete(item);
    owner.estimate = Math.max(0, owner.estimate - item.tokens);
    owner.cached = null;
    item.length = 0;
    item.tokens = 0;
    item.owner = null;
  }

  private aggregate() {
    const sum = emptyTotals();
    let latest: Row | null = null;
    let estimated = false;
    let toolUses = 0;
    let reported = false;
    for (const turn of this.ordered) {
      const live = running(turn.status);
      const [output, source] = outputOf(turn, live);
      const usage = turn.usage;
      reported ||= num(usage?.inputTokens) !== null || num(usage?.outputTokens) !== null;
      if (source === "textDeltaEstimate") estimated = true;
      if (isPartial(usage) || (!usage && !live)) sum.partial = true;
      // A provider's context counters may be cumulative. Never add those inputs
      // or cache reads on top of settled per-turn totals.
      accumulate(sum, counts(usage, null, Math.round(output)));
      for (const item of turn.items) if (item.isTool) toolUses++;
      if (
        turn.live &&
        (!this.providerId || !turn.providerThreadId || this.providerId === turn.providerThreadId) &&
        (!latest || ctxAt(turn.live) > ctxAt(latest))
      )
        latest = turn.live;
    }
    for (const [id, turn] of this.history ?? []) {
      if (this.turns.has(id) || this.dropped.has(id)) continue;
      reported ||= !!turn.usage;
      accumulate(sum, counts(turn.usage));
      sum.partial ||= !turn.usage || isPartial(turn.usage);
    }
    const ctx = this.context;
    const newer = ctxAt(latest) > this.contextAt;
    const primary = newer ? latest : ctx,
      fallback = newer ? ctx : latest;
    const used =
      this.compacted && this.compacted.at > Math.max(this.contextAt, ctxAt(latest))
        ? this.compacted.after
        : (num(primary?.usedTokens) ?? num(fallback?.usedTokens));
    const max = num(primary?.maxTokens) || num(fallback?.maxTokens);
    const automatic = primary?.compactsAutomatically ?? fallback?.compactsAutomatically;
    const threshold =
      automatic === false
        ? null
        : num(primary?.autoCompactThreshold) || num(fallback?.autoCompactThreshold);
    const compactFirst = !!threshold && (!max || threshold <= max);
    const limit = compactFirst ? threshold : max;
    if (!reported) {
      const fallbackTotals = counts(primary, fallback);
      if (fallbackTotals.totalTokens) {
        sum.inputTokens = fallbackTotals.inputTokens ?? 0;
        sum.cachedInputTokens = fallbackTotals.cachedInputTokens ?? 0;
        sum.missingCache = !!sum.inputTokens && fallbackTotals.cachedInputTokens === null;
        sum.outputTokens = Math.max(sum.outputTokens, fallbackTotals.outputTokens);
        sum.reasoningTokens = Math.min(
          sum.outputTokens,
          fallbackTotals.reasoningTokens ?? sum.reasoningTokens,
        );
        sum.partial = true;
      }
    }
    const totals = counts(sum);
    return {
      ...sum,
      totalTokens: totals.totalTokens,
      cacheHitRate: sum.missingCache ? null : totals.cacheHitRate,
      isPartial: sum.partial || (this.truncated && !this.history),
      estimated,
      toolUses: num(ctx?.toolUses) ?? (!this.truncated ? toolUses : null),
      durationMs: num(ctx?.durationMs),
      contextUsedTokens: used,
      contextMaxTokens: max,
      contextUsedPercent: max && used !== null ? Math.min(100, (used / max) * 100) : null,
      contextBudget:
        limit && used !== null
          ? { limit, remaining: Math.max(0, limit - used), compactFirst }
          : null,
    };
  }
  get active() {
    const first = this.ordered[0];
    return !!first && running(first.status);
  }
  private recentTurns(now: number) {
    const completed: Turn[] = [];
    for (const turn of this.ordered) {
      if (turn.status === "completed") completed.push(turn);
      if (completed.length === 5) break;
    }
    if (completed.length < 5 && this.history) {
      for (const [id, turn] of this.history) {
        if (!this.turns.has(id) && !this.dropped.has(id) && turn.status === "completed")
          completed.push(turn);
      }
      completed.sort((a, b) => b.ordinal - a.ordinal || b.startedAt - a.startedAt);
    }
    return completed
      .slice(0, 5)
      .reverse()
      .map((turn) => metrics(turn, now));
  }
  getThreadSummary(now = Date.now()) {
    if (!this.active && this.summary) return this.summary;
    const first = this.ordered[0];
    let currentTurn = first ? metrics(first, now) : null;
    if (!currentTurn?.isRunning && !currentTurn?.displayTps) {
      const last = this.ordered.find((turn) => metrics(turn, now).displayTps > 0);
      if (last) currentTurn = metrics(last, now);
      else {
        const saved = this.speeds?.latest(this.environmentId, this.threadId);
        if (saved && !this.dropped.has(saved.turnId)) currentTurn = restoreSpeed(saved);
      }
    }
    return (this.summary = {
      currentTurn,
      recentCompletedTurns: (this.recent ??= this.recentTurns(now)),
      session: (this.totals ??= this.aggregate()),
    });
  }
  getTurnByMessageId(id: string, now = Date.now()) {
    const item = this.messages.get(id);
    const owner = item?.owner;
    if (!owner) return null;
    const result = metrics(owner, now);
    return owner.reply === item ? result : null;
  }
}

export type ThreadSummary = ReturnType<TpsStore["getThreadSummary"]>;
