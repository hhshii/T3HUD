import { channel, isPlainObject as object, rpcValues, safeCall } from "./rpc.ts";
import type { PluginContext, RpcMessage, TpsStoreLike } from "./types.ts";

export type Period = "today" | "week";
export type Group = "model" | "project";
const text = (v: unknown) => (typeof v === "string" && v.trim()) || null;
const count = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
const rows = (v: unknown) => (Array.isArray(v) ? v.filter(object) : []);
const byTokens = (a: { tokens: number }, b: { tokens: number }) => b.tokens - a.tokens;

// server.getUsageSummary buckets are a separate scope. They have no thread or project id.
// Keep just one read, never add overlapping windows, environments or refreshes together.
function snapshot(value: RpcMessage) {
  const readAt = Date.parse(text(value.readAt) ?? "");
  const timeZone = text(value.timeZone);
  const version = count(value.contractVersion);
  if (
    version === null ||
    version < 4 ||
    version > 6 ||
    !Number.isFinite(readAt) ||
    !timeZone ||
    value.notModified ||
    !Array.isArray(value.buckets)
  )
    return;
  const date = safeCall(() => new Intl.DateTimeFormat("sv-SE", { timeZone }));
  if (!date) return;
  const sources = new Map<string, string>();
  for (const { fingerprint: f } of rows(value.sources)) {
    if (object(f) && text(f.physicalSourceId) && text(f.resolvedHomePath))
      sources.set(`${f.provider}\0${f.resolvedHomePath}`, String(f.physicalSourceId));
  }
  const buckets = new Map<string, Cost & { day: string; model: string }>();
  for (const b of rows(value.buckets)) {
    const { day, totals, costUsd, costSource } = b;
    const provider = text(b.provider),
      model = text(b.model);
    if (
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
    const priced =
      (costSource === "providerReported" || costSource === "modelPriced") &&
      typeof costUsd === "number" &&
      Number.isFinite(costUsd) &&
      costUsd >= 0 &&
      (count(b.unpricedRecords) ?? 0) < (count(b.records) ?? 1);
    const path = text(b.sourcePath);
    const source = sources.get(`${provider}\0${path}`) ?? path;
    const key = JSON.stringify([day, b.hourStart, provider, model, source]);
    buckets.set(key, {
      day,
      model: `${provider} / ${model}`,
      tokens: input + read + write + output,
      usd: priced ? costUsd : null,
      partial: !priced || !!b.unpricedRecords,
      estimated: priced && costSource === "modelPriced",
    });
  }
  return { readAt, date, timeZone, buckets: [...buckets.values()], filtered: !!value.modelFilter };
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

function startOfPeriod(date: Date, period: Period) {
  date.setHours(0, 0, 0, 0);
  if (period === "week") date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date.getTime();
}

type Totals = { tokens: number; turns: number };
export function turnUsage(store: TpsStoreLike, period: Period, group: Group) {
  const state = states.get(store),
    now = store.now(),
    start = startOfPeriod(new Date(now), period);
  const groups = new Map<string | null, Totals>();
  const total = { tokens: 0, turns: 0 };
  function add(thread: string, model: string | null, tokens: number) {
    const key = group === "model" ? model : (state?.threads.get(thread) ?? null);
    const row = groups.get(key) ?? { tokens: 0, turns: 0 };
    row.tokens += tokens;
    row.turns++;
    total.tokens += tokens;
    total.turns++;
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
        completedAt > now ||
        !usage
      )
        continue;
      const other = object(usage.otherUsage) ? usage.otherUsage : null;
      const parts = [
        usage.inputTokens,
        usage.outputTokens,
        other?.inputTokens,
        other?.outputTokens,
      ].map(count);
      if (parts.every((n) => n === null)) continue;
      // A multi-model turn has one ledger. Keep the full label instead of crediting every model.
      const names = Array.isArray(usage.models) ? usage.models.map(text).filter(Boolean) : [];
      const model = [...new Set(names)].sort().join(" + ") || text(turn.model);
      add(
        thread.id,
        model,
        parts.reduce<number>((sum, n) => sum + (n ?? 0), 0),
      );
    }
  }
  for (const entry of store.history) {
    if (
      entry.completedAtMs < start ||
      entry.completedAtMs > now ||
      store.threads.get(entry.threadId)?.turns.has(entry.turnId)
    )
      continue;
    add(entry.threadId, entry.model, entry.totalTokens);
  }
  const entries = Array.from(groups, ([key, row]) => ({
    ...row,
    key,
    name: group === "project" && key ? (state?.projects.get(key) ?? key) : key,
  }));
  return { total, entries: entries.sort(byTokens) };
}

type Cost = { tokens: number; usd: number | null; partial: boolean; estimated: boolean };
export function providerUsage(store: TpsStoreLike, period: Period) {
  const summary = states.get(store)?.summary;
  if (!summary) return;
  const { date, timeZone, readAt, filtered } = summary;
  const today = date.format(store.now());
  // Use the calendar of the read, even if the viewer has changed time zones since then.
  const monday = new Date(`${today}T00:00:00Z`);
  if (period === "week") monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const first = monday.toISOString().slice(0, 10);
  const groups = new Map<string, Cost>();
  const empty = (): Cost => ({ tokens: 0, usd: null, partial: false, estimated: false });
  const total = empty();
  let from = today,
    to = first;
  for (const bucket of summary.buckets) {
    if (bucket.day < first || bucket.day > today) continue;
    if (bucket.day < from) from = bucket.day;
    if (bucket.day > to) to = bucket.day;
    const row = groups.get(bucket.model) ?? empty();
    for (const target of [row, total]) {
      target.tokens += bucket.tokens;
      if (bucket.usd !== null) target.usd = (target.usd ?? 0) + bucket.usd;
      target.partial ||= bucket.partial;
      target.estimated ||= bucket.estimated;
    }
    groups.set(bucket.model, row);
  }
  if (!groups.size) return;
  const entries = Array.from(groups, ([name, row]) => ({ name, ...row })).sort(byTokens);
  return { total, entries, timeZone, readAt, filtered, from, to };
}
