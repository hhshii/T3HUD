import { readProjection } from "./native.ts";
import { channel, isPlainObject as object, rpcValues, safeCall, timestamp } from "./rpc.ts";
import type { NativeData, NativeThread } from "./native-types.ts";
import type { PluginContext, RpcMessage, TpsStoreLike } from "./types.ts";

export type Period = "today" | "week" | "seven" | "thirty";
export type Group = "model" | "project";
const text = (v: unknown) => (typeof v === "string" && v.trim()) || null;
const count = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
const rows = (v: unknown) => (Array.isArray(v) ? v.filter(object) : []);
const byTokens = (a: { tokens: number }, b: { tokens: number }) => b.tokens - a.tokens;

export function periodRange(now: number, period: Period) {
  const date = new Date(now);
  const key = () =>
    [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-");
  const untilDay = key();
  const offset = { today: 0, week: (date.getDay() + 6) % 7, seven: 6, thirty: 29 }[period];
  date.setDate(date.getDate() - offset);
  return { sinceDay: key(), untilDay };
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

type ProjectThread = Pick<NativeThread, "environmentId" | "id" | "projectId" | "project">;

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
  input: number | null;
  output: number | null;
  cache: number | null;
  tokens: number;
  partial: boolean;
};

function usageRow(
  thread: string,
  turnId: string,
  at: number,
  model: string | null,
  usage: RpcMessage,
): LocalTurn | null {
  const other = object(usage.otherUsage) ? usage.otherUsage : null;
  const parts = [
    usage.inputTokens,
    usage.outputTokens,
    other?.inputTokens,
    other?.outputTokens,
  ].map(count);
  if (parts.every((n) => n === null)) return null;
  const names = Array.isArray(usage.models) ? usage.models.map(text).filter(Boolean) : [];
  return {
    at,
    thread,
    turnId,
    model: [...new Set(names)].sort().join(" + ") || model,
    tokens: parts.reduce<number>((sum, n) => sum + (n ?? 0), 0),
    partial: usage.usageStatus !== "complete" || parts[0] === null || parts[1] === null,
    input: parts[0],
    output: parts[1],
    cache: count(usage.cachedInputTokens),
  };
}

async function readTurns(
  native: Pick<NativeData, "watchThread">,
  thread: NativeThread,
  signal: AbortSignal,
) {
  const { environmentId, id } = thread;
  const projection = await readProjection(native, environmentId, id, signal);
  const result: LocalTurn[] = [];
  for (const turn of rows(projection.providerTurns)) {
    const at = timestamp(turn.completedAt);
    if (
      !at ||
      turn.promptDropped ||
      !text(turn.id) ||
      !object(turn.turnTokenUsage) ||
      turn.status === "running" ||
      turn.status === "pending"
    )
      continue;
    const row = usageRow(
      id,
      String(turn.id),
      at,
      text(turn.model) ?? text(thread.model),
      turn.turnTokenUsage,
    );
    if (row) result.push(row);
  }
  return result;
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

export function turnUsage(
  store: TpsStoreLike,
  period: Period,
  group: Group,
  threads?: readonly ProjectThread[],
  loaded?: HistoryBatch,
) {
  const state = states.get(store),
    now = store.now(),
    start = new Date(`${periodRange(now, period).sinceDay}T00:00:00`).getTime();
  const projects = group === "project" && threads ? projectIndex(threads) : null;
  const groups = new Map<string | null, Totals & { name: string | null }>();
  const total = { tokens: 0, turns: 0, partial: 0 };
  const details: LocalTurn[] = [];
  let missing = 0;
  function add(entry: LocalTurn) {
    const { thread, model, tokens, partial } = entry;
    details.push(entry);
    let key = model,
      name = model;
    if (group === "project") {
      const native = projects?.get(thread);
      if (native !== undefined) {
        key = native?.projectId ? JSON.stringify([native.environmentId, native.projectId]) : null;
        name = text(native?.project);
      } else {
        key = state?.threads.get(thread) ?? null;
        name = key && (state?.projects.get(key) ?? (threads ? null : key));
        if (!name) key = null;
      }
    }
    const row = groups.get(key) ?? { tokens: 0, turns: 0, partial: 0, name };
    for (const target of [row, total]) {
      target.tokens += tokens;
      target.turns++;
      if (partial) target.partial++;
    }
    groups.set(key, row);
  }
  // Hydrated turns supersede the bounded TPS history, including corrections and dropped prompts.
  for (const thread of store.threads.values()) {
    for (const turn of thread.turns.values()) {
      const { completedAt, usage, status } = turn;
      if (
        turn.promptDropped ||
        !status ||
        status === "running" ||
        status === "pending" ||
        completedAt === null ||
        completedAt < start ||
        completedAt > now
      )
        continue;
      if (!usage) {
        missing++;
        continue;
      }
      const row = usageRow(thread.id, turn.id, completedAt, turn.model, usage);
      if (row) add(row);
      else missing++;
    }
  }
  const imported = new Set<string>();
  for (const turns of loaded?.values() ?? []) {
    for (const row of turns) {
      const key = JSON.stringify([row.thread, row.turnId]);
      if (
        row.at < start ||
        row.at > now ||
        imported.has(key) ||
        store.threads.get(row.thread)?.turns.has(row.turnId)
      )
        continue;
      imported.add(key);
      add(row);
    }
  }
  for (const entry of store.history) {
    if (
      entry.completedAtMs < start ||
      entry.completedAtMs > now ||
      imported.has(JSON.stringify([entry.threadId, entry.turnId])) ||
      store.threads.get(entry.threadId)?.turns.has(entry.turnId)
    )
      continue;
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
    });
  }
  const entries = Array.from(groups, ([key, row]) => ({ ...row, key }));
  return {
    total,
    entries: entries.sort(byTokens),
    missing,
    details: details.sort((a, b) => b.at - a.at),
  };
}

function accumulate(target: UsageTotals, b: Bucket) {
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
    "completed_utc,thread_id,turn_id,model,input_tokens,cache_read_tokens,output_tokens,total_tokens,partial_or_estimated";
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
    ]
      .map(csvValue)
      .join(","),
  );
  return [header, ...lines].join("\r\n") + "\r\n";
}
export function usageCsv(report: UsageReport, environment: string) {
  const header =
    "environment,time_zone,day,provider,model,records,uncached_input_tokens,cache_read_tokens,cache_write_tokens,output_tokens,total_tokens,cost_usd,estimated,unpriced_records,incomplete_scan,model_filter";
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
      ]
        .map(csvValue)
        .join(","),
    );
  return [header, ...lines].join("\r\n");
}
