import { isPlainObject, safeCall } from "./common.ts";
import type { TurnMetrics } from "./tps-engine.ts";
import type { TpsSeries } from "./tps-series.ts";
import type { StorageLike } from "./types.ts";

const storageKey = "t3hud:model-history:v3";
const legacyKey = "t3code-tps:model-history:v2";
const maxHistory = 200;
const nonnegative = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

function entry(raw: unknown) {
  if (!isPlainObject(raw)) return null;
  const { turnId, threadId, model, environmentId } = raw;
  const completedAtMs = nonnegative(raw.completedAtMs);
  const outputTokens = nonnegative(raw.outputTokens);
  const genMs = nonnegative(raw.genMs);
  const decodeMs = nonnegative(raw.decodeMs);
  const decodeTokens = nonnegative(raw.decodeTokens) ?? outputTokens;
  if (
    typeof turnId !== "string" ||
    !turnId ||
    typeof threadId !== "string" ||
    !threadId ||
    typeof model !== "string" ||
    !model.trim() ||
    completedAtMs === null ||
    !outputTokens ||
    !decodeTokens ||
    !genMs
  )
    return null;
  return {
    environmentId: typeof environmentId === "string" ? environmentId : "",
    threadId,
    turnId,
    model,
    completedAtMs,
    outputTokens,
    decodeTokens,
    genMs,
    decodeMs: decodeMs !== null && decodeMs >= 150 ? decodeMs : null,
    wallMs: nonnegative(raw.wallMs) ?? genMs,
    ttftMs: nonnegative(raw.ttftMs),
    isEstimated: raw.isEstimated === true,
    isSpeedEstimated: raw.isSpeedEstimated === true,
  };
}
export type SpeedRecord = NonNullable<ReturnType<typeof entry>>;
export type RetainedCurve = {
  series: TpsSeries;
  stepStarts: number[];
  firstToken: number;
  usageTimes: number[];
};
const key = (env: string, thread: string, turn: string) => JSON.stringify([env, thread, turn]);

// One shared, bounded log per frontend. Only settled measurements are persisted.
export class SpeedHistory {
  private records = new Map<string, SpeedRecord>();
  private curves = new Map<string, RetainedCurve>();
  private clearedAt = -1;
  private dirty = false;
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage ?? null;
    const data: unknown = safeCall(() =>
      JSON.parse(this.storage?.getItem(storageKey) ?? this.storage?.getItem(legacyKey) ?? "[]"),
    );
    const rows = isPlainObject(data) ? data.rows : data;
    if (isPlainObject(data)) this.clearedAt = nonnegative(data.clearedAt) ?? -1;
    if (!Array.isArray(rows)) return;
    for (const raw of rows.slice(-maxHistory)) {
      const item = entry(raw);
      if (item && item.completedAtMs > this.clearedAt)
        this.records.set(key(item.environmentId, item.threadId, item.turnId), item);
    }
  }

  remove(env: string, thread: string, turn: string) {
    this.curves.delete(key(env, thread, turn));
    if (this.records.delete(key(env, thread, turn))) this.dirty = true;
    if (env && this.records.delete(key("", thread, turn))) this.dirty = true;
  }

  // Retain only the numeric trace when a pane unmounts. Its subscription
  // and timer are disposed, and these samples never enter local storage.
  keepCurve(env: string, thread: string, turn: string, curve: RetainedCurve) {
    const id = key(env, thread, turn);
    this.curves.delete(id);
    this.curves.set(id, curve);
    if (this.curves.size > 16) this.curves.delete(this.curves.keys().next().value!);
  }

  takeCurve(env: string, thread: string, turn: string, start: number) {
    const id = key(env, thread, turn);
    const curve = this.curves.get(id);
    if (!curve) return;
    this.curves.delete(id);
    if (curve.series.start === start) return curve;
  }

  record(environmentId: string, threadId: string, turn: TurnMetrics) {
    if (turn.isRunning || turn.completedAtMs === null || turn.completedAtMs <= this.clearedAt)
      return;
    if (!turn.displayTps) {
      if (turn.tokenSource === "turnTokenUsage") this.remove(environmentId, threadId, turn.turnId);
      return;
    }
    const id = key(environmentId, threadId, turn.turnId);
    const previous = this.records.get(id);
    if (previous && !previous.isEstimated && turn.isEstimated) return;
    if (previous?.decodeMs && turn.decodeMs === null && previous.outputTokens === turn.outputTokens)
      return;
    const next = entry({ ...turn, environmentId, threadId });
    if (!next || (previous && JSON.stringify(previous) === JSON.stringify(next))) return;
    if (environmentId) this.records.delete(key("", threadId, turn.turnId));
    this.records.set(id, next);
    this.dirty = true;
  }

  save() {
    if (!this.dirty) return;
    this.dirty = false;
    const sorted = [...this.records.entries()].sort(
      ([, a], [, b]) => a.completedAtMs - b.completedAtMs,
    );
    this.records = new Map(sorted.slice(-maxHistory));
    const data = { clearedAt: this.clearedAt, rows: [...this.records.values()] };
    safeCall(() => this.storage?.setItem(storageKey, JSON.stringify(data)));
  }

  clear() {
    this.records.clear();
    this.curves.clear();
    // Reopening an already loaded timeline must not undo an explicit clear.
    this.clearedAt = Date.now();
    this.dirty = true;
    this.save();
    safeCall(() => this.storage?.removeItem?.(legacyKey));
  }

  latest(environmentId: string, threadId: string) {
    return [...this.records.values()].findLast(
      (r) => r.environmentId === environmentId && r.threadId === threadId,
    );
  }

  models() {
    const groups = Map.groupBy(this.records.values(), (row) => row.model);
    return Array.from(groups, ([model, rows]) => {
      let tokens = 0,
        time = 0,
        delay = 0,
        timed = 0;
      for (const row of rows) {
        tokens += row.decodeMs ? row.decodeTokens : row.outputTokens;
        time += row.decodeMs ?? row.genMs;
        if (row.ttftMs !== null) {
          delay += row.ttftMs;
          timed++;
        }
      }
      return {
        model,
        turns: rows.length,
        avgTps: (tokens * 1000) / time,
        avgTtftMs: timed ? delay / timed : null,
      };
    }).sort((a, b) => b.avgTps - a.avgTps);
  }
}
