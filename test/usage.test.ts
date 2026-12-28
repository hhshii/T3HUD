import { describe, expect, it, vi } from "vite-plus/test";
import { shellThreads } from "../src/core/native.ts";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { TpsStore } from "../src/core/tps-engine.ts";
import {
  activityCalendar,
  environmentTotals,
  filterRequests,
  installUsage,
  loadUsageHistory,
  localUsageCsv,
  modelHealth,
  summarizeTurns,
  usageRequests,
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
  it("exports the selected exchange rate and preserves USD and missing prices", async () => {
    const report = await read(
      summary([
        bucket,
        { ...bucket, model: "unpriced", costSource: "unpriced", costUsd: 0, unpricedRecords: 2 },
      ]),
    );
    const usd = usageCsv(report!, "desk");
    expect(usageCsv(report!, "desk", { currency: "USD", rate: 1 })).toBe(usd);
    const rows = usageCsv(report!, "desk", { currency: "CNY", rate: 7 }).split("\r\n");
    expect(rows[0]).toContain("display_currency,rate_per_usd,display_cost");
    expect(rows.some((row) => row.includes(",0.75,") && row.endsWith(',"CNY",7,5.25'))).toBe(true);
    expect(rows.some((row) => row.endsWith(',"CNY",7,'))).toBe(true);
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

describe("request explorer", () => {
  const threads = shellThreads("desk", {
    projects: [{ id: "p", title: "=private,project" }],
    threads: [{ id: "t", title: "A release", projectId: "p", providerInstanceId: "setting" }],
  });
  const record = (id: string, offset: number, cache: number | null, input = 100) => {
    const item = turn(id, now + offset);
    return {
      ...item,
      providerThreadId: "pt",
      turnTokenUsage: { ...item.turnTokenUsage, cachedInputTokens: cache, inputTokens: input },
    };
  };
  const live = {
    thread: { id: "t", projectId: "p" },
    providerThreads: [{ id: "pt", nativeThreadRef: { driver: "driver", nativeId: "session" } }],
    providerTurns: [
      record("first", -6000, 90),
      { ...record("slower", -3000, 140, 200), status: "interrupted", startedAt: iso(now - 5000) },
      { ...record("failed", 0, 0), status: "failed", turnTokenUsage: undefined },
    ],
    turnItems: [
      {
        id: "reply",
        type: "assistant_message",
        providerTurnId: "first",
        startedAt: iso(now - 6700),
        text: "do not export messages",
      },
    ],
  };
  it("uses observed times and weighted cache rates and includes status-only failures without inventing token counts", () => {
    const { store } = setup();
    store.hydrateProjection(live);
    const data = usageRequests(store, "today", threads);
    expect(data.map((r) => r.turnId)).toEqual(["failed", "slower", "first"]);
    expect(data[0]).toMatchObject({ tokens: null, cache: null, ttftMs: null, status: "failed" });
    expect(data[1].cacheDrop).toBeCloseTo(0.2);
    expect(data[2]).toMatchObject({
      latencyMs: 1000,
      ttftMs: 300,
      provider: "driver",
      threadId: "t",
      environmentId: "desk",
      project: "=private,project",
    });
    expect(modelHealth(data)).toMatchObject([
      {
        model: "m",
        provider: "driver",
        turns: 3,
        knownStatus: 3,
        completed: 1,
        partial: 1,
        drops: 1,
        latency: { samples: 3, sum: 4000 },
        ttft: { samples: 1, mean: 300 },
        tokens: { sum: 330, samples: 2 },
        cache: { sum: 230, samples: 2 },
        cacheRate: 230 / 300,
      },
    ]);
    expect(summarizeTurns(data, "project")).toMatchObject({
      missing: 1,
      total: { turns: 2, tokens: 330, partial: 0 },
    });
  });
  it("reads live projections in isolation, filters before CSV export and keeps navigation IDs intact", async () => {
    const { store } = setup();
    const stop = vi.fn();
    const batch = await loadUsageHistory(
      {
        watchThread: (env, id, notify, hydrate) => {
          expect([env, id, hydrate]).toEqual(["desk", "t", false]);
          notify(live, "live");
          return stop;
        },
      },
      threads,
      new AbortController().signal,
      vi.fn(),
    );
    expect(stop).toHaveBeenCalledOnce();
    expect(store.threads.size).toBe(0);
    const requests = usageRequests(store, "seven", threads, batch);
    expect(requests[2].ttftMs).toBe(300);
    expect(filterRequests(requests, { search: "SESSION" })).toHaveLength(3);
    const filters = {
      projectKey: JSON.stringify(["desk", "p"]),
      provider: "driver",
      model: "m",
      search: "  RELEASE",
      status: "interrupted",
      drops: true,
      day,
    };
    const matches = filterRequests(requests, filters);
    expect(matches.map((r) => r.turnId)).toEqual(["slower"]);
    for (const key of ["projectKey", "provider", "model", "search", "status", "day"])
      expect(filterRequests(requests, { ...filters, [key]: "none" })).toHaveLength(0);
    const csv = localUsageCsv(summarizeTurns(matches, "model"));
    expect(csv.trim().split("\r\n")).toHaveLength(2);
    expect(csv).toContain('"slower"');
    expect(csv).toContain('"\'=private,project","driver","interrupted",,2000,0.7,');
    expect(csv).not.toMatch(/"first"|"failed"|do not export messages/);
    store.hydrateProjection({
      ...live,
      providerTurns: [{ ...live.providerTurns[1], promptDropped: true }],
    });
    expect(usageRequests(store, "seven", threads, batch).map((r) => r.turnId)).toEqual([
      "failed",
      "first",
    ]);
  });
  it("exports all matching pages, preserving unknown outcomes and absent token values", async () => {
    const { store } = setup();
    const providerTurns = Array.from({ length: 120 }, (_, i) => ({
      ...record(String(i), -i, null),
      status: i === 119 ? "failed" : undefined,
      turnTokenUsage: undefined,
    }));
    const loaded = await loadUsageHistory(
      {
        watchThread: (_, __, notify) => {
          notify({ ...live, providerTurns, turnItems: [] }, "live");
          return () => {};
        },
      },
      threads,
      new AbortController().signal,
      vi.fn(),
    );
    const rows = filterRequests(usageRequests(store, "today", threads, loaded), { status: null });
    expect(rows).toHaveLength(119);
    const csv = localUsageCsv(summarizeTurns(rows, "model"));
    expect(csv.trim().split("\r\n")).toHaveLength(120);
    expect(csv).toContain('"118","m",,,,,true');
    expect(csv).not.toContain('"failed"');
  });
  it("does not compare across missing samples, model or provider changes, partial usage or equal timestamps", () => {
    const { store } = setup();
    const incomplete = record("partial", -2000, 90);
    store.hydrateProjection({
      ...live,
      providerTurns: [
        record("start", -9000, 90),
        record("unknown", -8000, null),
        record("zero", -7000, 0),
        record("new", -6000, 95),
        { ...record("model", -5000, 0), model: "other" },
        record("before", -4000, 80),
        { ...record("provider", -3000, 0), providerThreadId: "p2" },
        { ...incomplete, turnTokenUsage: { ...incomplete.turnTokenUsage, usageStatus: "partial" } },
        record("after", -1000, 0),
        record("equal1", 0, 80),
        record("equal2", 0, 0),
      ],
    });
    expect(filterRequests(usageRequests(store, "seven", threads), { drops: true })).toEqual([]);
  });
  it("retains old timing samples without assuming a status or choosing an ambiguous environment", () => {
    const { store } = setup([
      {
        threadId: "t",
        turnId: "old",
        model: "m",
        completedAtMs: now,
        genMs: 500,
        genTps: 10,
        wallMs: 1000,
        ttftMs: 0,
        outputTokens: 5,
      },
    ]);
    const records = usageRequests(store, "seven", [
      ...threads,
      { ...threads[0], environmentId: "other" },
    ]);
    expect(
      filterRequests(records, { status: null, projectKey: null, provider: null }),
    ).toMatchObject([{ environmentId: null, latencyMs: 1000, ttftMs: 0 }]);
    expect(modelHealth(records)[0]).toMatchObject({
      knownStatus: 0,
      ttft: { mean: 0, samples: 1 },
      cacheRate: null,
      cache: { samples: 0 },
    });
  });
  it("places leap day and gaps on the local Monday calendar and measures active streaks", () => {
    const { store } = setup();
    store.now = () => new Date(2024, 2, 3, 12).getTime();
    const at = (d: number) => new Date(2024, 2, d, 0, 0, 1).getTime();
    store.hydrateProjection(
      projection([
        turn("wed", at(-1)),
        turn("thu", at(0)),
        turn("again", at(0) + 1),
        turn("sat", at(2)),
      ]).projection,
    );
    const records = usageRequests(store, "week");
    const calendar = activityCalendar(records, { sinceDay: "2024-02-27", untilDay: "2024-03-03" });
    expect(calendar).toMatchObject({ offset: 1, active: 3, longest: 2, peak: 2 });
    expect(calendar.days.map((d) => d.turns)).toEqual([0, 1, 2, 0, 1, 0]);
    expect(calendar.days[2]).toMatchObject({ day: "2024-02-29", tokens: 230 });
    expect(filterRequests(records, { day: "2024-02-29" })).toHaveLength(2);
  });
  it("sums distinct connected environments, flags partial reads and refuses mismatched calendar scopes", async () => {
    const one = (await read(summary([bucket])))!;
    const two = (await read(summary([{ ...bucket, costSource: "unpriced", unpricedRecords: 2 }])))!;
    const reports = new Map<string, UsageReport | null>([
      ["one", one],
      ["two", two],
      ["offline", null],
    ]);
    expect(environmentTotals(reports)).toMatchObject({
      available: 2,
      incomplete: true,
      total: { tokens: 170, usd: 0.75, partial: true, unpriced: 2 },
    });
    reports.set("two", { ...two, timeZone: "another" });
    expect(environmentTotals(reports)).toBeNull();
    reports.set("two", { ...two, from: day });
    expect(environmentTotals(reports)).toBeNull();
    expect(environmentTotals(new Map([["failed", null]]))).toBeNull();
  });
});
