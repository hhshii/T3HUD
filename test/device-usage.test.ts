import { LOCALE_OPTIONS } from "../src/ui/i18n.ts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  combineDevices,
  deviceRange,
  deviceStorageKey,
  deviceTokens,
  exportDevice,
  importDevice,
  loadDevices,
  maxDeviceBytes,
  parseDevice,
  readDevice,
  removeDevice,
  type DeviceReport,
} from "../src/core/device-usage.ts";
import { deviceMessages } from "../src/ui/device-usage-labels.ts";
import type { StorageLike } from "../src/core/types.ts";

const source = "00000000-0000-4000-8000-000000000001";
const date = "2026-10-31";
const next = "2026-11-01";
const range = { sinceDay: date, untilDay: next };
const counts = { model: "gpt-5.4", records: 2, input: 50, read: 10, write: 5, output: 20 };
function day(day = date, readAt = 100, partial = false, models = [counts]) {
  return { day, readAt, partial, models };
}
function file(days = [day()], id = source, timeZone = "UTC") {
  return { format: "t3hud-device-usage-v1", source: id, timeZone, days };
}
function memory() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}
const raw = {
  contractVersion: 6,
  timeZone: "UTC",
  readAt: "2026-11-01T12:00:00Z",
  ...range,
  sources: [
    {
      fingerprint: {
        provider: "codex",
        physicalSourceId: "private-id",
        resolvedHomePath: "/private/user",
      },
    },
  ],
  buckets: ["gpt-5.4", "secret@example.org", "gpt-5.4/sk-123", "session-id"].map((model) => ({
    day: date,
    provider: "codex",
    model,
    records: 2,
    unpricedRecords: 0,
    sourcePath: "/private/user",
    costUsd: 2.375,
    costSource: "providerReported",
    totals: {
      uncachedInputTokens: 50,
      cachedInputTokens: 10,
      cacheCreationTokens: 5,
      outputTokens: 20,
      reasoningTokens: 8,
    },
  })),
};
function read(data: Record<string, unknown>) {
  return new Promise<DeviceReport | null>((resolve) => {
    readDevice({ usage: async () => data }, "env", range, false, resolve);
  });
}

describe("native device usage", () => {
  it("distinguishes an empty complete day from a failed scan and respects the source calendar", () => {
    const at = Date.parse("2026-11-01T00:30:00Z");
    expect(deviceRange(at, "today", "America/Los_Angeles")).toEqual({
      sinceDay: date,
      untilDay: date,
    });
    expect(deviceRange(at, "today", "Asia/Tokyo")).toEqual({ sinceDay: next, untilDay: next });
    const days = [day(date, 100, true, []), day(next, 100, false, [])];
    expect(combineDevices([file(days)], range, "UTC")).toMatchObject({
      covered: 1,
      expected: 2,
      partial: true,
      total: { records: 0 },
    });
    expect(combineDevices([file(days)], { sinceDay: date, untilDay: date }, "UTC").covered).toBe(0);
  });
  it("uses the requested native environment and range, leaving only per-model counts and coverage", async () => {
    const usage = vi.fn(async () => ({
      ...raw,
      buckets: [...raw.buckets, raw.buckets[0], { ...raw.buckets[0], provider: "other" }],
    }));
    const report = await new Promise<DeviceReport | null>((resolve) => {
      readDevice({ usage }, "private-env", range, true, resolve);
    });
    expect(usage).toHaveBeenCalledWith("private-env", date, next, true, expect.any(AbortSignal));
    expect(report?.days[0].models[0]).toEqual({
      ...counts,
      records: 4,
      input: 100,
      read: 20,
      write: 10,
      output: 40,
    });
    expect(report?.days[1]).toMatchObject({ day: next, partial: false, models: [] });
    expect(report?.days[0].models).toHaveLength(4);
    const storage = memory();
    const { text } = await exportDevice(storage, "private-env", report!);
    expect(parseDevice(text).days).toEqual(report?.days);
    const all = text + JSON.stringify([...storage.values]);
    for (const token of [
      "codex",
      "session-id",
      "private",
      "email",
      "secret",
      "@",
      "/sk-",
      "cost",
      "2.375",
      "reasoningTokens",
      "threadId",
    ])
      expect(all).not.toContain(token);
    expect(deviceTokens(combineDevices([report!], range, "UTC").total)).toBe(425);
  });
  it("marks access restrictions, in-progress scans, filters and invalid records as partial", async () => {
    for (const flags of [
      { sources: [{ status: "failed" }] },
      { sources: [{ refreshing: true }] },
      { modelFilter: "x" },
      { accessRequests: [{ provider: "codex" }] },
      { buckets: [{}] },
    ]) {
      const report = await read({ ...raw, ...flags });
      expect(report?.days.every((d) => d.partial)).toBe(true);
    }
    expect(await read({ ...raw, untilDay: date })).toBeNull();
    expect(await read({ ...raw, contractVersion: 99 })).toBeNull();
    await new Promise<void>((resolve) => {
      readDevice(
        {
          usage: async () => {
            throw new Error("offline");
          },
        },
        "env",
        range,
        false,
        (result) => {
          expect(result).toBeNull();
          resolve();
        },
      );
    });
  });
  it("aborts the request and ignores a late response", async () => {
    const done = vi.fn();
    let signal: AbortSignal | undefined;
    const stop = readDevice(
      {
        usage: async (_id, _from, _to, _refresh, s) => {
          signal = s;
          return raw;
        },
      },
      "env",
      range,
      false,
      done,
    );
    stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(signal?.aborted).toBe(true);
    expect(done).not.toHaveBeenCalled();
  });
});

describe("portable summaries", () => {
  it("keeps stable opaque per-installation environment IDs, rejects own files even after a remount", async () => {
    const a = memory(),
      b = memory();
    const exported = await exportDevice(a, "/user@example.org", file());
    expect((await exportDevice(a, "/user@example.org", file([day(next)]))).source).toBe(
      exported.source,
    );
    expect((await exportDevice(a, "other", file())).source).not.toBe(exported.source);
    expect((await exportDevice(b, "/user@example.org", file())).source).not.toBe(exported.source);
    expect(() => importDevice({ ...a }, exported.text)).toThrow("own");
    expect(loadDevices(a)).toEqual([]);
    expect(importDevice(b, exported.text).changed).toBe(1);
    expect(importDevice(b, exported.text).changed).toBe(0);
    expect(loadDevices({ ...b })).toEqual([parseDevice(exported.text)]);
  });
  it("merges shared folder files once, skips own summaries and rolls back invalid batches", async () => {
    const storage = memory();
    const own = await exportDevice(storage, "local", file());
    const a = JSON.stringify(file());
    const newer = JSON.stringify(file([day(date, 200)]));
    const b = JSON.stringify(file([day(next)], crypto.randomUUID()));
    const success = importDevice(storage, [a, own.text, newer, a, b]);
    expect(success.changed).toBe(2);
    expect(success.sources).toHaveLength(2);
    expect(success.devices[0].days[0].readAt).toBe(200);
    expect(importDevice(storage, [b, newer, a]).changed).toBe(0);
    const before = storage.getItem(deviceStorageKey);
    const extra = JSON.stringify(file([day(next)]));
    const conflict = JSON.stringify(file([day()], source, "Asia/Tokyo"));
    expect(() => importDevice(storage, [extra, conflict])).toThrow("zone");
    expect(() => importDevice(storage, [extra, "{}"])).toThrow("invalid");
    expect(storage.getItem(deviceStorageKey)).toBe(before);
  });
  it("replaces whole overlapping days, protects complete data and allows corrected zero days", () => {
    const storage = memory();
    const save = (days: ReturnType<typeof day>[]) =>
      importDevice(storage, JSON.stringify(file(days)));
    expect(save([day(date, 100, true), day(next)]).changed).toBe(2);
    expect(save([day(date, 90), day(next, 200, true)]).changed).toBe(1);
    expect(save([day(date, 80), day(next, 101, false, [])]).changed).toBe(1);
    expect(loadDevices(storage)[0].days).toEqual([day(date, 90), day(next, 101, false, [])]);
    expect(() =>
      importDevice(storage, JSON.stringify(file([day()], source, "Asia/Tokyo"))),
    ).toThrow("zone");
    expect(loadDevices(storage)[0].days[1].models).toHaveLength(0);
  });
  it("compares reports by date and model, excludes other time zones and removes one source", () => {
    const storage = memory();
    const a = file([day(date, 100, false, [counts, { ...counts, model: "gpt-5" }]), day(next)]);
    const b = file([day()], crypto.randomUUID());
    const c = file([day()], crypto.randomUUID(), "Asia/Tokyo");
    for (const item of [a, b, c]) importDevice(storage, JSON.stringify(item));
    const reports = loadDevices(storage);
    const sum = combineDevices(reports, range, "UTC");
    expect(sum).toMatchObject({ covered: 3, expected: 6, partial: true, total: { records: 8 } });
    expect(sum.models[0].records).toBe(6);
    const filtered = combineDevices(reports, { sinceDay: date, untilDay: date }, "UTC", "gpt-5");
    expect(filtered.total.records).toBe(2);
    expect(deviceTokens(filtered.total)).toBe(85);
    expect(removeDevice(storage, b.source)).toEqual([a, c]);
    expect(loadDevices(storage)).toEqual([a, c]);
    expect(combineDevices([a], range, "UTC").partial).toBe(false);
  });
  it("rejects malformed, duplicate, private or oversized data without changing storage", () => {
    const storage = memory();
    importDevice(storage, JSON.stringify(file()));
    const before = storage.getItem(deviceStorageKey);
    const nested = (row: object) => ({
      ...file(),
      days: [{ ...day(), models: [{ ...counts, ...row }] }],
    });
    for (const data of [
      null,
      { ...file(), format: "v2" },
      { ...file(), source: "any" },
      { ...file(), path: "private" },
      file([day("2026-02-30")]),
      file([day(), day()]),
      file([day(date, 1, false, [counts, counts])]),
      file([day()], source, "abc/def"),
      nested({ input: -1 }),
      nested({ records: 0 }),
      nested({ input: 1.5 }),
      nested({ read: Number.MAX_SAFE_INTEGER }),
      nested({ model: "/private/id" }),
      nested({ model: "me@example.com" }),
      nested({ model: "gpt-5-customer" }),
      nested({ costUsd: 1 }),
      nested({ __extra: 1 }),
    ]) {
      expect(() => importDevice(storage, JSON.stringify(data))).toThrow();
    }
    expect(() => parseDevice(" ".repeat(maxDeviceBytes + 1))).toThrow("limit");
    expect(storage.getItem(deviceStorageKey)).toBe(before);
  });
  it("enforces storage bounds and fails closed on quota errors", async () => {
    const storage = memory();
    for (let i = 0; i < 16; i++)
      importDevice(storage, JSON.stringify(file([day()], crypto.randomUUID())));
    expect(() => importDevice(storage, JSON.stringify(file()))).toThrow("limit");
    expect(loadDevices(storage)).toHaveLength(16);
    const days = Array.from({ length: 367 }, (_, i) =>
      day(new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10)),
    );
    expect(() => parseDevice(JSON.stringify(file(days)))).toThrow("limit");
    const full: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    };
    await expect(exportDevice(full, "env", file())).rejects.toThrow("full");
    expect(() => importDevice(full, JSON.stringify(file()))).toThrow("full");
    storage.setItem(deviceStorageKey, "malformed");
    expect(() => loadDevices(storage)).toThrow();
    expect(() => importDevice(storage, JSON.stringify(file()))).toThrow();
    expect(storage.getItem(deviceStorageKey)).toBe("malformed");
  });
  it("provides all supported languages", () => {
    expect(Object.keys(deviceMessages)).toEqual(Object.keys(LOCALE_OPTIONS));
    for (const messages of Object.values(deviceMessages))
      expect(Object.values(messages).every(Boolean)).toBe(true);
  });
});
