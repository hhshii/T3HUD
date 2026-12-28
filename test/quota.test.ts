import { describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import type { NativeData, NativeEnvironment } from "../src/core/native-types.ts";
import type { PluginContext } from "../src/core/types.ts";
import { QuotaHistory, quotaPace } from "../src/core/quota-history.ts";
import {
  composerWindows,
  installQuota,
  quotaFeed,
  quotaDetails,
  quotaSummary,
  quotaThread,
  threadProvider,
} from "../src/core/quota.ts";
import { quotaLabels, refreshQuotas } from "../src/ui/QuotaPanel.tsx";

const resetsAt = "2026-12-30T12:34:56.000Z";
const session = {
  id: "primary",
  kind: "session",
  label: "Session",
  usedPercent: 0,
  windowDurationMins: 300,
  resetsAt,
};
const week = { id: "secondary", kind: "weekly", usedPercent: 80.25 };
const provider = (windows: unknown[]) => ({
  instanceId: "codex",
  driver: "codex",
  displayName: "Codex",
  enabled: true,
  installed: true,
  auth: { email: "private@example.test" },
  usageLimits: { windows, credentialFingerprint: "private" },
});
const snapshot = (id: string, windows: unknown[]) => ({
  type: "compactSnapshot",
  version: 1,
  config: { environment: { environmentId: id, label: id }, providers: [provider(windows)] },
});
const update = (providers: unknown[]) => ({
  version: 1,
  type: "providerStatusDeltas",
  payload: { providers },
});
function setup() {
  const host = createPluginHost({ storage: null, windowObj: null, documentObj: null });
  let context!: PluginContext;
  let feed!: ReturnType<typeof quotaFeed>;
  host.registerPlugin({
    id: "quota",
    setup(ctx) {
      context = ctx;
      feed = quotaFeed(ctx);
      return installQuota(ctx);
    },
  });
  const chunk = (values: unknown[], connection?: object) =>
    host.emitInbound(JSON.stringify({ _tag: "Chunk", requestId: "1", values }), connection);
  return { host, feed, chunk, context };
}

describe("provider quotas", () => {
  it("localizes countdowns live and waits for new data after reset", () => {
    const { host } = setup();
    const { countdown } = quotaLabels(host);
    expect(countdown(null, 0)).toBe("Reset time unknown");
    expect(countdown(123, 123)).toBe("Awaiting update");
    expect(countdown(1, 0)).toBe("Resets in 1m");
    expect(countdown(61 * 60_000, 0)).toBe("Resets in 1h 1m");
    expect(countdown(25 * 3600_000, 0)).toBe("Resets in 1d 1h");
    for (const [locale, label] of Object.entries({
      zh: "等待更新",
      "zh-TW": "等待更新",
      ja: "更新待ち",
      ko: "업데이트 대기 중",
    })) {
      host.setLocalePreference(locale);
      expect(countdown(0, 1)).toBe(label);
    }
  });
  it("reads compact config before settings open and retains only display data", () => {
    const { chunk, feed } = setup();
    expect(feed.rows).toEqual([]);
    chunk([snapshot("local", [week, session])]);
    expect(feed.rows).toEqual([
      {
        name: "Codex",
        windows: [
          { period: "fiveHours", used: 0, resetsAt: Date.parse(resetsAt) },
          { period: "weekly", used: 80.25, resetsAt: null },
        ],
      },
    ]);
    chunk([
      update([
        provider([{ ...session, windowDurationMins: 60, resetsAt: "invalid", usedPercent: 100 }]),
      ]),
    ]);
    expect(feed.rows[0].windows).toEqual([{ period: "session", used: 100, resetsAt: null }]);
    expect(feed.details[0].windows[0].durationMs).toBe(3_600_000);
    chunk([{ type: "providerStatuses", payload: { providers: [] } }]);
    expect(feed.rows).toEqual([]);
  });

  it("puts shared windows first and retains model and monthly limits without inventing missing usage", () => {
    const { chunk, feed } = setup();
    const model = { ...week, id: "seven_day_opus", usedPercent: 95 };
    chunk([
      {
        ...snapshot("local", [
          model,
          { ...week, id: "seven_day" },
          { ...session, id: "five_hour", windowDurationMins: undefined },
        ]),
        type: "snapshot",
      },
    ]);
    expect(feed.rows[0].windows.map((w) => [w.period, w.used])).toEqual([
      ["fiveHours", 0],
      ["weekly", 80.25],
      ["weekly", 95],
    ]);
    chunk([
      update([
        provider([
          model,
          { ...week, modelIds: ["specific"] },
          { ...session, usedPercent: null },
          { ...week, usedPercent: "3" },
          { ...week, usedPercent: 110 },
          { ...week, usedPercent: -1 },
          { ...week, kind: "monthly" },
        ]),
        { ...provider([week]), enabled: false },
        { ...provider([week]), installed: false },
        { ...provider([week]), availability: "unavailable" },
        {
          ...provider([week]),
          usageLimits: { unavailable: { reason: "probeFailed" }, windows: [week] },
        },
      ]),
    ]);
    expect(feed.rows).toEqual([
      {
        name: "Codex",
        windows: [
          { period: "weekly", used: 95, resetsAt: null, label: "opus" },
          { period: "weekly", used: 80.25, resetsAt: null, label: "specific" },
          { period: "monthly", used: 80.25, resetsAt: null },
        ],
      },
    ]);
    expect(feed.details.slice(1).map((row) => row.issue)).toEqual([
      "unavailable",
      "unavailable",
      "probeFailed",
    ]);
  });

  it("keeps independent source accounts and environments across updates and reconnects", () => {
    const { host, chunk, feed } = setup();
    const a = {},
      b = {};
    host.emitInbound(
      JSON.stringify({
        _tag: "Exit",
        requestId: "1",
        exit: { _tag: "Success", value: snapshot("A", [week]).config },
      }),
      a,
    );
    chunk(
      [
        snapshot("B", [session]),
        {
          type: "usageLimitSourcesUpdated",
          payload: {
            sources: [
              {
                label: "Shared",
                accounts: [{ id: "private", driver: "codex", usageLimits: { windows: [week] } }],
                quotaAccounts: [{ label: "Team", windows: [session] }],
              },
            ],
          },
        },
      ],
      b,
    );
    expect(feed.rows.map((row) => row.name)).toEqual([
      "A · Codex",
      "B · Codex",
      "B · Shared · codex",
      "B · Shared · Team",
    ]);
    chunk([update([])], a);
    chunk([{ type: "usageLimitSourcesUpdated", payload: { sources: [] } }], b);
    expect(feed.rows.map((row) => row.name)).toEqual(["B · Codex"]);
    chunk([snapshot("B", [week])], {});
    expect(feed.rows).toHaveLength(1);
    expect(feed.rows[0].windows[0].period).toBe("weekly");
  });

  it("drops disconnected fallback data without clearing a replacement connection", () => {
    const { host, feed } = setup();
    const runtime = { WebSocket: class extends EventTarget {} } as unknown as typeof globalThis;
    host.installWebSocketTap(runtime);
    function connect(usedPercent: number) {
      const socket = new runtime.WebSocket("ws://local");
      const data = JSON.stringify({
        _tag: "Chunk",
        values: [snapshot("local", [{ ...week, usedPercent }])],
      });
      socket.dispatchEvent(new MessageEvent("message", { data }));
      return socket;
    }
    const old = connect(55);
    const replacement = connect(65);
    old.dispatchEvent(new Event("close"));
    expect(feed.rows[0].windows[0].used).toBe(65);
    replacement.dispatchEvent(new Event("close"));
    expect(feed.details).toEqual([]);
    expect(feed.rows).toEqual([]);
  });

  it("ignores unrelated RPC frames and stops listening on disable", () => {
    const { host, chunk, feed } = setup();
    const changed = vi.fn();
    feed.changed.on(changed);
    chunk([{ type: "checkStampsUpdated", payload: { providers: [{ instanceId: "codex" }] } }]);
    chunk([{ kind: "text-delta", payload: { providers: [provider([week])] } }]);
    expect(changed).not.toHaveBeenCalled();
    chunk([snapshot("local", [week]), update([provider([session])])]);
    expect(changed).toHaveBeenCalledTimes(1);
    host.setEnabled("quota", false);
    chunk([snapshot("local", [week])]);
    expect(feed.rows).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

function environment(id: string, overrides: Partial<NativeEnvironment> = {}): NativeEnvironment {
  return { id, label: id, connected: true, providers: [], sources: [], ...overrides };
}
function bridge(...environments: NativeEnvironment[]): NativeData {
  return {
    ready: true,
    environments,
    threads: [],
    subscribe: vi.fn(),
    usage: vi.fn(),
    refreshLimits: vi.fn(),
    search: vi.fn(),
    archives: vi.fn(),
    transcript: vi.fn(),
    watchThread: vi.fn(),
    openThread: vi.fn(),
  };
}

describe("native limits", () => {
  it("switches from fallback to native on attachment and hides expired readings in the HUD", () => {
    const { context, chunk } = setup();
    const native = bridge();
    chunk([snapshot("A", [week])]);
    expect(quotaSummary(native, context)[0].windows[0].used).toBe(80.25);
    const checkedAt = "2020-01-01T00:00:00Z";
    native.environments.push(
      environment("A", {
        providers: [
          provider([
            { ...session, resetsAt: checkedAt },
            { ...week, usedPercent: 14 },
            { ...week, usedPercent: NaN },
          ]),
        ],
      }),
    );
    native.ready = false;
    expect(quotaSummary(native, context)[0].windows[0].used).toBe(80.25);
    native.ready = true;
    expect(quotaDetails(native, context)[0].windows).toHaveLength(2);
    expect(quotaSummary(native, context)).toEqual([
      { name: "Codex", windows: [{ period: "weekly", used: 14, resetsAt: null }] },
    ]);
    native.environments[0].connected = false;
    expect(quotaDetails(native, context)[0].issue).toBe("offline");
    expect(quotaSummary(native, context)).toEqual([]);
  });

  it("keeps actionable statuses without provider diagnostics, credentials or stale limits", () => {
    const { context } = setup();
    const secret = "private@example.test";
    const providers = [
      { unavailable: { reason: "unsupported", message: secret } },
      { unavailable: { reason: "probeFailed", message: secret } },
      { unavailable: { reason: "unsupported" }, needsUsageAccess: true },
      { windows: [] },
    ].map((value) => ({
      ...provider([]),
      displayName: secret,
      usageLimits: {
        windows: [week],
        checkedAt: resetsAt,
        credentialFingerprint: secret,
        ...value,
      },
    }));
    const native = bridge(
      environment("A", { providers: [...providers, { ...provider([week]), enabled: false }] }),
    );
    const rows = quotaDetails(native, context);
    expect(rows.map((r) => r.issue)).toEqual([
      "unsupported",
      "probeFailed",
      "needsUsageAccess",
      "missing",
    ]);
    expect(rows[0]).toMatchObject({
      name: "codex",
      instanceId: "codex",
      environmentId: "A",
      checkedAt: Date.parse(resetsAt),
    });
    expect(JSON.stringify(rows)).not.toContain("private");
    expect(quotaSummary(native, context)).toEqual([]);
  });

  it("supports both native source formats and preserves scope and source check times", () => {
    const { context } = setup();
    const native = bridge(
      environment("local", {
        sources: [
          {
            kind: "cliproxy",
            label: "Proxy",
            checkedAt: resetsAt,
            accounts: [
              {
                id: "private",
                email: "private@example.org",
                driver: "codex",
                usageLimits: {
                  windows: [{ ...week, label: "Fast", modelIds: ["gpt-5"], providerIds: ["Team"] }],
                },
              },
            ],
          },
          {
            kind: "http",
            label: "Shared",
            endpoint: "https://private.example",
            checkedAt: resetsAt,
            accounts: [],
            quotaAccounts: [
              {
                label: "private@example.org",
                windows: [{ id: "requests", label: "Requests", kind: "other", usedPercent: 100 }],
              },
            ],
          },
          { kind: "http", label: "Billing", error: "private", checkedAt: resetsAt, accounts: [] },
        ],
      }),
      environment("remote", { providers: [provider([week])] }),
    );
    const rows = quotaDetails(native, context);
    expect(rows.map((row) => row.name)).toEqual([
      "local · Proxy · codex",
      "local · Shared · #1",
      "local · Billing",
      "remote · Codex",
    ]);
    expect(rows[0].windows[0].label).toBe("Fast · gpt-5 · Team");
    expect(rows[1]).toMatchObject({
      checkedAt: Date.parse(resetsAt),
      windows: [{ period: "other", label: "Requests", used: 100 }],
    });
    expect(rows[2].issue).toBe("probeFailed");
    expect(JSON.stringify(rows)).not.toContain("private");
  });

  it("passes cancellation to connected environments and distinguishes transport failures", async () => {
    const { signal } = new AbortController();
    const native = bridge(
      environment("A"),
      environment("B"),
      environment("C", { connected: false }),
    );
    const refresh = vi.mocked(native.refreshLimits);
    native.ready = false;
    expect(await refreshQuotas(native, signal)).toBe("offline");
    native.ready = true;
    await expect(refreshQuotas(native, AbortSignal.abort())).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(refresh).not.toHaveBeenCalled();
    refresh.mockRejectedValueOnce(new Error("private")).mockResolvedValue(undefined);
    expect(await refreshQuotas(native, signal)).toBe("partial");
    expect(refresh.mock.calls).toEqual([
      ["A", signal],
      ["B", signal],
    ]);
    expect(await refreshQuotas(native, signal)).toBe("requested");
    refresh.mockRejectedValue(new Error("private"));
    expect(await refreshQuotas(native, signal)).toBe("failed");
    const controller = new AbortController();
    const pending = refreshQuotas(native, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("localizes feedback and all native provider issues in every supported locale", () => {
    const { host } = setup();
    const { t } = quotaLabels(host);
    for (const key of [
      "pace",
      "noPace",
      "estimate",
      "lasts",
      "exhausted",
      "noRate",
      "rateHelp",
      "localUsage",
      "noSeries",
      "waiting",
      "table",
      "chart",
      "sampleTime",
      "clear",
      "cleared",
      "memory",
      "untagged",
      "work",
      "personal",
      "backup",
      "details",
      "low",
      "refreshing",
      "failed",
      "requested",
      "partial",
      "unsupported",
      "probeFailed",
      "needsUsageAccess",
      "missing",
      "unavailable",
      "offline",
      "settings",
      "monthly",
      "other",
      "remaining",
    ] as const) {
      host.setLocalePreference("en");
      const english = t(key);
      for (const locale of ["zh", "zh-TW", "ja", "ko"]) {
        host.setLocalePreference(locale);
        expect(t(key)).toBeTruthy();
        expect(t(key)).not.toBe(english);
      }
    }
  });
});

const minute = 60_000;
const now = Date.parse("2026-12-28T12:00:00Z");
const short = { period: "fiveHours", used: 60, resetsAt: now + 150 * minute } as const;
const weekly = { period: "weekly", used: 20, resetsAt: now + 7 * 24 * 30 * minute } as const;

describe("quota pace and composer", () => {
  it("uses reset-relative timing for a week, 5 hours and explicitly timed sessions", () => {
    expect(quotaPace(short, now)?.elapsed).toBe(50);
    expect(quotaPace(weekly, now)?.elapsed).toBe(50);
    expect(quotaPace({ ...short, period: "session", durationMs: 200 * minute }, now)?.elapsed).toBe(
      25,
    );
    expect(quotaPace({ ...short, period: "session" }, now)).toBeNull();
    expect(quotaPace({ ...short, resetsAt: null }, now)).toBeNull();
    expect(quotaPace({ ...short, resetsAt: now }, now)).toBeNull();
    expect(quotaPace({ ...short, resetsAt: now + 301 * minute }, now)).toBeNull();
  });
  it("compares depletion with reset using only recent checks from the active cycle", () => {
    expect(
      quotaPace(short, now, [
        [now - 30 * minute, 40],
        [now, 60],
      ])?.depletion,
    ).toBe(now + 60 * minute);
    expect(
      quotaPace(weekly, now, [
        [now - 120 * minute, 19],
        [now, 20],
      ])?.depletion,
    ).toBe(weekly.resetsAt);
    for (const values of [
      [],
      [[now, 60]],
      [
        [now - 2 * minute, 40],
        [now, 60],
      ],
      [
        [now - 151 * minute, 10],
        [now, 60],
      ],
      [
        [now - 120 * minute, 10],
        [now - 61 * minute, 60],
      ],
      [
        [now - 30 * minute, 60],
        [now, 60],
      ],
      [
        [now - 30 * minute, 80],
        [now, 60],
      ],
    ]) {
      expect(quotaPace(short, now, values as [number, number][])?.depletion).toBeNull();
    }
  });
  it("opens the current provider first and never chooses between ambiguous thread IDs", () => {
    const native = bridge();
    native.threads = [
      { id: "thread", provider: "codex", environmentId: "remote" },
    ] as NativeData["threads"];
    const rows = ["local", "remote"].map((environmentId) => ({
      name: "same",
      instanceId: "codex",
      environmentId,
      windows: [],
      checkedAt: null,
    }));
    const thread = quotaThread(native, "thread");
    expect(threadProvider(rows, thread)).toBe(rows[1]);
    expect(threadProvider([...rows, rows[1]], thread)).toBeUndefined();
    native.threads.push({ ...native.threads[0], environmentId: "local" });
    expect(quotaThread(native, "thread")).toBeUndefined();
    expect(threadProvider(rows, quotaThread(native, "missing"))).toBeUndefined();
  });
  it("keeps distinct rings, skips expired windows and honors explicit modes", () => {
    const monthly = { ...weekly, period: "monthly" } as const;
    const windows = [
      { ...short, resetsAt: now },
      short,
      { ...short, label: "other" },
      weekly,
      monthly,
    ];
    expect(composerWindows(windows, "both", now)).toEqual([short, weekly]);
    expect(composerWindows(windows, "auto", now)).toEqual([short, weekly]);
    expect(composerWindows(windows, "short", now)).toEqual([short]);
    expect(composerWindows(windows, "weekly", now)).toEqual([weekly]);
    expect(composerWindows([weekly], "short", now)).toEqual([]);
    expect(composerWindows([monthly], "both", now)).toEqual([]);
    expect(composerWindows([monthly], "auto", now)).toEqual([monthly]);
    const scoped = { ...weekly, modelIds: ["fast"] };
    expect(composerWindows([scoped], "weekly", now, "slow")).toEqual([]);
    expect(composerWindows([scoped], "weekly", now, "fast")).toEqual([scoped]);
  });
});

function memoryStore() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
  return { values, storage };
}

describe("quota history", () => {
  const { context } = setup();
  function rows(
    at: number,
    used: number,
    id = "private@example.test",
    env = "local",
    reset = short.resetsAt,
  ) {
    return quotaDetails(
      bridge(
        environment(env, {
          providers: [
            {
              ...provider([]),
              auth: { email: id, token: "sk-private-key" },
              usageLimits: {
                checkedAt: at,
                credentialFingerprint: "private-fingerprint",
                windows: [
                  { ...session, resetsAt: reset, usedPercent: used },
                  { ...week, usedPercent: used / 2 },
                ],
              },
            },
          ],
        }),
      ),
      context,
    );
  }
  it("persists bounded numeric samples and predefined tags without raw identifiers or credentials", async () => {
    const { storage, values } = memoryStore();
    const history = new QuotaHistory(storage, now);
    const first = rows(now - 10 * minute, 40);
    const observed = await history.observe(first, now);
    const key = observed.get(first[0].windows[0])!.account;
    expect(key).toBe(observed.get(first[0].windows[1])!.account);
    history.setTag(key, 2);
    history.setTag("private", 1);
    history.setTag(key, 500);
    await history.observe(first, now);
    expect(storage.setItem).toHaveBeenCalledTimes(2);
    const next = new QuotaHistory(storage, now);
    const current = rows(now, 60);
    const points = await next.observe(current, now);
    expect(next.tag(key)).toBe(2);
    expect(points.get(current[0].windows[0])?.samples).toEqual([
      [now - 10 * minute, 40],
      [now, 60],
    ]);
    expect(points.get(current[0].windows[1])?.samples).toEqual([
      [now - 10 * minute, 20],
      [now, 30],
    ]);
    const text = Array.from(values.values())[0];
    expect(text).not.toMatch(/private|codex|email|token|fingerprint|session|primary|local/i);
    expect(text.match(/"[^"]*"/g)?.every((value) => /^"[a-f0-9]{32}"$/.test(value))).toBe(true);
    const inFlight = next.observe(rows(now, 70), now);
    next.clear();
    expect((await inFlight).size).toBe(0);
    expect(next.tag(key)).toBe(0);
    expect(Array.from(values.values())).toEqual(["[[],[]]"]);
  });
  it("separates environments and switched provider accounts, rejects stale checks and splits refills", async () => {
    const h = new QuotaHistory(null, now);
    const read = async (...args: Parameters<typeof rows>) => {
      const current = rows(...args);
      return (await h.observe(current, now)).get(current[0].windows[0]);
    };
    const first = await read(now - 30 * minute, 10);
    expect((await read(now - 20 * minute, 11, "other"))?.account).not.toBe(first?.account);
    expect((await read(now - 20 * minute, 11, undefined, "remote"))?.account).not.toBe(
      first?.account,
    );
    expect((await read(now - 15 * minute, 20))?.samples).toHaveLength(2);
    expect(await read(now - 25 * minute, 13)).toBeUndefined();
    expect((await read(now - 10 * minute, 5))?.samples).toHaveLength(1);
    expect((await read(now, 8, undefined, undefined, now + 200 * minute))?.samples).toEqual([
      [now, 8],
    ]);
    expect(await read(now + 1, 15)).toBeUndefined();
  });
  it("never links unidentified accounts by display name, instance or array position", async () => {
    const history = new QuotaHistory(null, now);
    const providers = [
      { ...provider([]), auth: {}, usageLimits: { checkedAt: now, windows: [week] } },
    ];
    const sources = [
      { id: "source", checkedAt: now, quotaAccounts: [{ label: "name", windows: [week] }] },
    ];
    const rows = quotaDetails(bridge(environment("local", { providers, sources })), context);
    expect(rows).toHaveLength(2);
    expect((await history.observe(rows, now)).size).toBe(0);
  });
  it("records observed RPC checks even with all quota panels closed", async () => {
    const { feed, chunk } = setup();
    const at = Date.now();
    const post = (checkedAt: number, used: number) => {
      const value = snapshot("test", [{ ...week, usedPercent: used }]);
      Object.assign(value.config.providers[0].usageLimits, { checkedAt });
      chunk([value]);
    };
    const observed = vi.spyOn(feed.history, "observe");
    post(at - 10 * minute, 10);
    await observed.mock.results[0].value;
    post(at, 20);
    const data = await observed.mock.results[1].value;
    expect(data.get(feed.details[0].windows[0])?.samples).toEqual([
      [at - 10 * minute, 10],
      [at, 20],
    ]);
  });

  it("isolates source accounts across reorderings and ignores ambiguous or missing IDs", async () => {
    const h = new QuotaHistory(null, now);
    const read = async (ids: string[], at: number) => {
      const current = quotaDetails(
        bridge(
          environment("local", {
            sources: [
              {
                id: "private-source",
                label: "Shared",
                checkedAt: at,
                quotaAccounts: ids.map((id, i) => ({
                  id,
                  label: "Same",
                  windows: [{ ...week, usedPercent: (at === now ? 40 : 10) + i }],
                })),
              },
            ],
          }),
        ),
        context,
      );
      const data = await h.observe(current, now);
      return current.map((row) => data.get(row.windows[0])?.samples);
    };
    await read(["a", "b"], now - 10 * minute);
    expect(await read(["b", "a", ""], now)).toEqual([
      [
        [now - 10 * minute, 11],
        [now, 40],
      ],
      [
        [now - 10 * minute, 10],
        [now, 41],
      ],
      undefined,
    ]);
    expect(await read(["a", "a"], now)).toEqual([undefined, undefined]);
  });
  it("limits series and samples and tolerates corrupt or blocked storage", async () => {
    const { storage, values } = memoryStore();
    values.set("t3hud.quota.v1", "{bad");
    const h = new QuotaHistory(storage, now);
    for (let i = 0; i < 200; i++) await h.observe(rows(now - (200 - i) * 3 * minute, i / 2), now);
    const read = () => JSON.parse(Array.from(values.values())[0])[0];
    expect(read()[0][2].length).toBeLessThanOrEqual(180);
    for (let i = 0; i < 40; i++) await h.observe(rows(now, 10, String(i)), now);
    expect(read()).toHaveLength(64);
    storage.setItem.mockImplementation(() => {
      throw new Error("blocked");
    });
    expect((await h.observe(rows(now, 15, "more"), now)).size).toBe(2);
    expect(h.persistent).toBe(false);
    h.dispose();
    expect((await h.observe(rows(now, 30), now)).size).toBe(0);
  });
});
