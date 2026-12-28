import { describe, expect, it, vi } from "vite-plus/test";
import { installActivity, readActivity, subscribeActivity } from "../src/core/activity.ts";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { TpsStore } from "../src/core/tps-engine.ts";

const start = Date.parse("2026-12-01T00:00:00Z");
const at = (seconds: number) => new Date(start + seconds * 1000).toISOString();
const turn = { id: "turn", ordinal: 1, status: "running", startedAt: at(0) };
const tool = { type: "dynamic_tool", providerTurnId: "turn", status: "running", startedAt: at(1) };
const agent = { id: "a1", title: "Review", status: "running", updatedAt: at(1) };
const compaction = {
  id: "c",
  type: "compaction",
  status: "completed",
  completedAt: at(4),
  providerThreadId: "p",
  beforeTokenCount: 11500,
  afterTokenCount: 2400,
};

function setup() {
  let now = start + 5000;
  const host = createPluginHost({ storage: null, documentObj: null, windowObj: null });
  const store = new TpsStore({ now: () => now });
  const socket = {};
  host.registerPlugin({
    id: "activity",
    setup(ctx) {
      ctx.onRpcInbound(store.handleInboundMessage.bind(store));
      ctx.onRpcOutbound(store.handleOutboundMessage.bind(store));
      return installActivity(ctx, store);
    },
  });
  const open = (threadId: string, conn = socket, id = "1") =>
    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        tag: "orchestration.subscribeThread",
        id,
        payload: { threadId },
      }),
      conn,
    );
  const send = (frame: unknown, conn = socket, requestId = "1") =>
    host.emitInbound(JSON.stringify({ _tag: "Chunk", requestId, values: [frame] }), conn);
  const snapshot = (projection: object, conn = socket) =>
    send({ kind: "snapshot", projection }, conn);
  const event = (type: string, payload: unknown) =>
    send({ kind: "event", event: { threadId: "one", type, payload } });
  open("one");
  return {
    host,
    store,
    open,
    send,
    event,
    snapshot,
    socket,
    read: () => readActivity(store),
    advance: () => {
      now += 1000;
    },
  };
}

describe("loaded T3 activity", () => {
  it("marks all subscriptions on a disconnected socket as snapshots", () => {
    const { host, read } = setup();
    class Socket extends EventTarget {
      send(_data: string) {}
    }
    const target = { WebSocket: Socket } as unknown as typeof globalThis;
    host.installWebSocketTap(target);
    const socket = new target.WebSocket("ws://example.invalid");
    for (const id of ["left", "right"]) {
      socket.send(
        JSON.stringify({
          _tag: "Request",
          id,
          tag: "orchestration.subscribeThread",
          payload: { threadId: id },
        }),
      );
      const values = [{ kind: "snapshot", projection: { providerTurns: [turn] } }];
      socket.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ _tag: "Chunk", requestId: id, values }),
        }),
      );
    }
    expect(read().map((row) => row.busy)).toEqual([true, true]);
    socket.dispatchEvent(new Event("close"));
    expect(read().map((row) => row.subscribed)).toEqual([false, false]);
    expect(read().map((row) => row.busy)).toEqual([false, false]);
  });

  it("counts simultaneous threads on separate connections and merges overlapping tool waits", () => {
    const { open, snapshot, read, advance, host, socket } = setup();
    const other = {};
    open("two", other);
    snapshot({
      providerTurns: [turn],
      turnItems: [
        { ...tool, id: "x" },
        { ...tool, id: "y", startedAt: at(2) },
      ],
    });
    snapshot({ providerTurns: [{ ...turn, status: "pending" }] }, other);
    expect(read()).toMatchObject([
      { id: "one", busy: true, tools: 2, activeTools: 2, wait: 4000 },
      { id: "two", busy: true, status: "pending" },
    ]);
    advance();
    expect(read()[0].wait).toBe(5000);
    host.emitOutbound(JSON.stringify({ _tag: "Interrupt", requestId: "1" }), socket);
    expect(read()).toMatchObject([
      { id: "two", busy: true },
      { id: "one", subscribed: false, busy: false, wait: null, activeTools: 0 },
    ]);
    host.emitInbound(
      JSON.stringify({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure" } }),
      other,
    );
    expect(read().some((r) => r.busy)).toBe(false);
  });

  it("retains the remaining subscription and ignores one-off projections for live status", () => {
    const { host, open, snapshot, read, socket } = setup();
    snapshot({ providerTurns: [turn] });
    open("one", socket, "2");
    host.emitOutbound(JSON.stringify({ _tag: "Interrupt", requestId: "1" }), socket);
    expect(read()[0].busy).toBe(true);
    host.emitInbound(
      JSON.stringify({
        _tag: "Exit",
        requestId: "3",
        exit: { _tag: "Success", value: { thread: { id: "other" }, providerTurns: [turn] } },
      }),
      socket,
    );
    expect(read()[1]).toMatchObject({ id: "other", subscribed: false, busy: false });
  });

  it("shows the newest turn even when it has no tokens and the previous one was fast", () => {
    const { snapshot, read } = setup();
    snapshot({
      providerTurns: [
        { ...turn, status: "completed", completedAt: at(3), turnTokenUsage: { outputTokens: 150 } },
        {
          ...turn,
          id: "latest",
          ordinal: 2,
          status: "failed",
          startedAt: at(4),
          completedAt: at(5),
          turnTokenUsage: { hasSubagents: true },
        },
        { ...turn, id: "dropped", ordinal: 3, promptDropped: true },
      ],
    });
    expect(read()[0]).toMatchObject({
      busy: false,
      status: "failed",
      hasSubagents: true,
      tools: 0,
    });
  });

  it("decodes compact IDs, projects metadata only and observes standalone subagent events", () => {
    const { host, store, send, event, read, snapshot } = setup();
    send({
      kind: "snapshot",
      ids: ["one", "a1"],
      projection: {
        thread: { id: 0 },
        subagents: [
          {
            ...agent,
            threadId: 0,
            id: 1,
            prompt: "private",
            progress: "private",
            result: "private",
          },
        ],
      },
    });
    const listener = vi.fn();
    const stop = subscribeActivity(store, listener);
    expect(read()[0]).toMatchObject({
      activeAgents: 1,
      busy: true,
      agents: [{ name: "Review", id: "a1" }],
    });
    expect(JSON.stringify(read())).not.toContain("private");
    event("subagent.updated", { ...agent, status: "completed", updatedAt: at(2) });
    event("subagent.updated", agent);
    expect(read()[0]).toMatchObject({
      activeAgents: 0,
      busy: false,
      agents: [{ status: "completed" }],
    });
    expect(listener).toHaveBeenCalled();
    stop();
    listener.mockClear();
    snapshot({ subagents: [{ ...agent, id: "a2", parked: true, status: "idle" }] });
    expect(read()[0].agents).toMatchObject([{ id: "a2", status: "waiting" }]);
    expect(listener).not.toHaveBeenCalled();
    host.setEnabled("activity", false);
    expect(read()[0]).toMatchObject({ subscribed: false, agents: [] });
  });

  it("resolves a compaction owner from its turn and respects disabled auto-compaction", () => {
    const { snapshot, read } = setup();
    snapshot({
      providerThreads: [
        {
          id: "p",
          updatedAt: at(5),
          contextUsage: {
            usedTokens: 3000,
            maxTokens: 20000,
            autoCompactThreshold: 12000,
            compactsAutomatically: false,
          },
        },
      ],
      providerTurns: [{ ...turn, providerThreadId: "p" }],
      turnItems: [{ ...compaction, providerThreadId: null, providerTurnId: turn.id }],
    });
    expect(read()[0]).toMatchObject({
      compact: { before: 11500, after: 2400 },
      used: 3000,
      threshold: null,
      budget: { compactFirst: false, remaining: 17000 },
    });
  });

  it("keeps compaction counts scoped to the provider and separate from the latest context reading", () => {
    const { snapshot, event, read } = setup();
    snapshot({
      thread: { id: "one", activeProviderThreadId: "p" },
      providerThreads: [
        {
          id: "p",
          updatedAt: at(1),
          contextUsage: { usedTokens: 10500, maxTokens: 20000, autoCompactThreshold: 12000 },
        },
      ],
      visibleTurnItems: [{ item: compaction }],
    });
    expect(read()[0]).toMatchObject({
      compact: { before: 11500, after: 2400 },
      used: 2400,
      budget: { remaining: 9600 },
    });
    event("turn-item.updated", {
      ...compaction,
      id: "old",
      completedAt: at(3),
      afterTokenCount: 2000,
    });
    event("provider-thread.updated", {
      id: "p",
      updatedAt: at(5),
      contextUsage: { usedTokens: 2900 },
    });
    expect(read()[0]).toMatchObject({
      compact: { after: 2400 },
      used: 2900,
    });
    event("provider-thread.updated", { id: "second", updatedAt: at(6) });
    expect(read()[0].compact).toBeUndefined();
    expect(read()[0].used).toBeNull();
    event("turn-item.updated", {
      ...compaction,
      id: "new",
      providerThreadId: "second",
      beforeTokenCount: -1,
      afterTokenCount: 0,
      completedAt: at(7),
    });
    expect(read()[0].compact).toMatchObject({ before: null, after: 0 });
  });
});
