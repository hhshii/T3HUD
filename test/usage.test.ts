import { describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { TpsStore } from "../src/core/tps-engine.ts";
import {
  installUsage,
  periodRange,
  providerUsage,
  requestUsage,
  subscribeUsage,
  turnUsage,
  usageCsv,
  type UsageReport,
} from "../src/core/usage.ts";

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
    expect(turnUsage(store, "week", "model").total).toEqual({ turns: 3, tokens: 345, partial: 0 });
    expect(turnUsage(store, "today", "model").total).toEqual({ turns: 1, tokens: 115, partial: 0 });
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
    expect(turnUsage(store, "today", "model").total).toEqual({ turns: 2, tokens: 240, partial: 2 });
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
      { key: "p", name: "Two", tokens: 315, turns: 2, partial: 1 },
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
    expect(turnUsage(store, "today", "project")).toMatchObject({ entries: [], missing: 1 });
    expect(providerUsage(store, "week")).toBeUndefined();
  });
});

describe("passive server.getUsageSummary snapshots", () => {
  it("replaces overlapping windows, ignores stale/not-modified reads, and separates provider and local totals", () => {
    const { exit, store, send } = setup();
    send(projection([turn("a", now)]));
    exit(summary([bucket, bucket]));
    exit(summary([bucket]));
    expect(providerUsage(store, "today")?.total).toMatchObject({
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
    expect(turnUsage(store, "today", "model").total).toEqual({ turns: 1, tokens: 115, partial: 0 });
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
    expect(providerUsage(store, "week")?.total).toMatchObject({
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
    expect(providerUsage(store, "week")?.total).toMatchObject({
      tokens: 255,
      usd: 2.25,
      partial: false,
      estimated: false,
    });
  });
});

const windowDays = { sinceDay: "2026-12-27", untilDay: day };
function read(raw: Record<string, unknown>) {
  return new Promise<UsageReport | null>((resolve) =>
    requestUsage({ usage: async () => raw }, "desktop", windowDays, false, resolve),
  );
}

describe("native usage", () => {
  it("requests inclusive local dates, with a Monday week and rolling calendar days", () => {
    const at = new Date(2027, 0, 1, 0, 3).getTime();
    expect(periodRange(at, "today")).toEqual({ sinceDay: "2027-01-01", untilDay: "2027-01-01" });
    expect(periodRange(at, "week")).toEqual({ sinceDay: "2026-12-28", untilDay: "2027-01-01" });
    expect(periodRange(at, "seven")).toEqual({ sinceDay: "2026-12-26", untilDay: "2027-01-01" });
    expect(periodRange(at, "thirty")).toEqual({ sinceDay: "2026-12-03", untilDay: "2027-01-01" });
    expect(periodRange(new Date(2024, 2, 1, 23, 55).getTime(), "seven").sinceDay).toBe(
      "2024-02-24",
    );
    expect(periodRange(new Date(2026, 2, 10, 0, 3).getTime(), "seven").sinceDay).toBe("2026-03-04");
  });
  it("aborts superseded environment reads, ignores late replies and forwards refresh", async () => {
    let release!: (value: ReturnType<typeof summary>) => void;
    const deferred = new Promise<ReturnType<typeof summary>>((resolve) => {
      release = resolve;
    });
    const usage = vi
      .fn()
      .mockReturnValueOnce(deferred)
      .mockResolvedValueOnce(summary([{ ...bucket, provider: "remote" }]));
    const receive = vi.fn();
    const dispose = requestUsage({ usage }, "desktop", windowDays, false, receive);
    expect(usage).toHaveBeenCalledWith(
      "desktop",
      windowDays.sinceDay,
      day,
      false,
      expect.any(AbortSignal),
    );
    dispose();
    expect(usage.mock.calls[0][4].aborted).toBe(true);
    requestUsage({ usage }, "remote", windowDays, true, receive);
    expect(usage).toHaveBeenLastCalledWith(
      "remote",
      windowDays.sinceDay,
      day,
      true,
      expect.any(AbortSignal),
    );
    release(summary([bucket]));
    await deferred;
    await Promise.resolve();
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive.mock.calls[0][0].providers[0].name).toBe("remote");
  });
  it("recovers from timeouts and rejects mismatched, unmodified and failed reads", async () => {
    expect(await read({ ...summary([bucket]), sinceDay: "2026-01-01" })).toBeNull();
    expect(await read({ ...summary([]), notModified: true })).toBeNull();
    const receive = vi.fn();
    requestUsage(
      {
        usage: async () => {
          throw new Error("offline");
        },
      },
      "env",
      windowDays,
      false,
      receive,
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(receive).toHaveBeenCalledWith(null);
    vi.useFakeTimers();
    try {
      const usage = vi.fn(() => new Promise<never>(() => {}));
      requestUsage({ usage }, "env", windowDays, false, receive);
      vi.advanceTimersByTime(60000);
      expect(receive).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps daily gaps, distinct providers, exact token units and only known USD", async () => {
    const result = await read(
      summary([
        { ...bucket, day: "2026-12-26" },
        { ...bucket, day: "2026-12-27", costSource: "modelPriced", unpricedRecords: 1 },
        { ...bucket, model: "free", costUsd: 0 },
        { ...bucket, provider: "other", costSource: "unpriced", costUsd: 0, unpricedRecords: 2 },
        { ...bucket, day: "2026-12-31" },
      ]),
    );
    expect(result?.total).toEqual({
      tokens: 255,
      input: 150,
      output: 60,
      read: 30,
      write: 15,
      records: 6,
      unpriced: 3,
      usd: 0.75,
      estimated: true,
      partial: true,
    });
    expect(result?.days.map((r) => [r.name, r.records, r.usd])).toEqual([
      ["2026-12-27", 2, 0.75],
      ["2026-12-28", 0, null],
      ["2026-12-29", 0, null],
      [day, 4, 0],
    ]);
    expect(result?.providers).toMatchObject([
      { name: "codex", tokens: 170, usd: 0.75 },
      { name: "other", tokens: 85, usd: null },
    ]);
    expect(result?.entries).toHaveLength(3);
  });
  it("distinguishes missing, incomplete, refreshing and permission-gated sources from an empty result", async () => {
    expect(await read(summary([]))).toMatchObject({
      total: { records: 0, usd: null },
      missing: false,
      incomplete: false,
      access: [],
    });
    expect(
      await read({ ...summary([{ ...bucket, records: 0 }]), sources: [{ status: "missing" }] }),
    ).toMatchObject({ total: { records: 0, usd: null }, missing: true });
    const result = await read({
      ...summary([bucket, { ...bucket, totals: {} }]),
      sources: [{ status: "partial", refreshing: true }],
      accessRequests: [{ provider: "codex", paths: ["private-path"] }, { provider: "codex" }],
    });
    expect(result).toMatchObject({
      access: ["codex"],
      refreshing: true,
      incomplete: true,
      total: { tokens: 85 },
    });
    expect(JSON.stringify(result)).not.toContain("private-path");
  });
  it("exports daily model rows without paths, escapes formulas and leaves unpriced amounts blank", async () => {
    const result = await read(
      summary([
        {
          ...bucket,
          sourcePath: "/private",
          model: '=run("a,b")',
          costSource: "unpriced",
          costUsd: 0,
          unpricedRecords: 2,
        },
        { ...bucket, model: "free", day: "2026-12-28", costUsd: 0, hourStart: "01" },
        { ...bucket, model: "free", day: "2026-12-28", costUsd: 0, hourStart: "02" },
      ]),
    );
    const csv = usageCsv(result!, " +private,host");
    expect(csv).not.toContain("/private");
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"\' +private,host"');
    expect(lines[1]).toContain('"2026-12-28","codex","free",4,100,20,10,40,170,0,false,0');
    expect(lines[2]).toContain('"\'=run(""a,b"")",2,50,10,5,20,85,,false,2');
  });
  it("accepts native timestamps and preserves complete namespaced thread IDs", async () => {
    const result = await read({ ...summary([bucket]), readAt: { epochMillis: now } });
    expect(result?.readAt).toBe(now);
    expect(await read({ ...summary([bucket]), readAt: { epochMillis: 1e100 } })).toBeNull();
    const { store, send } = setup();
    const threads = [
      { id: "thread:a:1", environmentId: "desk", projectId: "project:p", project: "One" },
      { id: "thread:b:1", environmentId: "desk", projectId: "project:q", project: "Two" },
    ];
    for (const { id } of threads)
      send({ kind: "snapshot", projection: { thread: { id }, providerTurns: [turn("a", now)] } });
    expect(turnUsage(store, "today", "project", threads).entries.map((r) => r.name)).toEqual([
      "One",
      "Two",
    ]);
  });
  it("resolves scoped projects without merging identical project IDs or guessing ambiguous legacy IDs", () => {
    const { store, send } = setup();
    const threads = [
      { id: "t", environmentId: "desk", projectId: "p", project: "Desk" },
      { id: "t", environmentId: "remote", projectId: "p", project: "Remote" },
    ];
    for (const id of ["desk:t", "remote:t", "t"])
      send({
        kind: "snapshot",
        projection: { thread: { id, projectId: "p" }, providerTurns: [turn("a", now)] },
      });
    const rows = turnUsage(store, "seven", "project", threads);
    expect(rows.total).toEqual({ tokens: 345, turns: 3, partial: 0 });
    expect(rows.entries.map((r) => r.name)).toEqual(["Desk", "Remote", null]);
    expect(turnUsage(store, "thirty", "project", threads.slice(0, 1)).entries[0]).toMatchObject({
      name: "Desk",
      turns: 2,
    });
  });
});
