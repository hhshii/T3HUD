import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { createNativeData, readSessionId, shellThreads } from "../src/core/native.ts";
import { TpsStore } from "../src/core/tps-engine.ts";
import { loadUsageHistory, localUsageCsv, turnUsage } from "../src/core/usage.ts";
import { inspectActivity, isSessionRunning } from "../src/core/activity.ts";
import { parseThreadIdAttr } from "../src/ui/SessionContextMenu.tsx";
import { openSettings, toolTab } from "../src/ui/settings-navigation.ts";
import type { NativeData } from "../src/core/native-types.ts";

const environment = "11111111-1111-4111-8111-111111111111";
const threadId =
  "thread:project:22222222-2222-4222-8222-222222222222:33333333-3333-4333-8333-333333333333";
const now = Date.parse("2026-12-28T07:42:00Z");
const date = (offset: number) => ({ epochMilliseconds: now + offset });
const thread = {
  id: threadId,
  title: "Main",
  projectId: "project",
  updatedAt: date(0),
  modelSelection: { instanceId: "provider", model: "demo" },
};
const turn = {
  id: "turn",
  ordinal: 1,
  providerThreadId: "provider",
  status: "completed",
  startedAt: date(-11000),
  completedAt: date(-1000),
  turnTokenUsage: {
    inputTokens: 1000,
    outputTokens: 100,
    cachedInputTokens: 800,
    usageStatus: "complete",
  },
};
const projection = {
  thread,
  providerTurns: [turn],
  providerThreads: [
    {
      id: "provider",
      updatedAt: date(-1000),
      contextUsage: { maxTokens: 100000, usedTokens: 20000 },
    },
  ],
};
const shell = {
  threads: [thread, { ...thread, id: "side" }],
  projects: [{ id: "project", title: "Workbench" }],
};

afterEach(() => vi.unstubAllGlobals());

describe("T3 native data", () => {
  it("keeps the composer lit across run phases, tool waits and background work", () => {
    const store = new TpsStore();
    const env = { id: environment, label: "Test", connected: true, providers: [], sources: [] };
    const data = {
      environments: [env],
      threads: shellThreads(environment, {
        threads: [
          { ...thread, activityRunStatus: "starting" },
          { id: "side" },
          { id: "tools", activityRunStatus: "waiting", blockedOnThreadWait: true },
          { id: "agent", status: "completed", runningSubagentCount: 1 },
          { id: "background", pendingBackgroundTasks: [{ kind: "command" }] },
          { id: "queue", status: "queued" },
        ],
      }),
    };
    const lit = (id: string) => isSessionRunning(data, store, id);
    expect(lit(threadId)).toBe(true);
    expect(lit("tools")).toBe(true);
    expect(lit("agent")).toBe(true);
    expect(lit("background")).toBe(true);
    expect(lit("queue")).toBe(false);
    expect(lit("side")).toBe(false);
    const side = (status: string) =>
      store.hydrateProjection({ thread: { id: "side" }, providerTurns: [{ id: "turn", status }] });
    side("running");
    expect(lit("side")).toBe(true);
    data.threads[0].attention = true;
    expect(lit(threadId)).toBe(true);
    env.connected = false;
    expect(lit("side")).toBe(false);
    expect(lit("agent")).toBe(false);
    env.connected = true;
    data.threads[1].status = "completed";
    expect(lit("side")).toBe(false);
    data.threads[1].status = "idle";
    side("interrupted");
    expect(lit("side")).toBe(false);
  });

  it("resolves the active provider's session ID on demand and ends the read", async () => {
    const stop = vi.fn();
    const watchThread: NativeData["watchThread"] = (_, id, listener) => {
      listener(
        {
          thread: { id, activeProviderThreadId: "p2" },
          providerThreads: [
            { id: "p1", nativeThreadRef: { nativeId: "old" }, lastRunOrdinal: 10 },
            { id: "p2", nativeThreadRef: { nativeId: "selected" }, lastRunOrdinal: 1 },
          ],
        },
        "live",
      );
      return stop;
    };
    await expect(
      readSessionId({ watchThread }, environment, threadId, new AbortController().signal),
    ).resolves.toBe("selected");
    expect(stop).toHaveBeenCalledOnce();
  });
  it("counts loaded message and tool characters once and keeps omitted text separate", () => {
    const item = { type: "user_message", id: "message", text: "please check" };
    const view = inspectActivity(
      {
        ...projection,
        turnItems: [
          item,
          { type: "assistant_message", id: "response", textOmitted: true },
          { type: "command_execution", id: "tool", output: "1234" },
        ],
        visibleTurnItems: [{ item, visibility: "local" }],
      },
      threadId,
    );
    expect(view?.visible).toEqual({ user: 12, assistant: 0, tools: 4, omitted: 1 });
  });
  it("keeps opaque desktop IDs intact through the sidebar, chat and settings subscriptions", () => {
    const location = {
      protocol: "t3code:",
      hash: `#/${environment}/${encodeURIComponent(threadId)}`,
    };
    const host = createPluginHost({ storage: null, windowObj: { location }, documentObj: null });
    host.syncActiveThreadFromLocation();
    expect(host.getActiveThreadId()).toBe(threadId);
    expect(parseThreadIdAttr(`${environment}:${threadId}`)).toBe(threadId);
    location.hash = "#/settings/general#t3hud-activity";
    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        tag: "orchestration.subscribeThread",
        id: 1,
        payload: { threadId: "side" },
      }),
    );
    expect(host.getActiveThreadId()).toBe(threadId);
  });

  it("uses the native clock and keeps shell rows scoped to their project", () => {
    const [row] = shellThreads(environment, {
      ...shell,
      threads: [
        {
          ...thread,
          activityRunStatus: "waiting",
          pendingRuntimeRequest: { kind: "user_input" },
          runningSubagentCount: 2,
        },
        { ...thread, id: "deleted", deletedAt: date(0) },
      ],
    });
    expect(row).toMatchObject({
      id: threadId,
      environmentId: environment,
      project: "Workbench",
      updatedAt: now,
      attention: true,
      busy: true,
      activeAgents: 2,
      provider: "provider",
    });
    const store = new TpsStore({ now: () => now });
    store.setActiveThreadId("main");
    store.hydrateProjection(projection);
    expect(store.activeThreadId).toBe("main");
    const data = store.getThreadSummary(threadId);
    expect(data.session).toMatchObject({
      totalTokens: 1100,
      contextUsedPercent: 20,
      updatedAtMs: now - 1000,
    });
    expect(data.currentTurn).toMatchObject({ wallMs: 10000, displayTps: 10 });
    expect(inspectActivity(projection, threadId)?.turns[0].completedAt).toBe(now - 1000);
  });

  it("hydrates visible panes, releases them and rehydrates after reconnect", async () => {
    let scheduled: FrameRequestCallback = () => {};
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
      scheduled = fn;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const host = createPluginHost({ storage: null, windowObj: null, documentObj: null });
    host.setActiveThreadId(threadId);
    const store = new TpsStore({ now: () => now });
    const listeners = new Map<unknown, () => void>();
    const connection = { phase: "connected" };
    const sources = new Map<unknown, unknown>([
      [
        "catalog",
        new Map([
          [
            environment,
            {
              connection,
              serverConfig: {
                providers: [],
                availableEditors: ["vscode", "file-manager"],
                shellRevealInFileManager: true,
              },
            },
          ],
        ]),
      ],
      ["shell", { snapshot: { value: shell } }],
      [threadId, { status: "live", data: { value: projection } }],
      [
        "side",
        { status: "live", data: { value: { thread: { id: "side" }, providerTurns: [turn] } } },
      ],
    ]);
    const registry = {
      get: (key: unknown) => sources.get(key),
      subscribe(key: unknown, callback: () => void) {
        listeners.set(key, callback);
        return () => {
          listeners.delete(key);
        };
      },
    };
    const success = async () => ({ _tag: "Success", value: { threadId: "other", items: [] } });
    const run = vi.fn(success);
    let bridge!: ReturnType<typeof createNativeData>;
    host.registerPlugin({
      id: "bridge",
      setup(ctx) {
        bridge = createNativeData(ctx, store, async () => ({
          registry,
          presentations: "catalog",
          files: { openInEditor: "open-file" },
          editors: [
            { id: "vscode", label: "VS Code" },
            { id: "file-manager", label: "Finder" },
            { id: "zed", label: "Zed" },
          ],
          shell: { stateValueAtom: () => "shell" },
          details: { stateAtom: (ref) => ref.threadId },
          commands: {
            threadTranscript: "transcript",
            threadSearch: () => null,
            threadTitles: () => null,
            archivedShellSnapshot: () => null,
          },
          service: {
            usageSummary: () => null,
            usageModelFilterAtom: () => null,
            refreshProviders: null,
          },
          run,
          query: success,
        }));
        return bridge.dispose;
      },
    });
    await bridge.start();
    expect(bridge.native.ready).toBe(true);
    expect(bridge.native.environments[0].editors?.map((editor) => editor.id)).toEqual([
      "vscode",
      "file-manager",
    ]);
    const file = { path: "/tmp/sample.ts", line: 16, column: 3 };
    const { signal } = new AbortController();
    await expect(bridge.native.openFile!(environment, "zed", file, signal)).rejects.toThrow(
      "Editor unavailable",
    );
    expect(run).not.toHaveBeenCalled();
    await bridge.native.openFile!(environment, "vscode", file, signal);
    expect(run).toHaveBeenLastCalledWith(
      registry,
      "open-file",
      {
        environmentId: environment,
        input: {
          cwd: file.path,
          editor: "vscode",
          position: { line: 16, column: 3 },
        },
      },
      expect.objectContaining({ reportFailure: false }),
    );
    await bridge.native.openFile!(environment, "file-manager", file, signal);
    expect(run).toHaveBeenLastCalledWith(
      registry,
      "open-file",
      {
        environmentId: environment,
        input: {
          cwd: file.path,
          editor: "file-manager",
          position: {},
          reveal: true,
        },
      },
      expect.anything(),
    );
    expect(store.getThreadSummary(threadId).session.totalTokens).toBe(1100);
    const version = store.getThreadVersion(threadId);
    listeners.get(threadId)?.();
    expect(store.getThreadVersion(threadId)).toBe(version);
    bridge.setSideThreads(["side"]);
    expect(listeners.has("side")).toBe(true);
    bridge.setSideThreads([]);
    expect(listeners.has("side")).toBe(false);
    connection.phase = "offline";
    listeners.get("catalog")!();
    scheduled(0);
    expect(listeners.has(threadId)).toBe(false);
    connection.phase = "connected";
    listeners.get("catalog")!();
    scheduled(1);
    expect(store.getThreadVersion(threadId)).toBeGreaterThan(version);
    await expect(
      bridge.native.transcript(environment, threadId, new AbortController().signal),
    ).rejects.toThrow("Invalid T3 transcript");
    host.setEnabled("bridge", false);
    expect(listeners.size).toBe(0);
  });

  it("deduplicates local and imported turns, handles synchronous data and cancels outstanding subscriptions", async () => {
    const threads = shellThreads(environment, shell);
    const stop = vi.fn();
    const watch: NativeData["watchThread"] = (_, id, cb) => {
      cb({ ...projection, thread: { id } }, "live");
      return stop;
    };
    const progress = vi.fn();
    const data = await loadUsageHistory(
      { watchThread: watch },
      threads,
      new AbortController().signal,
      progress,
    );
    expect(stop).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenLastCalledWith(2, 0);
    const store = new TpsStore({ now: () => now });
    store.hydrateProjection(projection);
    const report = turnUsage(store, "today", "project", threads, data);
    expect(report.total).toEqual({ tokens: 2200, turns: 2, partial: 0 });
    expect(report.entries[0].name).toBe("Workbench");
    const csv = localUsageCsv(report);
    expect(csv).toContain(threadId);
    expect(csv.trim().split("\r\n")).toHaveLength(3);
    const controller = new AbortController();
    const unfinished = loadUsageHistory(
      { watchThread: () => stop },
      threads,
      controller.signal,
      progress,
    );
    controller.abort();
    expect((await unfinished).size).toBe(0);
    expect(stop).toHaveBeenCalledTimes(4);
  });

  it("navigates to each HUD tool without matching unrelated settings anchors", () => {
    const navigate = vi.fn();
    vi.stubGlobal("window", {
      __TSR_ROUTER__: { state: { location: { pathname: "/settings/general" } }, navigate },
    });
    for (const tab of ["preferences", "activity", "usage", "sessions"] as const) {
      openSettings(tab);
      const options = navigate.mock.lastCall?.[0];
      expect(options.replace).toBe(true);
      expect(toolTab(options.hash)).toBe(tab);
    }
    expect(toolTab("t3hud-other")).toBeUndefined();
  });
});
