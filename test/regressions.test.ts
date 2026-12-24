import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { formatDuration, TpsStore } from "../src/core/tps-engine.ts";
import type { StorageLike } from "../src/core/types.ts";
import { throttle } from "../src/ui/throttle.ts";
import { fmtTime } from "../src/ui/TpsCurveChart.tsx";

const HISTORY_KEY = "t3code-tps:model-history:v1";
const base = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const memStorage = (seed: Record<string, string> = {}): StorageLike => {
  const map = new Map(Object.entries(seed));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};
const historyEntry = (i: number, completedAtMs: number) => ({
  turnId: `recent-${i}`,
  threadId: "recent",
  model: "m",
  outputTokens: 100,
  genMs: 1000,
  decodeMs: 1000,
  decodeTps: 100,
  genTps: 100,
  completedAtMs,
});
const subscribe = (store: TpsStore, id: string, threadId: string) =>
  store.handleOutboundMessage(
    JSON.stringify({
      _tag: "Request",
      id,
      tag: "orchestration.subscribeThread",
      payload: { threadId },
    }),
  );
const chunk = (requestId: string, value: unknown) =>
  JSON.stringify({ _tag: "Chunk", requestId, values: [value] });
const turn = (threadId: string, startedAt: number) => ({
  id: `${threadId}-turn`,
  threadId,
  ordinal: 1,
  status: "completed",
  model: "m",
  startedAt: iso(startedAt),
  completedAt: iso(startedAt + 5000),
  turnTokenUsage: { usageStatus: "complete", inputTokens: 10, outputTokens: 500 },
});

describe("store regressions", () => {
  it("does not parse frames the host classified as noise", () => {
    const store = new TpsStore();
    const parse = vi.spyOn(JSON, "parse");
    try {
      store.handleInboundMessage('{"_tag":"Chunk","requestId":"1","values":[]}', null);
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it("keeps recent history when an old thread's snapshot is replayed", () => {
    const full = Array.from({ length: 200 }, (_, i) => historyEntry(i, base + i * 1000));
    const store = new TpsStore({ storage: memStorage({ [HISTORY_KEY]: JSON.stringify(full) }) });
    const ingest = (threadId: string, at: number) => {
      subscribe(store, threadId, threadId);
      const projection = { thread: { id: threadId }, providerTurns: [turn(threadId, at)] };
      store.handleInboundMessage(chunk(threadId, { kind: "snapshot", projection }));
    };
    ingest("old", base - 86_400_000);
    expect(store.history).toHaveLength(200);
    expect(store.history[0].turnId).toBe("recent-0");
    expect(store.getHistoryVersion()).toBe(0);

    ingest("new", base + 86_400_000);
    expect(store.history).toHaveLength(200);
    expect(store.history[0].turnId).toBe("recent-1");
    expect(store.history[199].turnId).toBe("new-turn");
  });

  it("ignores malformed persisted history entries", () => {
    const raw = JSON.stringify([null, 3, {}, historyEntry(1, base)]);
    const store = new TpsStore({ storage: memStorage({ [HISTORY_KEY]: raw }) });
    expect(store.history.map((h) => h.turnId)).toEqual(["recent-1"]);
  });

  it("refreshes the summary after a title-only thread.updated event", () => {
    const store = new TpsStore();
    subscribe(store, "r", "t");
    const update = (title: string) =>
      store.handleInboundMessage(
        chunk("r", { kind: "event", event: { type: "thread.updated", payload: { title } } }),
      );
    update("Before");
    expect(store.getThreadSummary("t").title).toBe("Before");
    update("After");
    expect(store.getThreadSummary("t").title).toBe("After");
  });

  it("forgets requests that exit with a failure", () => {
    const store = new TpsStore();
    subscribe(store, "r", "t");
    store.handleInboundMessage(
      JSON.stringify({ _tag: "Exit", requestId: "r", exit: { _tag: "Failure" } }),
    );
    expect(store.requestToThread.size).toBe(0);
  });
});

describe("host regressions", () => {
  it("still sends the app's frame when the outbound tap throws", () => {
    const sent: unknown[] = [];
    class FakeWS {
      addEventListener() {}
      send(data: unknown) {
        sent.push(data);
      }
    }
    const g = { WebSocket: FakeWS } as unknown as typeof globalThis;
    const host = createPluginHost({ storage: null, windowObj: null, documentObj: null });
    host.installWebSocketTap(g);
    host.emitOutbound = () => {
      throw new Error("boom");
    };
    new g.WebSocket("ws://x").send("payload");
    expect(sent).toEqual(["payload"]);
  });
});

describe("time labels", () => {
  it("carries rounded seconds into minutes", () => {
    expect(fmtTime(59.7, true)).toBe("1m");
    expect(fmtTime(119.7, true)).toBe("2m");
    expect(fmtTime(90, true)).toBe("1m 30s");
    expect(fmtTime(59.97)).toBe("1m 0s");
    expect(fmtTime(12.34)).toBe("12.3s");
    expect(formatDuration(59_960)).toBe("1m 0s");
    expect(formatDuration(59_900)).toBe("59.9s");
  });
});

describe("throttle", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("fires on the leading edge, coalesces bursts, and always delivers the last call", () => {
    const fn = vi.fn();
    const run = throttle(fn, 100);
    for (let i = 0; i < 5; i++) run();
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("drops the trailing call after cancel", () => {
    const fn = vi.fn();
    const run = throttle(fn, 100);
    run();
    run();
    run.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
