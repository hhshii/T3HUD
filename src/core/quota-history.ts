import type { QuotaDetail, QuotaWindow } from "./quota.ts";
import { safeCall } from "./rpc.ts";
import type { StorageLike } from "./types.ts";

const minute = 60_000;
const week = 7 * 24 * 60 * minute;
const storageKey = "t3hud.quota.v1";
const maxSeries = 64;
const maxSamples = 180;
export const quotaTags = ["untagged", "work", "personal", "backup"] as const;
export type Sample = [at: number, used: number];
export type QuotaSeries = { account: string; samples: Sample[] };
type Series = { reset: number | null; samples: Sample[] };

// Only opaque digests leave the parser. Never retain the account descriptor, raw
// window IDs, provider labels or anything from the provider's auth object.
const keys = new WeakMap<QuotaWindow, Promise<[string, string] | null>>();
async function digest(parts: unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  const data = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(data, 0, 16), (n) => n.toString(16).padStart(2, "0")).join("");
}
export function identifyQuota(w: QuotaWindow, identity: string[], scope: unknown[]) {
  keys.set(
    w,
    Promise.all([digest(identity), digest([...identity, scope])]).catch(() => null),
  );
}

function validKey(key: unknown): key is string {
  return typeof key === "string" && /^[a-f0-9]{32}$/.test(key);
}
function validSample(point: unknown, now: number): point is Sample {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    Number.isSafeInteger(point[0]) &&
    point[0] >= now - week &&
    point[0] <= now &&
    Number.isFinite(point[1]) &&
    point[1] >= 0 &&
    point[1] <= 100
  );
}

export class QuotaHistory {
  private series = new Map<string, Series>();
  private tags = new Map<string, number>();
  private disposed = false;
  private generation = 0;
  persistent: boolean;

  constructor(
    private storage: StorageLike | null,
    now = Date.now(),
  ) {
    this.persistent = !!storage;
    const raw = safeCall(() => storage?.getItem(storageKey));
    if (raw === undefined) this.persistent = false;
    if (!raw || raw.length > 500_000) return;
    const data: unknown = safeCall(() => JSON.parse(raw));
    if (!Array.isArray(data)) return;
    const [series, tags] = data;
    if (Array.isArray(tags))
      for (const entry of tags.slice(-maxSeries)) {
        if (!Array.isArray(entry)) continue;
        const [key, tag] = entry;
        if (validKey(key) && Number.isInteger(tag) && tag > 0 && tag < quotaTags.length)
          this.tags.set(key, tag);
      }
    if (Array.isArray(series))
      for (const entry of series.slice(-maxSeries)) {
        if (!Array.isArray(entry)) continue;
        const [key, reset, values] = entry;
        if (
          !validKey(key) ||
          !Array.isArray(values) ||
          (reset !== null && (!Number.isSafeInteger(reset) || reset <= now))
        )
          continue;
        const samples: Sample[] = [];
        for (const point of values.slice(-maxSamples)) {
          if (!validSample(point, now)) continue;
          const last = samples.at(-1);
          if (!last || (point[0] > last[0] && point[1] >= last[1])) samples.push(point);
        }
        if (samples.length) this.series.set(key, { reset, samples });
      }
  }

  dispose() {
    this.disposed = true;
  }
  tag(account: string) {
    return this.tags.get(account) ?? 0;
  }
  setTag(account: string, tag: number) {
    if (!validKey(account) || !Number.isInteger(tag) || tag < 0 || tag >= quotaTags.length) return;
    this.tags.delete(account);
    if (tag) this.tags.set(account, tag);
    this.save();
  }
  clear() {
    this.generation++;
    this.series.clear();
    this.tags.clear();
    this.save();
  }
  private save() {
    if (this.disposed) return;
    for (const map of [this.tags, this.series]) {
      while (map.size > maxSeries) map.delete(map.keys().next().value!);
    }
    if (!this.storage) return;
    try {
      const rows = Array.from(this.series, ([key, { reset, samples }]) => [key, reset, samples]);
      this.storage.setItem(storageKey, JSON.stringify([rows, Array.from(this.tags)]));
      this.persistent = true;
    } catch {
      this.persistent = false;
    }
  }

  // Record checks, never renders or timer ticks. Multiple surfaces can observe the same snapshot.
  async observe(rows: QuotaDetail[], now = Date.now()) {
    const generation = this.generation;
    const readings = rows.flatMap(({ windows, checkedAt }) =>
      windows.map((w) => ({ w, checkedAt })),
    );
    const ids = await Promise.all(readings.map(({ w }) => keys.get(w)));
    const result = new Map<QuotaWindow, QuotaSeries>();
    if (this.disposed || generation !== this.generation) return result;
    const seen = new Set<string>();
    const ambiguous = new Set<string>();
    for (const pair of ids)
      if (pair) {
        if (seen.has(pair[1])) ambiguous.add(pair[1]);
        seen.add(pair[1]);
      }
    let changed = false;
    for (const [i, { w, checkedAt: at }] of readings.entries()) {
      const pair = ids[i];
      if (!pair || ambiguous.has(pair[1]) || at === null || !validSample([at, w.used], now))
        continue;
      const [account, key] = pair;
      const { resetsAt: reset, used } = w;
      if (reset !== null && (reset <= now || !Number.isSafeInteger(reset))) continue;
      const previous = this.series.get(key);
      const last = previous?.samples.at(-1);
      if (last && at < last[0]) continue;
      // Never connect a refill, a changed cycle or a late correction across the chart.
      let samples =
        previous && previous.reset === reset && last && used >= last[1] ? previous.samples : [];
      if (!samples.length || !last || at !== last[0] || used !== last[1]) {
        const bucket = w.period === "weekly" ? 60 * minute : 2 * minute;
        samples = samples.filter(([time]) => time >= now - week);
        // Keep the first observation, then the latest check in each time bucket.
        if (
          last &&
          samples.length &&
          (at === last[0] ||
            (samples.length > 1 && Math.floor(last[0] / bucket) === Math.floor(at / bucket)))
        )
          samples.pop();
        samples.push([at, used]);
        samples = samples.slice(-maxSamples);
        this.series.delete(key);
        this.series.set(key, { reset, samples });
        changed = true;
      }
      result.set(w, { account, samples });
    }
    if (changed) this.save();
    return result;
  }
}

export function quotaPace(w: QuotaWindow, now: number, samples: Sample[] = []) {
  const duration =
    w.durationMs ?? (w.period === "weekly" ? week : w.period === "fiveHours" ? 300 * minute : null);
  const reset = w.resetsAt;
  if (!duration || reset === null || reset <= now || reset - now > duration) return null;
  const start = reset - duration;
  const elapsed = ((now - start) / duration) * 100;
  const first = samples.find(([at]) => at >= start);
  const last = samples.at(-1);
  let depletion: number | null = null;
  // A single snapshot doesn't establish a rate. Use the observed change within
  // this cycle, anchoring the extrapolation to the last check, never to now.
  if (
    first &&
    last &&
    last[0] <= now &&
    now - last[0] <= Math.min(duration / 5, 6 * 60 * minute) &&
    last[0] - first[0] >= 5 * minute &&
    last[1] > first[1] &&
    last[1] === w.used &&
    w.used < 100
  ) {
    const estimate = last[0] + ((100 - w.used) * (last[0] - first[0])) / (last[1] - first[1]);
    if (estimate > now) depletion = Math.min(reset, estimate);
  }
  return { elapsed, depletion };
}
