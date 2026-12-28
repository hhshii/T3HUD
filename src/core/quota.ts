import type { NativeData } from "./native-types.ts";
import { channel, isPlainObject, rpcValues, timestamp, type PlainObject } from "./rpc.ts";
import type { PluginContext } from "./types.ts";

export type QuotaWindow = {
  period: "fiveHours" | "session" | "weekly" | "monthly" | "other";
  used: number;
  resetsAt: number | null;
  label?: string;
};
export type QuotaRow = { name: string; windows: QuotaWindow[] };
export type QuotaDetail = QuotaRow & {
  checkedAt: number | null;
  issue?:
    | "unsupported"
    | "probeFailed"
    | "needsUsageAccess"
    | "missing"
    | "unavailable"
    | "offline";
  instanceId?: string;
  environmentId?: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const records = (v: unknown) => (Array.isArray(v) ? v.filter(isPlainObject) : []);

// Display names and HTTP account labels can themselves be emails or endpoints.
// Never copy auth, account IDs, fingerprints, URLs or diagnostic messages into rows.
function label(value: unknown) {
  const s = text(value);
  return s.length > 96 || /@|:\/\/|[?&=]|\b(?:bearer|sk-|token\b)|[a-z\d_]{32}/i.test(s) ? "" : s;
}
function scope(value: unknown) {
  return Array.isArray(value) ? value.map(label).filter(Boolean) : [];
}
const order = { fiveHours: 0, session: 1, weekly: 2, monthly: 3, other: 4 };
function quotaWindows(limits: PlainObject): QuotaWindow[] {
  const result: QuotaWindow[] = [];
  for (const w of records(limits.windows)) {
    const { kind, usedPercent: used } = w;
    if (kind !== "session" && kind !== "weekly" && kind !== "monthly" && kind !== "other") continue;
    if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 100) continue;
    const fiveHours =
      kind === "session" &&
      (w.windowDurationMins === 300 ||
        (w.windowDurationMins == null &&
          (w.id === "five_hour" || /\b5[ -]?h(?:ours?)?\b/i.test(text(w.label)))));
    const period = fiveHours ? "fiveHours" : kind;
    const name = label(w.label);
    const parts = /^(?:session|weekly|monthly|other|5[ -]?h(?:ours?)?)$/i.test(name) ? [] : [name];
    const ids = [...scope(w.modelIds), ...scope(w.providerIds)];
    for (const id of ids) if (!name.toLowerCase().includes(id.toLowerCase())) parts.push(id);
    const suffix = label(w.id).match(/^seven_day_([a-z0-9_]+)$/i)?.[1];
    if (!parts.some(Boolean) && suffix) parts.push(suffix.replaceAll("_", " "));
    const detail = [...new Set(parts.filter(Boolean))].join(" · ");
    result.push({
      period,
      used,
      resetsAt: timestamp(w.resetsAt),
      ...(detail && { label: detail }),
    });
  }
  // Put shared limits first so the compact HUD can truncate without choosing a model cap.
  return result.sort(
    (a, b) => order[a.period] - order[b.period] || Number(!!a.label) - Number(!!b.label),
  );
}

function readLimits(name: string, value: unknown, checked?: unknown): QuotaDetail {
  const limits = isPlainObject(value) ? value : {};
  const checkedAt = timestamp(limits.checkedAt) ?? timestamp(checked);
  const unavailable = limits.unavailable;
  if (limits.needsUsageAccess === true)
    return { name, checkedAt, issue: "needsUsageAccess", windows: [] };
  if (unavailable) {
    const issue =
      isPlainObject(unavailable) && unavailable.reason === "unsupported"
        ? "unsupported"
        : "probeFailed";
    return { name, checkedAt, issue, windows: [] };
  }
  const windows = quotaWindows(limits);
  return { name, checkedAt, windows, ...(!windows.length && { issue: "missing" }) };
}

function providerRows(providers: unknown) {
  const rows: QuotaDetail[] = [];
  for (const p of records(providers)) {
    if (p.enabled === false) continue;
    const name = label(p.displayName) || label(p.driver) || label(p.instanceId);
    if (!name) continue;
    const row = readLimits(name, p.usageLimits);
    if (p.installed === false || p.availability === "unavailable") {
      row.windows = [];
      if (!row.issue || row.issue === "missing") row.issue = "unavailable";
    }
    const id = label(p.instanceId);
    if (id) row.instanceId = id;
    rows.push(row);
  }
  return rows;
}

function sourceRows(sources: unknown) {
  const rows: QuotaDetail[] = [];
  for (const [index, source] of records(sources).entries()) {
    const name = label(source.label) || `#${index + 1}`;
    const accounts = records(source.accounts);
    const quotas = records(source.quotaAccounts);
    if (source.error || (!accounts.length && !quotas.length)) {
      rows.push({
        name,
        checkedAt: timestamp(source.checkedAt),
        windows: [],
        issue: source.error ? "probeFailed" : "missing",
      });
      continue;
    }
    for (const [i, account] of accounts.entries()) {
      const driver = label(account.driver);
      const title = driver ? `${name} · ${driver}` : name;
      rows.push(
        readLimits(
          accounts.length > 1 ? `${title} #${i + 1}` : title,
          account.usageLimits,
          source.checkedAt,
        ),
      );
    }
    for (const [i, account] of quotas.entries()) {
      const title = label(account.label) || `#${i + 1}`;
      rows.push(readLimits(`${name} · ${title}`, account, source.checkedAt));
    }
  }
  return rows;
}

function createFeed() {
  return { rows: [] as QuotaRow[], details: [] as QuotaDetail[], changed: channel<[]>() };
}
const feeds = new WeakMap<PluginContext, ReturnType<typeof createFeed>>();
export function quotaFeed(ctx: PluginContext) {
  let feed = feeds.get(ctx);
  if (!feed) feeds.set(ctx, (feed = createFeed()));
  return feed;
}

type Environment = { label: string; providers: QuotaDetail[]; sources: QuotaDetail[] };
function environmentRows(env: Environment, multiple: boolean, id?: string) {
  return [...env.providers, ...env.sources].map((row) => ({
    ...row,
    name: multiple && env.label ? `${env.label} · ${row.name}` : row.name,
    environmentId: id,
  }));
}

export function quotaDetails(native: NativeData, ctx: PluginContext): QuotaDetail[] {
  const environments = native.environments;
  if (!native.ready || !environments.length) return quotaFeed(ctx).details;
  return environments.flatMap((env, index): QuotaDetail[] => {
    const name = label(env.label) || `#${index + 1}`;
    if (!env.connected) return [{ name, checkedAt: null, windows: [], issue: "offline" }];
    return environmentRows(
      { label: name, providers: providerRows(env.providers), sources: sourceRows(env.sources) },
      environments.length > 1,
      env.id,
    );
  });
}

function summary(rows: QuotaDetail[], now: number) {
  return rows.flatMap((row) => {
    const windows = row.windows.filter((w) => w.resetsAt === null || w.resetsAt > now);
    return windows.length ? [{ name: row.name, windows }] : [];
  });
}
export function quotaSummary(native: NativeData, ctx: PluginContext): QuotaRow[] {
  return summary(quotaDetails(native, ctx), Date.now());
}

export function installQuota(ctx: PluginContext) {
  const feed = quotaFeed(ctx);
  const environments = new Map<string | symbol, Environment & { connection: object }>();
  const connections = new WeakMap<object, string | symbol>();
  const publish = () => {
    feed.details = Array.from(environments).flatMap(([id, env]) =>
      environmentRows(env, environments.size > 1, typeof id === "string" ? id : undefined),
    );
    feed.rows = summary(feed.details, -Infinity);
    feed.changed.emit();
  };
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
        const state = environments.get(key) ?? {
          label: "",
          providers: [],
          sources: [],
          connection: conn,
        };
        state.connection = conn;
        if (environment) state.label = label(environment.label);
        if (Array.isArray(providers)) state.providers = providerRows(providers);
        if (Array.isArray(sources)) state.sources = sourceRows(sources);
        environments.set(key, state);
        changed = true;
      }
    if (changed) publish();
  });
  const stopClose = ctx.onRpcClose((conn) => {
    const key = connections.get(conn);
    connections.delete(conn);
    // The replacement socket may already own this environment by the time the old one closes.
    if (key !== undefined && environments.get(key)?.connection === conn) {
      environments.delete(key);
      publish();
    }
  });
  return () => {
    stop();
    stopClose();
    environments.clear();
    publish();
    feeds.delete(ctx);
  };
}
