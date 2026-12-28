import { describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { TpsStore } from "../src/core/tps-engine.ts";
import { installUsage, providerUsage, subscribeUsage, turnUsage } from "../src/core/usage.ts";

const now = new Date(2026, 11, 30, 13).getTime(); // Wednesday, local time
const iso = (t: number) => new Date(t).toISOString();
function setup(history: object[] = []) {
  const store = new TpsStore({
    now: () => now,
    storage: {
      getItem: (k) => (k.includes("model-history") ? JSON.stringify(history) : null),
      setItem() {},
    },
  });
  const host = createPluginHost({ windowObj: null, documentObj: null, storage: null });
  host.registerPlugin({
    id: "usage",
    setup(ctx) {
      ctx.onRpcInbound(store.handleInboundMessage.bind(store));
      return installUsage(ctx, store);
    },
  });
  const send = (...values: object[]) => host.emitInbound(JSON.stringify({ _tag: "Chunk", values }));
  const exit = (value: object) =>
    host.emitInbound(JSON.stringify({ _tag: "Exit", exit: { _tag: "Success", value } }));
  return { store, host, send, exit };
}
const turn = (id: string, time: number) => ({
  id,
  status: "completed",
  startedAt: iso(time - 1000),
  completedAt: iso(time),
  model: "m",
  turnTokenUsage: {
    usageStatus: "complete",
    inputTokens: 100,
    cachedInputTokens: 90,
    outputTokens: 10,
    reasoningTokens: 6,
    otherUsage: { inputTokens: 3, outputTokens: 2 },
  },
});
const projection = (providerTurns: object[]) => ({
  kind: "snapshot",
  projection: { thread: { id: "t", projectId: "p" }, providerTurns },
});
const day = "2026-12-30";
const bucket = {
  provider: "codex",
  model: "m",
  day,
  totals: {
    uncachedInputTokens: 50,
    cachedInputTokens: 10,
    cacheCreationTokens: 5,
    outputTokens: 20,
    reasoningTokens: 8,
  },
  costUsd: 0.75,
  costSource: "providerReported",
  records: 2,
  unpricedRecords: 0,
};
const summary = (buckets: object[]) => ({
  contractVersion: 6,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  readAt: iso(now),
  sinceDay: "2026-12-27",
  untilDay: day,
  buckets,
});

describe("HUD usage by turn", () => {
  it("uses local midnight and Monday boundaries, ignoring dropped, undated, running and future turns", () => {
    const { store, send } = setup();
    const monday = new Date(2026, 11, 28).getTime();
    const midnight = new Date(2026, 11, 30).getTime();
    send(
      projection([
        turn("sun", monday - 1),
        turn("mon", monday),
        turn("tue", midnight - 1),
        turn("wed", midnight),
        turn("future", now + 1),
        { ...turn("running", now), status: "running" },
        { ...turn("dropped", now), promptDropped: true },
        { ...turn("undated", now), completedAt: null },
      ]),
    );
    expect(turnUsage(store, "week", "model").total).toEqual({ turns: 3, tokens: 345 });
    expect(turnUsage(store, "today", "model").total).toEqual({ turns: 1, tokens: 115 });
  });
  it("counts replayed and multi-model turns once and replaces old history with corrections", () => {
    const history = {
      model: "old",
      threadId: "t",
      turnId: "a",
      completedAtMs: now,
      genMs: 1000,
      outputTokens: 200,
      genTps: 200,
    };
    const { store, send } = setup([history, { ...history, threadId: "elsewhere" }]);
    const item = turn("a", now);
    const frame = projection([
      { ...item, turnTokenUsage: { ...item.turnTokenUsage, models: ["z", "a", "z"] } },
    ]);
    send(frame, frame);
    expect(turnUsage(store, "today", "model").entries).toMatchObject([
      { name: "old", turns: 1, tokens: 200 },
      { name: "a + z", turns: 1, tokens: 115 },
    ]);
    send(projection([{ ...item, turnTokenUsage: { usageStatus: "partial", inputTokens: 40 } }]));
    expect(turnUsage(store, "today", "model").total).toEqual({ turns: 2, tokens: 240 });
    send(projection([{ ...item, promptDropped: true }]));
    expect(turnUsage(store, "today", "model").total.turns).toBe(1);
  });
  it("resolves compact shell IDs, archived history, direct projections, project renames and moves", () => {
    const history = {
      model: "m",
      threadId: "archive",
      turnId: "a",
      completedAtMs: now,
      genMs: 1000,
      outputTokens: 200,
      genTps: 200,
    };
    const { host, store, send, exit } = setup([history]);
    const refresh = vi.fn();
    const off = subscribeUsage(store, refresh);
    send({
      kind: "snapshot",
      ids: ["p", "archive"],
      snapshot: { projects: [{ id: 0, title: "One" }], archivedThreads: [{ id: 1, projectId: 0 }] },
    });
    exit(projection([turn("a", now)]).projection);
    send({ kind: "project.updated", project: { id: "p", title: "Two" } });
    expect(turnUsage(store, "today", "project").entries).toEqual([
      { key: "p", name: "Two", tokens: 315, turns: 2 },
    ]);
    off();
    refresh.mockClear();
    send({ kind: "thread.patched", threadId: "t", patch: { projectId: "q" } });
    expect(turnUsage(store, "today", "project").entries.map((r) => r.name)).toEqual(["Two", "q"]);
    expect(refresh).not.toHaveBeenCalled();
    host.setEnabled("usage", false);
    expect(turnUsage(store, "today", "project").entries[0].name).toBeNull();
  });
  it("never assigns context totals or a session price to a turn", () => {
    const { send, store } = setup();
    send({
      kind: "snapshot",
      projection: {
        thread: { id: "t" },
        providerThreads: [
          { id: "p", contextUsage: { usedTokens: 4000, cost: { amount: 30, currency: "USD" } } },
        ],
        providerTurns: [
          {
            ...turn("a", now),
            turnTokenUsage: undefined,
            tokenUsage: { inputTokens: 4000, outputTokens: 100 },
          },
        ],
      },
    });
    expect(turnUsage(store, "today", "project").entries).toEqual([]);
    expect(providerUsage(store, "week")).toBeUndefined();
  });
});

describe("passive server.getUsageSummary snapshots", () => {
  it("replaces overlapping windows, ignores stale/not-modified reads, and separates provider and local totals", () => {
    const { exit, store, send } = setup();
    send(projection([turn("a", now)]));
    exit(summary([bucket, bucket]));
    exit(summary([bucket]));
    expect(providerUsage(store, "today")?.total).toEqual({
      tokens: 85,
      usd: 0.75,
      partial: false,
      estimated: false,
    });
    exit({
      ...summary([{ ...bucket, costUsd: 1.5, costSource: "modelPriced" }]),
      readAt: iso(now + 1),
      modelFilter: { include: [{ model: "m" }] },
    });
    exit(summary([bucket]));
    exit({ ...summary([]), readAt: iso(now + 2), notModified: true });
    expect(providerUsage(store, "today")).toMatchObject({
      filtered: true,
      total: { tokens: 85, usd: 1.5, estimated: true },
    });
    expect(turnUsage(store, "today", "model").total).toEqual({ turns: 1, tokens: 115 });
  });
  it("uses bucket days in the response time zone and distinguishes free, unpriced and partially priced records", () => {
    const { exit, store } = setup();
    store.now = () => Date.parse("2026-12-29T23:30:00Z");
    exit({
      ...summary([
        { ...bucket, day: "2026-12-27" },
        { ...bucket, day: "2026-12-28", unpricedRecords: 1 },
        { ...bucket, costSource: "unpriced", costUsd: 0, unpricedRecords: 2 },
        { ...bucket, model: "free", costUsd: 0 },
        { ...bucket, model: "bad", costUsd: -1 },
      ]),
      timeZone: "Asia/Tokyo",
    });
    expect(providerUsage(store, "today")?.entries.map((row) => row.usd)).toEqual([null, 0, null]);
    expect(providerUsage(store, "week")?.total).toEqual({
      tokens: 340,
      usd: 0.75,
      partial: true,
      estimated: false,
    });
  });
  it("rejects incompatible or invalid reads and stops collecting when disabled", () => {
    const { host, exit, store } = setup();
    exit({ ...summary([bucket]), contractVersion: 7 });
    exit({ ...summary([bucket]), timeZone: "invalid" });
    expect(providerUsage(store, "today")).toBeUndefined();
    exit({ ...summary([bucket]), contractVersion: 4 });
    expect(providerUsage(store, "today")?.total.tokens).toBe(85);
    host.setEnabled("usage", false);
    exit(summary([bucket]));
    expect(providerUsage(store, "today")).toBeUndefined();
  });
  it("keeps distinct hours and sources but deduplicates physical aliases", () => {
    const { exit, store } = setup();
    const sources = ["one", "alias", "two"].map((path) => ({
      fingerprint: {
        provider: "codex",
        resolvedHomePath: path,
        physicalSourceId: path === "two" ? "b" : "a",
      },
    }));
    exit({
      ...summary([
        ...["one", "alias", "two"].map((sourcePath) => ({
          ...bucket,
          sourcePath,
          hourStart: "00",
        })),
        { ...bucket, sourcePath: "one", hourStart: "01" },
      ]),
      sources,
    });
    expect(providerUsage(store, "week")?.total).toEqual({
      tokens: 255,
      usd: 2.25,
      partial: false,
      estimated: false,
    });
  });
});
