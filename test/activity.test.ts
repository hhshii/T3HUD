import { LOCALE_OPTIONS } from "../src/ui/i18n.ts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  activityIndex,
  filterActivity,
  inspectActivity,
  isSessionRunning,
  watchActivity,
  elapsed,
  toolActivity,
  installActivity,
  readActivity,
  subscribeActivity,
} from "../src/core/activity.ts";
import { activityMessages } from "../src/ui/ActivityPanel.tsx";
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
  const close = subscribeActivity(store, () => {});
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
    close,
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
  it("keeps a run active between provider turns and during tool calls without TPS", () => {
    const { store, event, snapshot } = setup();
    const fallback = { threads: [], environments: [] };
    const lit = () => isSessionRunning(fallback, store, "one");
    const run = { id: "run", threadId: "one" };
    event("run.created", { ...run, status: "preparing" });
    expect(lit()).toBe(true);
    event("provider-turn.updated", turn);
    event("run.updated", { ...run, status: "waiting" });
    event("provider-turn.updated", { ...turn, status: "completed" });
    expect(store.hasActiveTurn("one")).toBe(false);
    expect(lit()).toBe(true);
    event("run.updated", { ...run, status: "completed" });
    expect(lit()).toBe(false);
    snapshot({
      runs: [
        { ...run, status: "running" },
        { id: "next", status: "queued" },
      ],
    });
    expect(lit()).toBe(true);
    event("provider-turn.updated", { ...turn, id: "stopping" });
    event("turn-item.updated", { ...tool, id: "unfinished", providerTurnId: "stopping" });
    event("run.updated", { ...run, status: "interrupted" });
    expect(lit()).toBe(false);
    const item = { ...tool, id: "call", providerTurnId: "next-turn" };
    event("turn-item.updated", item);
    expect(lit()).toBe(true);
    event("turn-item.updated", { ...item, status: "completed", completedAt: at(4) });
    expect(lit()).toBe(false);
    event("turn-item.updated", { ...item, id: "lost-call" });
    expect(lit()).toBe(true);
    snapshot({ runs: [], turnItems: [] });
    expect(lit()).toBe(false);
  });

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

describe("native activity", () => {
  it("lists unopened threads across environments and excludes stale activity and archives", () => {
    const local = { id: "dev", label: "Desktop", connected: true, providers: [], sources: [] };
    const thread = {
      id: "same",
      environmentId: "dev",
      title: "Deploy",
      project: "T3HUD",
      projectId: "p",
      model: "model-v2",
      provider: "driver",
      status: "running",
      busy: true,
      attention: false,
      archived: false,
      activeAgents: 0,
      backgroundTasks: 0,
      updatedAt: start,
      startedAt: start,
    };
    const rows = activityIndex({
      environments: [local, { ...local, id: "remote", label: "Remote", connected: false }],
      threads: [
        thread,
        { ...thread, environmentId: "remote", attention: true, activeAgents: 3 },
        { ...thread, id: "queued", status: "queued" },
        { ...thread, id: "ask", status: "waiting", attention: true },
        { ...thread, id: "bg", status: "completed", busy: false, backgroundTasks: 1 },
        { ...thread, id: "old", archived: true },
      ],
    });
    expect(rows[0].id).toBe("ask");
    expect(new Set(rows.map((r) => r.key)).size).toBe(5);
    expect(filterActivity(rows, "", "attention").map((r) => r.id)).toEqual(["ask"]);
    expect(filterActivity(rows, "", "running").map((r) => r.id)).toEqual(["ask", "same", "bg"]);
    expect(filterActivity(rows, "", "queued").map((r) => r.id)).toEqual(["queued"]);
    expect(filterActivity(rows, "remote MODEL T3hud", "disconnected")).toMatchObject([
      { id: "same", state: "disconnected", attention: false, running: false },
    ]);
    expect(filterActivity(rows, "driver same desktop", "all")).toMatchObject([
      { id: "same", environmentId: "dev" },
    ]);
  });

  it("coalesces burst updates, cancels old deltas on disconnect and ignores callbacks after close", () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const onUpdate = vi.fn();
      const watchThread = vi.fn(
        (
          _env: string,
          _id: string,
          _listener: (p: Record<string, unknown> | null, status: string) => void,
        ) => stop,
      );
      const close = watchActivity({ watchThread }, "server", "one", onUpdate);
      expect(watchThread).toHaveBeenCalledWith("server", "one", expect.any(Function));
      const notify = watchThread.mock.calls[0][2];
      const send = (ordinal: number) =>
        notify({ thread: { id: "one" }, providerTurns: [{ ...turn, ordinal }] }, "live");
      for (let n = 1; n <= 100; n++) send(n);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(500);
      expect(onUpdate).toHaveBeenCalledTimes(2);
      expect(onUpdate.mock.lastCall?.[0].turns[0].ordinal).toBe(100);
      send(101);
      notify(null, "disconnected");
      vi.advanceTimersByTime(500);
      expect(onUpdate).toHaveBeenLastCalledWith(null, "disconnected");
      send(102);
      send(103);
      close();
      expect(stop).toHaveBeenCalledTimes(1);
      send(104);
      vi.runAllTimers();
      expect(onUpdate.mock.lastCall?.[0].turns[0].ordinal).toBe(102);
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases the legacy monitor and skips inactive snapshots when its panel closes", () => {
    const { close, read, snapshot } = setup();
    snapshot({ providerTurns: [turn], subagents: [agent] });
    expect(read()[0].busy).toBe(true);
    close();
    snapshot({ providerTurns: [turn], subagents: [agent] });
    expect(read()[0]).toMatchObject({ busy: false, agents: [], subscribed: false });
  });

  it("deduplicates local and visible items, tracking execution time only with known endpoints", () => {
    const command = { ...tool, id: "cmd", type: "command_execution", input: "private" };
    const done = { ...command, status: "completed", completedAt: at(3), updatedAt: at(3) };
    const p = {
      thread: { id: "one" },
      providerTurns: [turn, { ...turn, id: "dropped", ordinal: 2, promptDropped: true }],
      turnItems: [
        done,
        { ...command, id: "cmd2", startedAt: { epochMillis: start + 2000 } },
        { ...tool, id: "fake", toolNonExecutionKind: "denied" },
        { ...tool, id: "secret", type: "secret_request", secretStatus: "saved" },
        { ...tool, id: "msg", type: "assistant_message" },
        { ...tool, id: "other", threadId: "two" },
        { ...tool, id: "droppedTool", providerTurnId: "dropped" },
      ],
      visibleTurnItems: [
        { item: command },
        {
          item: { ...tool, id: "read", toolName: "Read", completedAt: at(2), status: "completed" },
        },
        { visibility: "inherited", item: { ...tool, id: "inherited" } },
        { item: { ...tool, id: "incomplete", status: "completed" } },
      ],
    };
    expect(inspectActivity(p, "two")).toBeNull();
    const view = inspectActivity(p, "one")!;
    expect(view.turns).toHaveLength(1);
    expect(JSON.stringify(view)).not.toContain("private");
    const current = view.turns[0];
    expect(elapsed(current, start + 5000)).toBe(5000);
    expect(elapsed(current, null)).toBeNull();
    expect(toolActivity(current, start + 5000)).toEqual([
      { name: "command_execution", calls: 2, timed: 2, active: 1, duration: 5000 },
      { name: "Read", calls: 1, timed: 1, active: 0, duration: 1000 },
      { name: "dynamic_tool", calls: 1, timed: 0, active: 0, duration: 0 },
    ]);
    expect(toolActivity(current, null)[0]).toMatchObject({ active: 0, timed: 1, duration: 2000 });
  });

  it("scopes context and compactions to the selected provider and preserves partial usage", () => {
    const provider = {
      id: "p",
      updatedAt: at(1),
      contextUsage: { usedTokens: 8000, maxTokens: 20000, autoCompactThreshold: 12000 },
    };
    const usage = { updatedAt: at(3), usedTokens: 11500, inputTokens: 4000, outputTokens: 300 };
    const latest = {
      ...turn,
      providerThreadId: "p",
      model: "v2",
      tokenUsage: usage,
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "partial",
        inputTokens: 1500,
        cachedInputTokens: 900,
        cacheCreationTokens: 0,
      },
    };
    const p = {
      thread: { id: "one", activeProviderThreadId: "p" },
      providerThreads: [provider, { id: "q", updatedAt: at(10), contextUsage: { usedTokens: 42 } }],
      providerTurns: [latest, { ...latest, id: "old", ordinal: 5, providerThreadId: "q" }],
      turnItems: [
        { ...compaction, providerThreadId: null, providerTurnId: turn.id },
        {
          ...compaction,
          id: "other",
          providerThreadId: "q",
          afterTokenCount: 100,
          completedAt: at(7),
        },
      ],
      visibleTurnItems: [{ item: compaction }],
    };
    const view = inspectActivity(p, "one")!;
    expect(view.context).toMatchObject({
      used: 2400,
      limit: 20000,
      threshold: 12000,
      remaining: 9600,
      left: 17600,
      compact: { count: 1, before: 11500, after: 2400 },
    });
    expect(view.turns).toMatchObject([
      {
        model: "v2",
        source: "main",
        partial: true,
        contextUsed: 11500,
        input: 1500,
        output: null,
        cached: 900,
        written: 0,
      },
    ]);
    const refreshed = inspectActivity(
      {
        ...p,
        providerThreads: [
          { ...provider, contextUsage: { ...provider.contextUsage, compactsAutomatically: false } },
        ],
        providerTurns: [
          {
            ...turn,
            providerThreadId: "p",
            tokenUsage: { ...usage, usedTokens: 3600, updatedAt: at(5) },
          },
        ],
      },
      "one",
    )!;
    expect(refreshed.context).toMatchObject({
      used: 3600,
      threshold: null,
      disabled: true,
      remaining: null,
    });
    expect(refreshed.turns[0]).toMatchObject({
      source: "reading",
      input: 4000,
      output: 300,
      written: null,
      cached: null,
    });
    expect(
      inspectActivity({ ...p, thread: { id: "one", activeProviderThreadId: "missing" } }, "one"),
    ).toMatchObject({ turns: [], context: { used: null, compact: null } });
  });

  it("shows queued work, deduplicated pending requests and scoped subagent progress", () => {
    const view = inspectActivity(
      {
        runs: [{ status: "running" }, { status: "queued" }],
        runtimeRequests: [
          { id: "old", status: "resolved", kind: "command" },
          { id: "ask", status: "pending", kind: "user_input" },
          { id: "auth", kind: "auth_refresh", status: "pending" },
        ],
        turnItems: [
          { id: "ui", type: "user_input_request", requestId: "ask", status: "pending" },
          { id: "review", requestId: "old", type: "approval_request", status: "pending" },
          { id: "s", type: "secret_request", secretStatus: "pending", reason: "private" },
        ],
        subagents: [
          {
            ...agent,
            status: "idle",
            parked: true,
            startedAt: at(1),
            progress: "Testing",
            executedModel: "v3",
            prompt: "private",
            result: "private",
            remoteChild: { environmentId: "server", threadId: "child" },
            workflow: { agents: [{ state: "completed" }, { state: "running" }] },
          },
          { ...agent, threadId: "two" },
        ],
      },
      "one",
    )!;
    expect(view).toMatchObject({
      queued: 1,
      pendingCount: 2,
      pending: ["input", "secret"],
      agents: [
        {
          status: "waiting",
          progress: "Testing",
          model: "v3",
          child: "child",
          environment: "server",
          done: 1,
          total: 2,
        },
      ],
    });
    expect(elapsed(view.agents[0], start + 5000)).toBe(4000);
    expect(JSON.stringify(view)).not.toContain("private");
  });
});

describe("thread task overview", () => {
  const run = {
    id: "r",
    ordinal: 2,
    status: "running",
    startedAt: at(0),
    workStartedAt: { epochMilliseconds: start + 1000 },
  };
  const steps = [
    { id: "a", text: "Inspect", status: "completed", durationMs: 810 },
    { id: "b", text: "Implement", status: "running" },
    { id: "c", text: "Test", status: "pending" },
  ];
  const todo = { id: "plan", kind: "todo_list", runId: run.id, status: "active", steps };
  const item = {
    type: "todo_list",
    id: "item",
    planId: todo.id,
    runId: run.id,
    steps,
    status: "completed",
  };

  it("supplies every activity label and preserves placeholders in all supported locales", () => {
    expect(Object.keys(activityMessages)).toEqual(Object.keys(LOCALE_OPTIONS));
    const params = (label: string) => label.match(/\{\w+\}/g)?.sort();
    for (const dictionary of Object.values(activityMessages)) {
      for (const [key, value] of Object.entries(dictionary)) {
        expect(value?.trim(), key).toBeTruthy();
        expect(params(value), key).toEqual(
          params(activityMessages.en[key as keyof typeof dictionary]),
        );
      }
    }
  });

  it("joins thin plans to local details, ranks by run, and excludes superseded and foreign content", () => {
    const view = inspectActivity(
      {
        runs: [
          run,
          { ...run, id: "old", ordinal: 1, status: "completed" },
          { ...run, id: "new", ordinal: 3, status: "queued" },
        ],
        plans: [
          { ...todo, steps: [], detailInTurnItem: true, explanation: "Local" },
          { ...todo, id: "prior", runId: "old", steps: [] },
          { ...todo, id: "gone", runId: "new", status: "superseded" },
          { ...todo, id: "foreign", threadId: "two", steps: [] },
          { kind: "proposed_plan", id: "p", runId: "r", markdown: "# Proposal" },
        ],
        turnItems: [
          item,
          { ...item, id: "mirror", planId: "gone", runId: "new", steps: [] },
          { ...item, id: "foreign", threadId: "two", steps: [] },
        ],
        visibleTurnItems: [
          { item },
          {
            visibility: "inherited",
            item: { ...item, id: "prior", planId: "inherited", steps: [] },
          },
        ],
      },
      "one",
    )!;
    expect(view.queued).toBe(1);
    expect(view.task).toMatchObject({
      phase: "running",
      active: true,
      done: 1,
      explanation: "Local",
      proposal: { preview: "# Proposal" },
      steps: [
        { label: "Inspect", status: "completed", duration: 810 },
        { label: "Implement", status: "running" },
        { label: "Test", status: "pending" },
      ],
    });
    expect(elapsed(view.task, start + 5000)).toBe(4000);
  });

  it("uses the latest item-only checklist, respects clearing and terminal runs, and never derives steps from prose", () => {
    const stopped = { ...run, status: "interrupted", completedAt: at(6) };
    const view = inspectActivity(
      {
        runs: [stopped],
        turnItems: [
          { ...item, id: "earlier", updatedAt: at(1), steps: [] },
          { ...item, updatedAt: at(2) },
          { ...tool, id: "oldTool", runId: "r" },
        ],
      },
      "one",
    )!;
    expect(view.task).toMatchObject({ active: false, phase: "interrupted", done: 1, tools: [] });
    expect(view.task.steps[1].status).toBe("pending");
    expect(elapsed(view.task, start + 60000)).toBe(5000);
    const cleared = inspectActivity(
      { plans: [todo, { ...todo, id: "clear", steps: [] }], turnItems: [item] },
      "one",
    )!;
    expect(cleared.task.steps).toEqual([]);
    const proposal = inspectActivity(
      { turnItems: [{ type: "proposed_plan", id: "p", markdown: "- [x] Draft\n".repeat(500) }] },
      "one",
    )!.task;
    expect(proposal.steps).toEqual([]);
    expect(proposal.proposal?.preview).toHaveLength(4000);
    expect(proposal.proposal?.truncated).toBe(true);
    expect(inspectActivity({ plans: [null, {}], turnItems: [null] }, "one")?.task).toMatchObject({
      active: false,
      phase: "unknown",
      done: 0,
      steps: [],
      proposal: null,
    });
  });

  it("marks malformed lists partial and allows a tool to arrive before its run", () => {
    const view = inspectActivity(
      {
        plans: [{ ...todo, steps: [steps[0], null, { text: "No status" }] }],
        turnItems: [{ ...tool, id: "early", toolName: "Read" }],
      },
      "one",
    )!;
    expect(view.task).toMatchObject({
      active: true,
      phase: "usingTools",
      partial: true,
      done: 1,
      steps: [{ label: "Inspect" }, { label: "No status", status: "unknown" }],
    });
    expect(elapsed(view.task, start + 5000)).toBeNull();
    expect(
      inspectActivity({ runs: [{ ...run, status: "rolled_back" }], plans: [todo] }, "one")?.task
        .steps,
    ).toEqual([]);
  });

  it("does not carry a finished reporter's active step into a new run", () => {
    const view = inspectActivity(
      {
        runs: [{ ...run, id: "first", status: "completed", ordinal: 1 }, run],
        plans: [{ ...todo, reportedByRunId: "first" }],
      },
      "one",
    )!;
    expect(view.task.steps[1].status).toBe("pending");
  });

  it("derives phases only from active work and suppresses stale, denied and dropped tool calls", () => {
    const p = {
      runs: [run],
      providerTurns: [turn, { ...turn, id: "dropped", promptDropped: true }],
      turnItems: [
        { ...tool, id: "a", toolName: "Read", input: "private" },
        { ...tool, id: "b", toolNonExecutionKind: "denied" },
        { ...tool, id: "c", runId: "old" },
        { ...tool, id: "d", completedAt: at(2) },
        { ...tool, id: "e", providerTurnId: "dropped" },
        { ...tool, id: "f", providerTurnId: "other" },
      ],
    };
    const view = inspectActivity(p, "one")!;
    expect(view.task).toMatchObject({
      phase: "usingTools",
      tools: [{ name: "Read", startedAt: start + 1000 }],
    });
    expect(JSON.stringify(view)).not.toContain("private");
    expect(
      inspectActivity(
        { ...p, runtimeRequests: [{ id: "ask", status: "pending", kind: "user_input" }] },
        "one",
      )?.task.phase,
    ).toBe("attention");
    for (const [type, phase] of [
      ["compaction", "compacting"],
      ["reasoning", "reasoning"],
      ["assistant_message", "responding"],
      ["proposed_plan", "planning"],
    ]) {
      expect(
        inspectActivity(
          { providerTurns: [turn], turnItems: [{ ...tool, id: "live", type }] },
          "one",
        )?.task.phase,
      ).toBe(phase);
    }
  });

  it("merges agent mirrors with workflow metadata and limits background work to this thread", () => {
    const view = inspectActivity(
      {
        turnItems: [
          {
            type: "subagent",
            id: "tool",
            subagentId: agent.id,
            childThreadId: "child",
            status: "running",
            prompt: "private",
          },
        ],
        subagents: [
          {
            ...agent,
            workflow: {
              agents: [
                {
                  label: "Check",
                  phaseTitle: "Review",
                  state: "running",
                  toolCalls: 3,
                  totalTokens: 100,
                  prompt: "private",
                  result: "private",
                },
              ],
            },
          },
        ],
        providerThreads: [
          {
            id: "p",
            pendingBackgroundTasks: [{ taskId: "t", kind: "command", description: "Compile" }],
          },
          { appThreadId: "two", pendingBackgroundTasks: [{ description: "private" }] },
        ],
      },
      "one",
    )!;
    expect(view.task).toMatchObject({ phase: "agents", tasks: [{ name: "Compile" }] });
    expect(view.agents).toMatchObject([
      {
        child: "child",
        name: "Review",
        tasks: [{ label: "Check", phase: "Review", status: "running", tools: 3, tokens: 100 }],
      },
    ]);
    expect(JSON.stringify(view)).not.toContain("private");
  });

  it("shares a single live inspection per environment including synchronous cache reads and last-release cleanup", () => {
    const stop = vi.fn();
    const watchThread = vi.fn(
      (
        _env: string,
        id: string,
        notify: (view: Record<string, unknown>, status: string) => void,
      ) => {
        notify({ thread: { id }, runs: [run], plans: [todo] }, "live");
        return stop;
      },
    );
    const native = { watchThread };
    const card = vi.fn(),
      settings = vi.fn();
    const close = watchActivity(native, "local", "one", card, false);
    const release = watchActivity(native, "local", "one", settings);
    expect(watchThread).toHaveBeenCalledExactlyOnceWith(
      "local",
      "one",
      expect.any(Function),
      false,
    );
    expect(card.mock.calls[0][0]).toBe(settings.mock.calls[0][0]);
    expect(card.mock.calls[0][0].task.done).toBe(1);
    const remote = watchActivity(native, "remote", "one", vi.fn());
    expect(watchThread).toHaveBeenCalledTimes(2);
    close();
    expect(stop).not.toHaveBeenCalled();
    release();
    release();
    expect(stop).toHaveBeenCalledOnce();
    remote();
    expect(stop).toHaveBeenCalledTimes(2);
  });
});
