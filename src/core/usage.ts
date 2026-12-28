import { getMetrics, TpsStore } from "./tps-engine.ts";
import { readProjection } from "./native.ts";
import { channel, isPlainObject as object, rpcValues, safeCall, timestamp } from "./rpc.ts";
import type { NativeData, NativeThread } from "./native-types.ts";
import type { Enhancements } from "./preferences.ts";
import type { PluginContext, RpcMessage, TpsStoreLike } from "./types.ts";

export type Period = "today" | "week" | "seven" | "thirty";
export type Group = "model" | "project";
const text = (v: unknown) => (typeof v === "string" && v.trim()) || null;
const count = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
const rows = (v: unknown) => (Array.isArray(v) ? v.filter(object) : []);
const byTokens = (a: { tokens: number }, b: { tokens: number }) => b.tokens - a.tokens;

function dayKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
}
export function periodRange(now: number, period: Period) {
  const date = new Date(now);
  const untilDay = dayKey(date);
  const offset = { today: 0, week: (date.getDay() + 6) % 7, seven: 6, thirty: 29 }[period];
  date.setDate(date.getDate() - offset);
  return { sinceDay: dayKey(date), untilDay };
}
type Range = ReturnType<typeof periodRange>;

function empty() {
  return {
    tokens: 0,
    input: 0,
    output: 0,
    read: 0,
    write: 0,
    records: 0,
    unpriced: 0,
    usd: null as number | null,
    partial: false,
    estimated: false,
  };
}
export type UsageTotals = ReturnType<typeof empty>;
type Bucket = UsageTotals & { day: string; provider: string; model: string };

// server.getUsageSummary buckets are a separate scope. They have no thread or project id.
// Keep just one read, never add overlapping windows, environments or refreshes together.
function snapshot(value: RpcMessage) {
  const readAt = timestamp(value.readAt);
  const timeZone = text(value.timeZone);
  const version = count(value.contractVersion);
  if (
    version === null ||
    version < 4 ||
    version > 6 ||
    readAt === null ||
    !timeZone ||
    value.notModified ||
    !Array.isArray(value.buckets)
  )
    return;
  const date = safeCall(() => new Intl.DateTimeFormat("sv-SE", { timeZone }));
  if (!date) return;
  const sources = new Map<string, string>();
  const statuses = rows(value.sources);
  for (const { fingerprint: f } of statuses) {
    if (object(f) && text(f.physicalSourceId) && text(f.resolvedHomePath))
      sources.set(`${f.provider}\0${f.resolvedHomePath}`, String(f.physicalSourceId));
  }
  const buckets = new Map<string, Bucket>();
  let skipped = value.buckets.length;
  for (const b of rows(value.buckets)) {
    const records = count(b.records),
      unpriced = count(b.unpricedRecords);
    if (records === 0) {
      skipped--;
      continue;
    }
    const { day, totals, costUsd, costSource } = b;
    const provider = text(b.provider),
      model = text(b.model);
    if (
      records === null ||
      !object(totals) ||
      !model ||
      !provider ||
      typeof day !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day)
    )
      continue;
    // Reasoning is already included in output. Cache reads/writes here are disjoint from uncached input.
    const input = count(totals.uncachedInputTokens),
      read = count(totals.cachedInputTokens),
      write = count(totals.cacheCreationTokens),
      output = count(totals.outputTokens);
    if (input === null || read === null || write === null || output === null) continue;
    skipped--;
    const priced =
      (costSource === "providerReported" || costSource === "modelPriced") &&
      typeof costUsd === "number" &&
      Number.isFinite(costUsd) &&
      costUsd >= 0 &&
      unpriced !== null &&
      unpriced < records;
    const path = text(b.sourcePath);
    const source = sources.get(`${provider}\0${path}`) ?? path;
    const key = JSON.stringify([day, b.hourStart, provider, model, source]);
    buckets.set(key, {
      day,
      provider,
      model,
      input,
      read,
      write,
      output,
      records,
      unpriced: priced ? unpriced : records,
      tokens: input + read + write + output,
      usd: priced ? costUsd : null,
      partial: !priced || unpriced > 0,
      estimated: priced && costSource === "modelPriced",
    });
  }
  const access = [
    ...new Set(rows(value.accessRequests).map((r) => text(r.provider) ?? text(r.driver) ?? "T3")),
  ];
  const refreshing = statuses.some((s) => s.refreshing === true);
  const incomplete =
    skipped > 0 ||
    statuses.some(
      (s) => s.status === "partial" || s.status === "failed" || count(s.malformedRecords),
    );
  const missing = statuses.length > 0 && statuses.every((s) => s.status === "missing");
  return {
    readAt,
    date,
    timeZone,
    buckets: [...buckets.values()],
    filtered: !!value.modelFilter,
    access,
    refreshing,
    incomplete,
    missing,
  };
}

type State = {
  projects: Map<string, string>;
  threads: Map<string, string>;
  summary?: ReturnType<typeof snapshot>;
  changes: ReturnType<typeof channel<[]>>;
};
const states = new WeakMap<TpsStoreLike, State>();

function observe(state: State, v: RpcMessage) {
  if (Array.isArray(v.buckets)) {
    const next = snapshot(v);
    if (!next || (state.summary && next.readAt < state.summary.readAt)) return false;
    state.summary = next;
    return true;
  }
  const ids = Array.isArray(v.ids) ? v.ids : [];
  const id = (key: unknown) => text(typeof key === "number" ? ids[key] : key);
  let changed = false;
  function remember(map: Map<string, string>, key: string | null, value: string | null) {
    if (!key || !value || map.get(key) === value) return;
    map.set(key, value);
    changed = true;
  }
  function project(p: RpcMessage) {
    remember(state.projects, id(p.id), text(p.title));
  }
  function thread(t: RpcMessage) {
    remember(state.threads, id(t.id), id(t.projectId));
  }
  // Shell snapshots can carry an outer compact ID table, including for archived threads.
  const shell = object(v.snapshot) ? v.snapshot : v;
  for (const p of rows(shell.projects)) project(p);
  for (const t of rows(shell.threads)) thread(t);
  for (const t of rows(shell.archivedThreads)) thread(t);
  if (v.kind === "project.updated" && object(v.project)) project(v.project);
  if (v.kind === "thread.patched" && object(v.patch))
    remember(state.threads, id(v.threadId), id(v.patch.projectId));
  const projection = object(v.projection) ? v.projection : v;
  if (object(projection.thread)) thread(projection.thread);
  if (object(v.event) && object(v.event.payload) && v.event.type === "thread.created") {
    const p = v.event.payload;
    remember(state.threads, id(p.threadId ?? v.event.threadId), id(p.projectId));
  }
  return changed;
}

export function installUsage(ctx: PluginContext, store: TpsStoreLike) {
  const state: State = { projects: new Map(), threads: new Map(), changes: channel<[]>() };
  states.set(store, state);
  const off = ctx.onRpcInbound((_, parsed) => {
    if (!parsed) return;
    let changed = false;
    for (const msg of parsed) {
      for (const v of rpcValues(msg)) {
        if (
          !object(v) ||
          v.kind === "text-delta" ||
          (object(v.event) && v.event.type !== "thread.created")
        )
          continue;
        if (observe(state, v)) changed = true;
      }
    }
    if (changed) state.changes.emit();
  });
  return () => {
    off();
    if (states.get(store) === state) states.delete(store);
  };
}

export function subscribeUsage(store: TpsStoreLike, update: () => void) {
  let reply = store.getReplyVersion(),
    history = store.getHistoryVersion();
  const off = states.get(store)?.changes.on(update);
  const unsubscribe = store.subscribe(() => {
    if (reply === store.getReplyVersion() && history === store.getHistoryVersion()) return;
    reply = store.getReplyVersion();
    history = store.getHistoryVersion();
    update();
  });
  return () => {
    off?.();
    unsubscribe();
  };
}

type ProjectThread = Pick<NativeThread, "environmentId" | "id" | "projectId" | "project"> &
  Partial<Pick<NativeThread, "title" | "provider">>;

function projectIndex(threads: readonly ProjectThread[]) {
  // Never split namespaced T3 IDs at ':' or guess an environment for ambiguous history.
  const index = new Map<string, ProjectThread | null>();
  function remember(key: string, thread: ProjectThread) {
    const previous = index.get(key);
    index.set(
      key,
      previous === undefined ||
        (previous?.id === thread.id && previous.environmentId === thread.environmentId)
        ? thread
        : null,
    );
  }
  for (const thread of threads) {
    remember(thread.id, thread);
    remember(`${thread.environmentId}:${thread.id}`, thread);
  }
  return index;
}

type Totals = { tokens: number; turns: number; partial: number };
type LocalTurn = {
  at: number;
  thread: string;
  turnId: string;
  model: string | null;
  provider: string | null;
  providerThreadId: string | null;
  sessionId: string | null;
  status: string | null;
  latencyMs: number | null;
  ttftMs: number | null;
  input: number | null;
  output: number | null;
  cache: number | null;
  tokens: number | null;
  partial: boolean;
};

export type UsageRequest = LocalTurn & {
  projectKey: string | null;
  project: string | null;
  environmentId: string | null;
  threadId: string;
  title: string;
  day: string;
  cacheRate: number | null;
  cacheDrop: number | null;
};

type StoredThread = NonNullable<ReturnType<TpsStoreLike["threads"]["get"]>>;
function* finishedTurns(thread: StoredThread, start: number, now: number): Generator<LocalTurn> {
  for (const turn of thread.turns.values()) {
    const { completedAt: at, status, usage, providerThreadId } = turn;
    if (
      turn.promptDropped ||
      !status ||
      status === "running" ||
      status === "pending" ||
      at === null ||
      at < start ||
      at > now
    )
      continue;
    const other = object(usage?.otherUsage) ? usage.otherUsage : null;
    const parts = [
      usage?.inputTokens,
      usage?.outputTokens,
      other?.inputTokens,
      other?.outputTokens,
    ].map(count);
    const names = Array.isArray(usage?.models) ? usage.models.map(text).filter(Boolean) : [];
    const provider = thread.providers.get(providerThreadId ?? `turn:${turn.id}`);
    // A missing start may have been initialized to the time the projection arrived.
    const latencyMs = at > turn.startedAt ? at - turn.startedAt : null;
    yield {
      thread: thread.id,
      turnId: turn.id,
      at,
      status: status === "unknown" ? null : status,
      providerThreadId,
      provider: text(provider?.driver),
      sessionId: text(provider?.sessionId),
      model: [...new Set(names)].sort().join(" + ") || text(turn.model),
      tokens: parts.every((n) => n === null)
        ? null
        : parts.reduce<number>((sum, n) => sum + (n ?? 0), 0),
      partial: usage?.usageStatus !== "complete" || parts[0] === null || parts[1] === null,
      input: parts[0],
      output: parts[1],
      cache: count(usage?.cachedInputTokens),
      latencyMs,
      ttftMs: latencyMs === null ? null : (turn.cached ?? getMetrics(turn, at)).ttftMs,
    };
  }
}

async function readTurns(
  native: Pick<NativeData, "watchThread">,
  thread: NativeThread,
  signal: AbortSignal,
) {
  const { environmentId, id } = thread;
  const projection = await readProjection(native, environmentId, id, signal);
  // Isolate the read from the live store, its history, and its persistent session IDs.
  const scratch = new TpsStore({ storage: null });
  // The live engine treats an absent status as running. A dated history row can
  // be finished without telling us whether it succeeded, failed or was cancelled.
  const providerTurns = rows(projection.providerTurns).map((turn) =>
    !text(turn.status) && timestamp(turn.completedAt) !== null
      ? { ...turn, status: "unknown" }
      : turn,
  );
  scratch.hydrateProjection({ ...projection, providerTurns });
  const source = scratch.threads.get(id);
  if (!source) return [];
  return Array.from(finishedTurns(source, 0, Infinity), (row) => ({
    ...row,
    model: row.model ?? text(thread.model),
    provider: row.provider ?? text(thread.provider),
  }));
}

export type HistoryBatch = Map<string, LocalTurn[]>;
export async function loadUsageHistory(
  native: Pick<NativeData, "watchThread">,
  threads: NativeThread[],
  signal: AbortSignal,
  progress: (done: number, failed: number) => void,
) {
  const data: HistoryBatch = new Map();
  let failed = 0;
  // Limit concurrent subscriptions so opening a long range cannot flood T3 with reads.
  for (let offset = 0; offset < threads.length; offset += 3) {
    if (signal.aborted) break;
    const batch = threads.slice(offset, offset + 3);
    const results = await Promise.allSettled(
      batch.map((thread) => readTurns(native, thread, signal)),
    );
    results.forEach((r, i) => {
      if (r.status === "fulfilled") data.set(batch[i].id, r.value);
      else if (!signal.aborted) failed++;
    });
    progress(data.size, failed);
  }
  return data;
}

export function usageRequests(
  store: TpsStoreLike,
  period: Period,
  threads?: readonly ProjectThread[],
  loaded?: HistoryBatch,
) {
  const state = states.get(store),
    now = store.now(),
    start = new Date(`${periodRange(now, period).sinceDay}T00:00:00`).getTime();
  const projects = threads && projectIndex(threads);
  const requests: UsageRequest[] = [];
  const seen = new Set<string>();
  function add(row: LocalTurn) {
    const { thread, turnId, at, input, cache } = row;
    if (at < start || at > now) return;
    const native = projects?.get(thread);
    const threadId = native?.id ?? thread;
    const environmentId = native?.environmentId ?? null;
    const key = JSON.stringify([thread, turnId]);
    if (seen.has(key)) return;
    seen.add(key);
    let projectKey = native?.projectId ? JSON.stringify([environmentId, native.projectId]) : null;
    let project = text(native?.project);
    if (native === undefined) {
      projectKey = state?.threads.get(thread) ?? null;
      project = projectKey && (state?.projects.get(projectKey) ?? (threads ? null : projectKey));
      if (!project) projectKey = null;
    }
    requests.push({
      ...row,
      projectKey,
      project,
      environmentId,
      threadId,
      title: text(native?.title) ?? text(store.threads.get(thread)?.title) ?? threadId,
      provider: row.provider ?? text(native?.provider),
      day: dayKey(new Date(at)),
      cacheRate: input && cache !== null && cache <= input ? cache / input : null,
      cacheDrop: null,
    });
  }
  // Hydrated turns supersede bounded history, including corrections and dropped prompts.
  for (const thread of store.threads.values()) {
    for (const row of finishedTurns(thread, start, now)) add(row);
  }
  // A message can create a placeholder turn before its status or usage arrives.
  function hasTurn(threadId: string, turnId: string) {
    const turn = store.threads.get(threadId)?.turns.get(turnId);
    return turn?.status || turn?.promptDropped;
  }
  for (const turns of loaded?.values() ?? []) {
    for (const row of turns) {
      if (!hasTurn(row.thread, row.turnId)) add(row);
    }
  }
  for (const entry of store.history) {
    if (hasTurn(entry.threadId, entry.turnId)) continue;
    add({
      thread: entry.threadId,
      turnId: entry.turnId,
      model: entry.model,
      tokens: entry.totalTokens,
      partial: entry.inputTokens === null || entry.isEstimated,
      at: entry.completedAtMs,
      input: entry.inputTokens,
      output: entry.outputTokens,
      cache: entry.cachedInputTokens,
      status: null,
      provider: null,
      providerThreadId: null,
      sessionId: null,
      latencyMs: entry.wallMs,
      ttftMs: entry.ttftMs,
    });
  }
  // Detect changes before filtering so a status or date filter cannot invent a baseline.
  requests.sort((a, b) => b.at - a.at);
  const prior = new Map<string, UsageRequest>();
  for (let i = requests.length - 1; i >= 0; i--) {
    const row = requests[i];
    const key = JSON.stringify([row.environmentId, row.thread]);
    const prev = prior.get(key);
    if (
      prev &&
      prev.at < row.at &&
      row.model &&
      prev.model === row.model &&
      prev.provider === row.provider &&
      prev.providerThreadId === row.providerThreadId &&
      prev.sessionId === row.sessionId &&
      !prev.partial &&
      !row.partial &&
      prev.cacheRate !== null &&
      row.cacheRate !== null
    ) {
      const delta = prev.cacheRate - row.cacheRate;
      if (delta >= 0.2 - Number.EPSILON) row.cacheDrop = delta;
    }
    prior.set(key, row);
  }
  return requests;
}

export type UsageFilter = {
  projectKey?: string | null;
  provider?: string | null;
  model?: string | null;
  status?: string | null;
  search?: string;
  drops?: boolean;
  day?: string;
};
export function filterRequests(requests: UsageRequest[], filter: UsageFilter) {
  const search = filter.search?.trim().toLowerCase();
  return requests.filter(
    (r) =>
      (filter.projectKey === undefined || r.projectKey === filter.projectKey) &&
      (filter.provider === undefined || r.provider === filter.provider) &&
      (filter.model === undefined || r.model === filter.model) &&
      (filter.status === undefined || r.status === filter.status) &&
      (!filter.drops || r.cacheDrop !== null) &&
      (!filter.day || r.day === filter.day) &&
      (!search ||
        [r.title, r.thread, r.threadId, r.turnId, r.sessionId, r.providerThreadId].some((v) =>
          v?.toLowerCase().includes(search),
        )),
  );
}

export function summarizeTurns(details: UsageRequest[], group: Group) {
  const groups = new Map<string | null, Totals & { name: string | null }>();
  const total = { tokens: 0, turns: 0, partial: 0 };
  let missing = 0;
  for (const entry of details) {
    if (entry.tokens === null) {
      missing++;
      continue;
    }
    const key = group === "project" ? entry.projectKey : entry.model;
    const name = group === "project" ? entry.project : entry.model;
    const row = groups.get(key) ?? { tokens: 0, turns: 0, partial: 0, name };
    for (const target of [row, total]) {
      target.tokens += entry.tokens;
      target.turns++;
      if (entry.partial) target.partial++;
    }
    groups.set(key, row);
  }
  const entries = Array.from(groups, ([key, row]) => ({ ...row, key }));
  return { total, entries: entries.sort(byTokens), missing, details };
}

export function turnUsage(
  store: TpsStoreLike,
  period: Period,
  group: Group,
  threads?: readonly ProjectThread[],
  loaded?: HistoryBatch,
) {
  return summarizeTurns(usageRequests(store, period, threads, loaded), group);
}

export function modelHealth(requests: UsageRequest[]) {
  const groups = new Map<string, UsageRequest[]>();
  for (const row of requests) {
    const key = JSON.stringify([row.provider, row.model]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => {
    function metric(field: "tokens" | "cache" | "ttftMs" | "latencyMs") {
      let sum = 0,
        samples = 0;
      for (const row of group) {
        const value = row[field];
        if (value === null) continue;
        sum += value;
        samples++;
      }
      return { sum, samples, mean: samples ? sum / samples : null };
    }
    let hits = 0,
      inputs = 0;
    for (const row of group) {
      if (row.cacheRate === null) continue;
      hits += row.cache ?? 0;
      inputs += row.input ?? 0;
    }
    return {
      key,
      provider: group[0].provider,
      model: group[0].model,
      turns: group.length,
      completed: group.filter((row) => row.status === "completed").length,
      knownStatus: group.filter((row) => row.status !== null).length,
      partial: group.filter((row) => row.partial).length,
      drops: group.filter((row) => row.cacheDrop !== null).length,
      cacheRate: inputs ? hits / inputs : null,
      tokens: metric("tokens"),
      cache: metric("cache"),
      ttft: metric("ttftMs"),
      latency: metric("latencyMs"),
    };
  }).sort((a, b) => b.turns - a.turns);
}

export function activityCalendar(requests: UsageRequest[], { sinceDay, untilDay }: Range) {
  const days = new Map<
    string,
    { day: string; turns: number; tokens: number; missing: number; partial: boolean }
  >();
  const first = Date.parse(sinceDay);
  // Calendar keys are already local dates. Step in UTC to avoid DST gaps and repeats.
  for (let at = first; at <= Date.parse(untilDay); at += 86400000) {
    const day = new Date(at).toISOString().slice(0, 10);
    days.set(day, { day, turns: 0, tokens: 0, missing: 0, partial: false });
  }
  for (const row of requests) {
    const day = days.get(row.day);
    if (!day) continue;
    day.turns++;
    day.tokens += row.tokens ?? 0;
    if (row.tokens === null) day.missing++;
    day.partial ||= row.partial;
  }
  let active = 0,
    streak = 0,
    longest = 0,
    peak = 0;
  for (const day of days.values()) {
    streak = day.turns ? streak + 1 : 0;
    if (streak) active++;
    longest = Math.max(longest, streak);
    peak = Math.max(peak, day.turns);
  }
  return {
    days: [...days.values()],
    offset: (new Date(first).getUTCDay() + 6) % 7,
    active,
    longest,
    peak,
  };
}

function accumulate(target: UsageTotals, b: UsageTotals) {
  for (const k of ["tokens", "input", "read", "write", "output", "records", "unpriced"] as const)
    target[k] += b[k];
  if (b.usd !== null) target.usd = (target.usd ?? 0) + b.usd;
  target.partial ||= b.partial;
  target.estimated ||= b.estimated;
}

function summarize(
  summary: NonNullable<ReturnType<typeof snapshot>>,
  { sinceDay, untilDay }: Range,
) {
  const { timeZone, readAt, filtered, access, refreshing, incomplete, missing } = summary;
  const total = empty();
  const models = new Map<string, UsageTotals & { name: string }>();
  const providers = new Map<string, UsageTotals & { name: string }>();
  const daily = new Map<string, UsageTotals & { name: string }>();
  // Use UTC only to enumerate calendar keys, independent of local DST transitions.
  for (let ms = Date.parse(sinceDay); ms <= Date.parse(untilDay); ms += 86400000) {
    const name = new Date(ms).toISOString().slice(0, 10);
    daily.set(name, { name, ...empty() });
  }
  const details = new Map<string, Bucket>();
  for (const b of summary.buckets) {
    const day = daily.get(b.day);
    if (!day) continue;
    const key = JSON.stringify([b.provider, b.model]);
    const model = models.get(key) ?? { name: `${b.provider} / ${b.model}`, ...empty() };
    const provider = providers.get(b.provider) ?? { name: b.provider, ...empty() };
    const id = b.day + key;
    const detail = details.get(id) ?? {
      day: b.day,
      provider: b.provider,
      model: b.model,
      ...empty(),
    };
    for (const row of [total, day, model, provider, detail]) accumulate(row, b);
    models.set(key, model);
    providers.set(b.provider, provider);
    details.set(id, detail);
  }
  return {
    total,
    entries: [...models.values()].sort(byTokens),
    providers: [...providers.values()].sort(byTokens),
    days: [...daily.values()],
    details: [...details.values()],
    timeZone,
    readAt,
    filtered,
    access,
    refreshing,
    incomplete,
    missing,
    from: sinceDay,
    to: untilDay,
  };
}
export type UsageReport = ReturnType<typeof summarize>;

// Aggregate only explicitly requested environment reports. Never merge passive snapshots.
export function environmentTotals(reports: ReadonlyMap<string, UsageReport | null>) {
  const total = empty();
  let scope: string | undefined;
  let available = 0;
  let incomplete = false;
  for (const report of reports.values()) {
    if (!report) {
      incomplete = true;
      continue;
    }
    const key = JSON.stringify([report.timeZone, report.from, report.to]);
    if (scope !== undefined && scope !== key) return null;
    scope = key;
    available++;
    incomplete ||=
      report.incomplete ||
      report.refreshing ||
      report.missing ||
      report.filtered ||
      !!report.access.length;
    accumulate(total, report.total);
  }
  return available ? { total, available, incomplete } : null;
}

export function providerUsage(store: TpsStoreLike, period: Period) {
  const summary = states.get(store)?.summary;
  if (!summary) return;
  const today = summary.date.format(store.now());
  const report = summarize(summary, periodRange(new Date(`${today}T12:00:00`).getTime(), period));
  return report.total.records ? report : undefined;
}

// Each open dashboard owns its request. Never use unscoped passive RPC snapshots for a
// selected environment, including while switching windows or after a failed read.
export function requestUsage(
  native: Pick<NativeData, "usage">,
  environmentId: string,
  range: Range,
  refresh: boolean,
  receive: (report: UsageReport | null) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const { sinceDay, untilDay } = range;
  const timeout = setTimeout(() => {
    controller.abort();
    receive(null);
  }, 60_000);
  async function load() {
    const raw = await native.usage(environmentId, sinceDay, untilDay, refresh, signal);
    if (signal.aborted || raw.sinceDay !== sinceDay || raw.untilDay !== untilDay) return null;
    const data = snapshot(raw);
    return data ? summarize(data, range) : null;
  }
  function finish(result: UsageReport | null) {
    clearTimeout(timeout);
    if (!signal.aborted) receive(result);
  }
  void load().then(finish, () => finish(null));
  return () => {
    clearTimeout(timeout);
    controller.abort();
  };
}

function csvValue(v: string | number | boolean | null) {
  if (typeof v !== "string") return String(v ?? "");
  // Defend spreadsheet readers against formulas embedded in untrusted labels.
  const safe = /^\s*[=@+-]/.test(v) ? "'" + v : v;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function localUsageCsv(report: ReturnType<typeof turnUsage>) {
  const header =
    "completed_utc,thread_id,turn_id,model,input_tokens,cache_read_tokens,output_tokens,total_tokens,partial_or_estimated,environment_id,project,provider,status,ttft_ms,latency_ms,cache_hit_ratio,cache_drop_ratio";
  const lines = report.details.map((r) =>
    [
      new Date(r.at).toISOString(),
      r.thread,
      r.turnId,
      r.model,
      r.input,
      r.cache,
      r.output,
      r.tokens,
      r.partial,
      r.environmentId,
      r.project,
      r.provider,
      r.status,
      r.ttftMs,
      r.latencyMs,
      r.cacheRate,
      r.cacheDrop,
    ]
      .map(csvValue)
      .join(","),
  );
  return [header, ...lines].join("\r\n") + "\r\n";
}
export function usageCsv(
  report: UsageReport,
  environment: string,
  quote?: { currency: Enhancements["currency"]; rate: number } | null,
) {
  const conversion = quote && quote.currency !== "USD" ? quote : null;
  const header =
    "environment,time_zone,day,provider,model,records,uncached_input_tokens,cache_read_tokens,cache_write_tokens,output_tokens,total_tokens,cost_usd,estimated,unpriced_records,incomplete_scan,model_filter" +
    (conversion ? ",display_currency,rate_per_usd,display_cost" : "");
  const lines = report.details
    .toSorted((a, b) => a.day.localeCompare(b.day))
    .map((b) =>
      [
        environment,
        report.timeZone,
        b.day,
        b.provider,
        b.model,
        b.records,
        b.input,
        b.read,
        b.write,
        b.output,
        b.tokens,
        b.usd,
        b.estimated,
        b.unpriced,
        report.incomplete || report.refreshing || report.access.length > 0,
        report.filtered,
        ...(conversion
          ? [conversion.currency, conversion.rate, b.usd === null ? null : b.usd * conversion.rate]
          : []),
      ]
        .map(csvValue)
        .join(","),
    );
  return [header, ...lines].join("\r\n");
}
