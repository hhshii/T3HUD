import { describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { installQuota, quotaFeed } from "../src/core/quota.ts";
import { quotaLabels } from "../src/ui/QuotaPanel.tsx";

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
  let feed!: ReturnType<typeof quotaFeed>;
  host.registerPlugin({
    id: "quota",
    setup(ctx) {
      feed = quotaFeed(ctx);
      return installQuota(ctx);
    },
  });
  const chunk = (values: unknown[], connection?: object) =>
    host.emitInbound(JSON.stringify({ _tag: "Chunk", requestId: "1", values }), connection);
  return { host, feed, chunk };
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
    chunk([{ type: "providerStatuses", payload: { providers: [] } }]);
    expect(feed.rows).toEqual([]);
  });

  it("prefers shared windows and never invents missing usage", () => {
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
    expect(feed.rows).toEqual([]);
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
