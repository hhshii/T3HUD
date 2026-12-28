import { channel, isPlainObject, rpcValues, type PlainObject } from "./rpc.ts";
import type { PluginContext } from "./types.ts";

export type QuotaWindow = {
  period: "fiveHours" | "session" | "weekly";
  used: number;
  resetsAt: number | null;
};
export type QuotaRow = { name: string; windows: QuotaWindow[] };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const records = (v: unknown) => (Array.isArray(v) ? v.filter(isPlainObject) : []);

function quotaWindows(limits: unknown): QuotaWindow[] {
  if (!isPlainObject(limits) || limits.unavailable) return [];
  const windows = records(limits.windows).filter(
    (w) =>
      (w.kind === "session" || w.kind === "weekly") &&
      typeof w.usedPercent === "number" &&
      w.usedPercent >= 0 &&
      w.usedPercent <= 100 &&
      !text(w.id).startsWith("seven_day_") &&
      !(Array.isArray(w.modelIds) && w.modelIds.length) &&
      !(Array.isArray(w.providerIds) && w.providerIds.length),
  );
  const result: QuotaWindow[] = [];
  for (const kind of ["session", "weekly"] as const) {
    const matches = windows.filter((w) => w.kind === kind);
    // Model-specific or ambiguous windows belong in T3's detailed Usage view.
    const w =
      matches.find((w) => w.id === (kind === "session" ? "five_hour" : "seven_day")) ??
      matches.find((w) => w.id === "primary" || w.id === "secondary") ??
      (matches.length === 1 ? matches[0] : undefined);
    if (!w || typeof w.usedPercent !== "number") continue;
    const fiveHours =
      kind === "session" &&
      (w.windowDurationMins === 300 ||
        (w.windowDurationMins == null &&
          (w.id === "five_hour" || /\b5[ -]?h(?:ours?)?\b/i.test(text(w.label)))));
    const reset = Date.parse(text(w.resetsAt));
    result.push({
      period: fiveHours ? "fiveHours" : kind,
      used: w.usedPercent,
      resetsAt: Number.isFinite(reset) ? reset : null,
    });
  }
  return result;
}

function providerRows(providers: unknown) {
  const rows: QuotaRow[] = [];
  for (const p of records(providers)) {
    if (p.enabled === false || p.installed === false || p.availability === "unavailable") continue;
    const name = text(p.displayName) || text(p.instanceId) || text(p.driver);
    const windows = quotaWindows(p.usageLimits);
    if (name && windows.length) rows.push({ name, windows });
  }
  return rows;
}

function sourceRows(sources: unknown) {
  const rows: QuotaRow[] = [];
  for (const source of records(sources)) {
    const accounts = records(source.accounts);
    for (const [i, account] of accounts.entries()) {
      const windows = quotaWindows(account.usageLimits);
      const label = [text(source.label), text(account.driver)].filter(Boolean).join(" · ");
      const name = accounts.length > 1 ? `${label} #${i + 1}` : label;
      if (name && windows.length) rows.push({ name, windows });
    }
    for (const account of records(source.quotaAccounts)) {
      const windows = quotaWindows(account);
      const name = [text(source.label), text(account.label)].filter(Boolean).join(" · ");
      if (name && windows.length) rows.push({ name, windows });
    }
  }
  return rows;
}

function createFeed() {
  return { rows: [] as QuotaRow[], changed: channel<[]>() };
}
const feeds = new WeakMap<PluginContext, ReturnType<typeof createFeed>>();
export function quotaFeed(ctx: PluginContext) {
  let feed = feeds.get(ctx);
  if (!feed) feeds.set(ctx, (feed = createFeed()));
  return feed;
}

type Environment = { label: string; providers: QuotaRow[]; sources: QuotaRow[] };

export function installQuota(ctx: PluginContext) {
  const feed = quotaFeed(ctx);
  const environments = new Map<string | symbol, Environment>();
  const connections = new WeakMap<object, string | symbol>();
  const stop = ctx.onRpcInbound((raw, parsed, conn = ctx) => {
    if (!parsed || (!raw.includes('"providers"') && !raw.includes('"usageLimitSourcesUpdated"')))
      return;
    let changed = false;
    for (const message of parsed)
      for (const v of rpcValues(message)) {
        if (!isPlainObject(v)) continue;
        const snapshot = v.type === "snapshot" || v.type === "compactSnapshot";
        const config = snapshot ? v.config : message._tag === "Exit" ? v : null;
        let providers: unknown;
        let sources: unknown;
        let environment: PlainObject | undefined;
        if (
          isPlainObject(config) &&
          isPlainObject(config.environment) &&
          Array.isArray(config.providers)
        ) {
          environment = config.environment;
          providers = config.providers;
          sources = config.usageLimitSources ?? [];
        } else if (isPlainObject(v.payload)) {
          // Deltas omit unchanged catalog fields only. Each list replaces all statuses.
          if (v.type === "providerStatuses" || v.type === "providerStatusDeltas")
            providers = v.payload.providers;
          if (v.type === "usageLimitSourcesUpdated") sources = v.payload.sources;
        }
        if (!Array.isArray(providers) && !Array.isArray(sources)) continue;
        const previous = connections.get(conn);
        const key = text(environment?.environmentId) || previous || Symbol();
        if (typeof previous === "symbol" && previous !== key) environments.delete(previous);
        connections.set(conn, key);
        const state = environments.get(key) ?? { label: "", providers: [], sources: [] };
        if (environment) state.label = text(environment.label);
        if (Array.isArray(providers)) state.providers = providerRows(providers);
        if (Array.isArray(sources)) state.sources = sourceRows(sources);
        environments.set(key, state);
        changed = true;
      }
    if (changed) {
      feed.rows = Array.from(environments.values()).flatMap(({ label, providers, sources }) => {
        const rows = [...providers, ...sources];
        return environments.size > 1 && label
          ? rows.map((row) => ({ ...row, name: `${label} · ${row.name}` }))
          : rows;
      });
      feed.changed.emit();
    }
  });
  return () => {
    stop();
    environments.clear();
    feed.rows = [];
    feed.changed.emit();
    feeds.delete(ctx);
  };
}
