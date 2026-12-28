import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { formatDuration, TpsStore } from "../src/core/tps-engine.ts";
import type { StorageLike } from "../src/core/types.ts";
import { throttle } from "../src/ui/throttle.ts";
import { fmtTime } from "../src/ui/TpsCurveChart.tsx";

const HISTORY_KEY = "t3code-tps:model-history:v2";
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

function connected() {
  let clock = base + 1000;
  const store = new TpsStore({ now: () => clock });
  const host = createPluginHost({ storage: null, documentObj: null, windowObj: null });
  host.registerPlugin({
    id: "tps",
    setup(ctx) {
      ctx.onRpcOutbound((...args) => store.handleOutboundMessage(...args));
      ctx.onRpcInbound((...args) => store.handleInboundMessage(...args));
    },
  });
  const open = (id: string) =>
    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        tag: "orchestration.subscribeThread",
        id,
        payload: { threadId: id },
      }),
    );
  open("main");
  const send = (...values: unknown[]) =>
    host.emitInbound(JSON.stringify({ _tag: "Chunk", requestId: "main", values }));
  const update = (type: string, payload: unknown) =>
    send({ kind: "event", event: { type, payload } });
  return {
    store,
    host,
    open,
    send,
    update,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const running = { id: "turn", status: "running", startedAt: iso(base) };
const delta = {
  kind: "text-delta",
  target: "message",
  id: "msg",
  chunk: "abcd".repeat(10),
  offset: 0,
};

describe("RPC to HUD", () => {
  it("keeps the last five completed cache rates in order, including missing and zero readings", () => {
    const { send, store, update } = connected();
    const providerTurns = [4, 5, null, 0, 9, 10].map((cachedInputTokens, index) => ({
      ...turn("main", base),
      id: String(index),
      ordinal: index + 1,
      turnTokenUsage: { inputTokens: 10, cachedInputTokens },
    }));
    send({
      kind: "snapshot",
      projection: {
        providerTurns: [
          ...providerTurns,
          { ...providerTurns[0], id: "dropped", ordinal: 7, promptDropped: true },
          { ...running, ordinal: 8 },
        ],
      },
    });
    const first = store.getThreadSummary();
    expect(first.recentCompletedTurns.map((row) => row.cacheHitRate)).toEqual([
      0.5,
      null,
      0,
      0.9,
      1,
    ]);
    expect(first.session.cacheHitRate).toBeNull();
    update("provider-turn.updated", {
      id: running.id,
      status: "completed",
      turnTokenUsage: { inputTokens: 10, cachedInputTokens: 3 },
    });
    const next = store.getThreadSummary().recentCompletedTurns;
    expect(next.map((row) => row.cacheHitRate)).toEqual([null, 0, 0.9, 1, 0.3]);
  });

  it("uses the first applicable context limit and clamps remaining tokens after crossing it", () => {
    const { update, store } = connected();
    const budget = (contextUsage: object) => {
      update("provider-thread.updated", { id: "pt", contextUsage });
      return store.getThreadSummary().session.contextBudget;
    };
    expect(budget({ maxTokens: 100 })).toBeNull();
    expect(budget({ usedTokens: 25, maxTokens: 0 })).toBeNull();
    expect(budget({ usedTokens: 0, autoCompactThreshold: 80 })).toEqual({
      limit: 80,
      remaining: 80,
      compactFirst: true,
    });
    expect(budget({ usedTokens: 85, maxTokens: 100, autoCompactThreshold: 80 })).toEqual({
      limit: 80,
      remaining: 0,
      compactFirst: true,
    });
    expect(budget({ usedTokens: 85, maxTokens: 100, autoCompactThreshold: 120 })).toEqual({
      limit: 100,
      remaining: 15,
      compactFirst: false,
    });
  });

  it("handles mixed terminal and thread events and updates only the affected thread version", () => {
    const { store, send } = connected();
    const terminal = { kind: "terminal-output", data: "output" };
    send(terminal);
    expect(store.getThreadVersion()).toBe(0);
    send(terminal, { kind: "event", event: { type: "provider-turn.updated", payload: running } });
    const initial = store.getThreadVersion();
    expect(initial).toBeGreaterThan(0);
    send(terminal, delta);
    expect(store.getThreadVersion("main")).toBeGreaterThan(initial);
    expect(store.getThreadVersion("side")).toBe(0);
    expect(store.getThreadSummary().currentTurn).toMatchObject({
      outputTokens: 10,
      sparkBars: null,
    });
  });
  it("keeps a blank reasoning placeholder out of visible decode timing", () => {
    const { store, send } = connected();
    const row = {
      ...turn("main", base),
      turnTokenUsage: { usageStatus: "complete", outputTokens: 500, reasoningTokens: 300 },
    };
    const item = { providerTurnId: row.id, status: "completed" };
    send({
      kind: "snapshot",
      projection: {
        providerTurns: [row],
        turnItems: [
          {
            ...item,
            id: "hidden",
            type: "reasoning",
            text: "",
            startedAt: iso(base + 500),
            completedAt: iso(base + 3000),
          },
          {
            ...item,
            id: "reply",
            type: "assistant_message",
            text: "ok",
            startedAt: iso(base + 3000),
            completedAt: iso(base + 5000),
          },
        ],
      },
    });
    expect(store.getThreadSummary().currentTurn).toMatchObject({
      decodeTokens: 200,
      decodeMs: 2000,
      decodeTps: 100,
    });
  });

  it("does not rank entirely hidden output as visible decoding", () => {
    const { store, send } = connected();
    const row = {
      ...turn("main", base),
      turnTokenUsage: { usageStatus: "complete", outputTokens: 300, reasoningTokens: 300 },
    };
    send({ kind: "snapshot", projection: { providerTurns: [row] } });
    expect(store.getThreadSummary().currentTurn).toMatchObject({
      outputTokens: 300,
      decodeTokens: 0,
      displayTps: 0,
    });
    expect(store.getModelLeaderboard()).toEqual([]);
  });
  it("isolates identical request IDs from concurrent sockets and interrupts", () => {
    class Socket extends EventTarget {
      send(_data: string) {}
    }
    const { host, store } = connected();
    const target = { WebSocket: Socket } as unknown as typeof globalThis;
    host.installWebSocketTap(target);
    const open = (threadId: string) => {
      const socket = new target.WebSocket("ws://example.invalid");
      socket.send(
        JSON.stringify({
          _tag: "Request",
          id: 1,
          tag: "orchestration.subscribeThread",
          payload: { threadId },
        }),
      );
      return socket;
    };
    const left = open("left"),
      right = open("right");
    const receive = (socket: WebSocket, value: object) =>
      socket.dispatchEvent(new MessageEvent("message", { data: chunk("1", value) }));
    const start = { kind: "event", event: { type: "provider-turn.updated", payload: running } };
    receive(left, start);
    receive(right, start);
    left.send(JSON.stringify({ _tag: "Interrupt", requestId: 1 }));
    receive(left, delta);
    receive(right, delta);
    expect(store.getThreadSummary("left").currentTurn?.outputTokens).toBe(0);
    expect(store.getThreadSummary("right").currentTurn?.outputTokens).toBe(10);
  });
  it("preserves each lazy turn list across later frames and simultaneous active turns", () => {
    const { store, send, advance, update } = connected();
    const turns = [
      { ...running, id: "first", ordinal: 1 },
      { ...running, id: "second", ordinal: 2 },
    ];
    const items = turns.map(({ id }) => ({
      id: "row-" + id,
      providerTurnId: id,
      type: "assistant_message",
      messageId: id,
    }));
    send({ kind: "snapshot", projection: { providerTurns: turns, turnItems: items } });
    send({ ...delta, id: "first" });
    const early = store.getThreadSummary();
    advance(1000);
    send({ ...delta, id: "second" });
    const later = store.getThreadSummary();
    update("provider-turn.updated", { id: "first", promptDropped: true });
    expect(early.currentTurn?.turnId).toBe("second");
    expect(early.turns.map((t) => t.outputTokens)).toEqual([0, 10]);
    expect(later.turns.map((t) => t.outputTokens)).toEqual([10, 10]);
    expect(store.getThreadSummary().turns.map((t) => t.turnId)).toEqual(["second"]);
  });
  it("links separately observed message and item streams before applying a replay", () => {
    const { store, update, send } = connected();
    update("provider-turn.updated", running);
    update("turn-item.updated", {
      type: "assistant_message",
      id: "mirror",
      providerTurnId: "turn",
    });
    send(delta);
    send({ ...delta, mirrorItemId: "mirror" });
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(10);
    send({ ...delta, mirrorItemId: "mirror", offset: 40 });
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(20);
  });
  it("reconciles two populated text streams when the mirror ID arrives late", () => {
    const { store, send, update, advance } = connected();
    update("provider-turn.updated", running);
    send(delta);
    const first = store.getThreadSummary();
    advance(100);
    update("turn-item.updated", {
      id: "mirror",
      type: "assistant_message",
      providerTurnId: running.id,
      text: delta.chunk,
    });
    send({ ...delta, id: "another", chunk: "中文汉" });
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(22);
    send({ ...delta, mirrorItemId: "mirror" });
    expect(store.getThreadSummary().currentTurn).toMatchObject({
      outputTokens: 12,
      rollingTps: 12,
    });
    expect(first.currentTurn?.tpsSeries[0].cumulativeTokens).toBe(10);
    advance(900);
    expect(store.getThreadSummary().currentTurn?.rollingTps).toBe(2);
    send({ ...delta, offset: 40 });
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(22);
  });
  it("preserves tool counts from snapshots without the matching turn page", () => {
    const { store, send } = connected();
    const item = { type: "command_execution", id: "call", providerTurnId: "other-page" };
    send({ kind: "snapshot", projection: { turnItems: [item], visibleTurnItems: [{ item }] } });
    expect(store.getThreadSummary().session.toolUses).toBe(1);
  });
  it("excludes hidden reasoning time on completion even after live usage updates", () => {
    const { store, update, send, advance } = connected();
    update("provider-turn.updated", {
      ...running,
      tokenUsage: { outputTokens: 800, reasoningOutputTokens: 800, updatedAt: iso(base + 1000) },
    });
    advance(9000);
    send(delta);
    advance(2000);
    update("provider-turn.updated", {
      id: "turn",
      status: "completed",
      completedAt: iso(base + 12000),
      turnTokenUsage: { outputTokens: 1000, reasoningTokens: 800 },
    });
    expect(store.getThreadSummary().currentTurn).toMatchObject({
      decodeTps: 100,
      decodeMs: 2000,
      decodeTokens: 200,
    });
  });
  it("keeps the first text of each step after more than 8,192 batches", () => {
    const { store, update, send, advance } = connected();
    update("provider-turn.updated", running);
    send(delta);
    advance(4000);
    update("turn-item.updated", {
      id: "tool",
      providerTurnId: "turn",
      status: "completed",
      type: "command_execution",
      startedAt: iso(base + 2000),
      completedAt: iso(base + 4000),
    });
    advance(10000);
    const values = Array.from({ length: 10000 }, (_, i) => ({
      ...delta,
      id: "after-tool",
      offset: i * 4,
      chunk: "abcd",
      occurredAt: iso(base + 5000 + i),
    }));
    send(...values);
    const metric = store.getThreadSummary().currentTurn!;
    expect(metric.ttftMs).toBe(1000);
    expect(metric.decodeMs).toBe(11000);
    expect(metric.rollingTps).toBe(999);
    expect(metric.outputTokens).toBe(10010);
    expect(metric.tpsSeries.length).toBeLessThanOrEqual(242);
  });
  it("coalesces simultaneous deltas and evicts them at the one second boundary", () => {
    const { store, send, update, advance } = connected();
    update("provider-turn.updated", running);
    send(...Array.from({ length: 2000 }, (_, i) => ({ ...delta, offset: i * 40 })));
    expect(store.getThreadSummary().currentTurn?.rollingTps).toBe(20000);
    advance(1000);
    expect(store.getThreadSummary().currentTurn?.rollingTps).toBe(0);
  });
  it("never copies a previous provider's identity after an explicit switch", () => {
    const { store, update } = connected();
    update("provider-thread.updated", { id: "one", nativeThreadRef: "old" });
    update("thread.provider-switched", { activeProviderThreadId: "two" });
    expect(store.getSessionIdentity("main")).toBeNull();
    update("provider-thread.updated", { id: "two", nativeThreadRef: "new" });
    update("provider-thread.updated", { id: "one", status: "archived", nativeThreadRef: "old" });
    expect(store.getThreadSummary().sessionId).toBe("new");
    update("provider-thread.updated", { id: "two", nativeThreadRef: null });
    expect(store.getSessionIdentity("main")).toBeNull();
  });
  it("ignores late or conflicting usage counters without losing increments on the next step", () => {
    const { store, update, advance } = connected();
    update("provider-turn.updated", running);
    const usage = (offset: number, outputTokens: number) =>
      update("provider-turn.updated", {
        id: running.id,
        tokenUsage: { outputTokens, updatedAt: iso(base + offset) },
      });
    usage(500, 100);
    usage(400, 80);
    usage(500, 75);
    advance(500);
    usage(1400, 120);
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(120);
    usage(1450, 5);
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(125);
  });
  it("retains the last output counter when a usage event contains just the context size", () => {
    const { store, update } = connected();
    update("provider-turn.updated", running);
    for (const [index, outputTokens] of [20, undefined, 25].entries()) {
      update("provider-turn.updated", {
        id: running.id,
        tokenUsage: { outputTokens, usedTokens: 200 + index, updatedAt: iso(base + index) },
      });
    }
    const result = store.getThreadSummary();
    expect(result.session.contextUsedTokens).toBe(202);
    expect(result.currentTurn?.outputTokens).toBe(25);
  });
  it("binds statistics only to the final reply while preserving navigation by message ID", () => {
    const { store, update } = connected();
    update("provider-turn.updated", running);
    const item = (messageId: string, phase?: string) =>
      update("turn-item.updated", {
        id: "item-" + messageId,
        type: "assistant_message",
        messageId,
        providerTurnId: "turn",
        phase,
        text: "hello",
        startedAt: iso(base + 500),
      });
    item("note", "commentary");
    item("partial", "partial_answer");
    expect(store.getTurnByMessageId("note", "main", true)).toBeNull();
    expect(store.getTurnByMessageId("partial", "main", true)).toBeNull();
    item("answer", "final_answer");
    item("older");
    expect(store.getTurnByMessageId("answer", "main", true)?.turnId).toBe("turn");
    expect(store.getTurnByMessageId("older", "main", true)).toBeNull();
    expect(store.getTurnByMessageId("note", "main")?.turnId).toBe("turn");
  });

  it("uses the latest visible answer for older clients without message phases", () => {
    const { store, send } = connected();
    const turnItems = ["last", "first"].map((messageId, i) => ({
      id: "row" + i,
      providerTurnId: "main-turn",
      type: "assistant_message",
      messageId,
      startedAt: iso(base + (2 - i) * 1000),
    }));
    send({ kind: "snapshot", projection: { providerTurns: [turn("main", base)], turnItems } });
    expect(store.getTurnByMessageId("first", "main", true)).toBeNull();
    expect(store.getTurnByMessageId("last", "main", true)?.turnId).toBe("main-turn");
  });
  it("releases completed and interrupted subscriptions without routing late text to another chat", () => {
    const { host, store, open, update } = connected();
    update("provider-turn.updated", running);
    open("side");
    host.emitInbound(
      JSON.stringify({ _tag: "Exit", requestId: "side", exit: { _tag: "Failure" } }),
    );
    expect(store.requestToThread.has("side")).toBe(false);
    open("other");
    host.emitOutbound(JSON.stringify({ _tag: "Interrupt", requestId: "other" }));
    store.setActiveThreadId("main");
    host.emitInbound(chunk("other", delta));
    expect(store.getThreadSummary("main").currentTurn?.outputTokens).toBe(0);
  });

  it("handles the desktop metadata and provider switch events", () => {
    const { store, update } = connected();
    update("provider-thread.updated", { id: "pt", nativeThreadRef: "sid" });
    update("provider-thread.updated", { id: "pt2", nativeThreadRef: "sid2" });
    update("thread.metadata-updated", { title: "Renamed" });
    update("thread.provider-switched", { activeProviderThreadId: "pt" });
    update("thread.model-selection-updated", { modelSelection: { model: "vendor/model" } });
    expect(store.getThreadSummary()).toMatchObject({
      title: "Renamed",
      model: "model",
      sessionId: "sid",
    });
  });

  it("deduplicates text across mirror item, message and snapshot representations", () => {
    const { store, send, update } = connected();
    update("provider-turn.updated", running);
    send({ ...delta, mirrorItemId: "item" }, delta);
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(10);
    send({ ...delta, id: "msg2" });
    send({ ...delta, id: "msg2", mirrorItemId: "item2" });
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(20);
    update("turn-item.updated", {
      type: "assistant_message",
      id: "item2",
      messageId: "msg2",
      text: delta.chunk,
    });
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(20);
  });

  it("keeps earlier summaries immutable and reuses session totals between text updates", () => {
    const { store, send, update, advance } = connected();
    update("provider-thread.updated", {
      id: "p",
      updatedAt: iso(base),
      contextUsage: { usedTokens: 500 },
    });
    update("provider-turn.updated", running);
    send(delta);
    const before = store.getThreadSummary();
    advance(500);
    send({ ...delta, offset: 40 });
    const after = store.getThreadSummary();
    expect(after.session).toBe(before.session);
    expect(before.turns[0].outputTokens).toBe(10);
    expect(after.turns[0].outputTokens).toBe(20);
    expect(before.currentTurn?.tpsSeries).toHaveLength(1);
    expect(after.currentTurn?.tpsSeries).toHaveLength(2);
    update("provider-turn.updated", { id: "turn", turnTokenUsage: { outputTokens: 21 } });
    expect(store.getThreadSummary().session.outputTokens).toBe(21);
  });

  it("reconciles the current point even when usage arrives in the same millisecond", () => {
    const { store, send, update, advance } = connected();
    const usage = (outputTokens: number, offset: number) => ({
      outputTokens,
      updatedAt: iso(base + offset),
    });
    update("provider-turn.updated", { ...running, tokenUsage: usage(80, 1000) });
    const early = store.getThreadSummary();
    advance(1000);
    send(delta);
    update("provider-turn.updated", { id: "turn", tokenUsage: usage(90, 2000) });
    const latest = store.getThreadSummary();
    expect(latest.currentTurn?.tpsSeries.at(-1)?.cumulativeTokens).toBe(90);
    expect(early.currentTurn?.tpsSeries.at(-1)?.cumulativeTokens).toBe(80);
    expect(latest.currentTurn?.tpsSeries[0]).toEqual(early.currentTurn?.tpsSeries[0]);
  });

  it("uses authoritative zero output and removes a dropped turn from history and totals", () => {
    const { store, send, update } = connected();
    update("provider-turn.updated", running);
    send(delta);
    update("provider-turn.updated", {
      id: "turn",
      status: "completed",
      completedAt: iso(base + 2000),
      turnTokenUsage: { usageStatus: "complete", outputTokens: 0 },
    });
    expect(store.getThreadSummary().currentTurn?.outputTokens).toBe(0);
    update("provider-turn.updated", { id: "turn", turnTokenUsage: { outputTokens: 20 } });
    expect(store.getModelLeaderboard()).toHaveLength(1);
    update("provider-turn.updated", { id: "turn", promptDropped: true });
    expect(store.getModelLeaderboard()).toHaveLength(0);
    expect(store.getThreadSummary().currentTurn).toBeNull();
  });

  it("keeps history for identical turn IDs in distinct threads and updates corrected models", () => {
    const { store, open, send, host, update } = connected();
    const row = { ...turn("main", base), id: "shared" };
    send({ kind: "snapshot", projection: { providerTurns: [row] } });
    open("side");
    host.emitInbound(
      chunk("side", {
        kind: "snapshot",
        projection: { providerTurns: [{ ...row, threadId: "side" }] },
      }),
    );
    update("provider-turn.updated", { id: "shared", model: "new" });
    expect(store.history).toHaveLength(2);
    expect(store.getLatestHistoryTurn("main")?.model).toBe("new");
    expect(store.getLatestHistoryTurn("side")?.model).toBe("m");
  });
});

describe("store regressions", () => {
  it("hydrates pre-parsed compact frames from callers outside the host", () => {
    const store = new TpsStore();
    const value = {
      kind: "snapshot",
      ids: ["thread", "turn"],
      projection: {
        thread: { id: 0 },
        providerTurns: [{ ...turn("thread", base), id: 1 }],
      },
    };
    const messages = [{ _tag: "Chunk", values: [value] }];
    store.handleInboundMessage("", messages);
    store.handleInboundMessage("", messages);
    expect(store.getThreadSummary("thread").currentTurn?.turnId).toBe("turn");
    expect(store.history).toHaveLength(1);
  });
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
  it("registers docked widgets and removes only the disabled plugin's entries", () => {
    const host = createPluginHost({ storage: null });
    const remove = host.registerDockedWidget({ id: "global" });
    host.registerPlugin({
      id: "sample",
      setup(ctx) {
        ctx.registerDockedWidget({ id: "local", order: 1 });
      },
    });
    expect(host.listDockedWidgets()).toMatchObject([
      { id: "local", pluginId: "sample" },
      { id: "global" },
    ]);
    host.setEnabled("sample", false);
    expect(host.listDockedWidgets()).toMatchObject([{ id: "global" }]);
    remove();
    expect(host.listDockedWidgets()).toEqual([]);
  });
  it("keeps stale plugin callbacks from disposing or subscribing to a new instance", () => {
    const host = createPluginHost({ storage: null });
    const callbacks: Array<() => void> = [];
    const listener = vi.fn();
    const record = host.registerPlugin({
      id: "toggle",
      setup(ctx) {
        callbacks.push(() => ctx.onRpcInbound(listener));
      },
    });
    const oldDispose = record.dispose;
    host.setEnabled("toggle", false);
    host.setEnabled("toggle", true);
    callbacks[0]();
    oldDispose?.();
    host.emitInbound("[]");
    expect(record.active).toBe(true);
    expect(listener).not.toHaveBeenCalled();
  });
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
