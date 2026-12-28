import { afterEach, describe, it, expect, vi } from "vite-plus/test";
import { TpsStore, olderTurnCounts, type Row } from "../src/core/tps-engine.ts";
import { observeTokens } from "../src/core/token-source.ts";
import { threadRef } from "../src/ui/token-mounts.tsx";
import { formatCacheRate } from "../src/ui/TokenStats.tsx";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { importPreferences, presets } from "../src/core/preferences.ts";

const thread = { id: "thread:project:sample", activeProviderThreadId: "provider" };
const ref = { environmentId: "desk", threadId: thread.id };
const timestamp = (seconds: number) => ({ epochMilliseconds: seconds * 1000 });
const turn = (ordinal: number, outputTokens = 900) => ({
  id: "turn-" + ordinal,
  providerThreadId: "provider",
  ordinal,
  status: "completed",
  startedAt: timestamp(10 * ordinal),
  completedAt: timestamp(10 * ordinal + 10),
  turnTokenUsage: {
    inputTokens: 1500,
    cachedInputTokens: 1200,
    outputTokens,
    reasoningTokens: 10,
    usageStatus: "complete",
  },
});
const item = (id: string, phase: string, second: number) => ({
  id: "item-" + id,
  messageId: id,
  type: "assistant_message",
  phase,
  providerTurnId: "turn-1",
  startedAt: timestamp(second),
  text: "Sample answer",
  status: "completed",
});
const answer = item("answer", "final_answer", 11);
const view = {
  thread,
  providerTurns: [turn(1)],
  turnItems: [answer],
  visibleTurnItems: [{ item: answer }],
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("chat token counters", () => {
  it("keeps identical thread ids in different environments separate", () => {
    expect(threadRef("desk:" + thread.id)).toEqual(ref);
    expect(threadRef("remote:" + thread.id)?.threadId).toBe(thread.id);
    expect(threadRef("draft")).toBeNull();
    const store = new TpsStore(thread.id);
    expect(store.update({ ...view, thread: { id: "another" } })).toBe(false);
    expect(store.getThreadSummary().currentTurn).toBeNull();
  });
  it("counts each turn once and attaches statistics only to the final reply", () => {
    const store = new TpsStore(thread.id);
    const first = turn(1);
    first.turnTokenUsage.reasoningTokens = 0;
    store.update({
      ...view,
      providerTurns: [first],
      turnItems: [item("progress", "commentary", 10.5), answer, item("after", "commentary", 19)],
    });
    const result = store.getTurnByMessageId("answer");
    expect(result).toMatchObject({
      turnId: "turn-1",
      outputTokens: 900,
      totalTokens: 2400,
      ttftMs: 500,
    });
    expect(store.getTurnByMessageId("progress")).toBeNull();
    expect(store.getTurnByMessageId("after")).toBeNull();
    expect(store.getThreadSummary().session).toMatchObject({
      turns: 1,
      totalTokens: 2400,
      cacheHitRate: 0.8,
    });
    expect(store.getThreadSummary()).toBe(store.getThreadSummary());
  });
  it("merges all session counters without double counting reasoning, cache, or overlapping pages", () => {
    const store = new TpsStore(thread.id);
    const all = Array.from({ length: 16 }, (_, i) => turn(i + 1));
    const data = { thread, providerTurns: all.slice(4) };
    store.update(data, true);
    expect(store.getThreadSummary().session).toMatchObject({
      turns: 12,
      isPartial: true,
      totalTokens: 28800,
    });
    store.setHistory(olderTurnCounts(all));
    expect(store.getThreadSummary().session).toMatchObject({
      turns: 16,
      isPartial: false,
      totalTokens: 38400,
      cachedInputTokens: 19200,
      reasoningTokens: 160,
      cacheHitRate: 0.8,
    });
    store.update({ ...data, providerTurns: [...all.slice(2), turn(16, 100)] }, true);
    expect(store.getThreadSummary().session).toMatchObject({ turns: 16, totalTokens: 37600 });
    store.update({ ...data, providerTurns: all });
    expect(store.getThreadSummary().session).toMatchObject({ turns: 16, totalTokens: 38400 });
  });
  it("keeps earlier counts and reply details when message paging finishes before provider turns do", () => {
    const all = Array.from({ length: 16 }, (_, i) => turn(i + 1));
    const store = new TpsStore(thread.id);
    const recent = { thread, providerTurns: all.slice(4) };
    store.update(recent, true);
    store.setHistory(olderTurnCounts(all));
    const expanded = { ...recent, turnItems: [answer] };
    store.update(expanded, false);
    expect(store.getThreadSummary().session).toMatchObject({
      turns: 16,
      totalTokens: 38400,
      isPartial: false,
    });
    expect(store.getTurnByMessageId("answer")).toMatchObject({ totalTokens: 2400, ttftMs: 1000 });
    const reopened = new TpsStore(thread.id);
    reopened.update(expanded, false);
    expect(reopened.needsHistory).toBe(true);
    reopened.setHistory(olderTurnCounts(all));
    reopened.update(expanded, false);
    expect(reopened.getThreadSummary().session.totalTokens).toBe(38400);
  });
  it("ignores late history records for dropped prompts and accepts an authoritative zero", () => {
    const store = new TpsStore(thread.id);
    store.update(
      { ...view, providerTurns: [turn(1, 0), { ...turn(2), promptDropped: true }] },
      true,
    );
    store.setHistory(olderTurnCounts([turn(1), turn(2)]));
    expect(store.getThreadSummary()).toMatchObject({
      session: { turns: 1, totalTokens: 1500 },
      currentTurn: { outputTokens: 0, displayTps: 0 },
    });
  });
  it("tracks streaming output, tool waits and corrected final counts", () => {
    const store = new TpsStore(thread.id);
    const live = { id: "turn-1", status: "running", startedAt: timestamp(10) };
    const update = (items: Row[], second: number) =>
      store.update({ thread, providerTurns: [live], turnItems: items }, false, second * 1000);
    update([], 10.5);
    expect(store.getThreadSummary(10500).currentTurn).toMatchObject({
      ttftPending: true,
      liveTtftMs: 500,
    });
    const first = { ...answer, text: "a".repeat(400) };
    update([first], 12);
    expect(store.getThreadSummary(12000).currentTurn).toMatchObject({
      displayTps: 100,
      isEstimated: true,
      outputTokens: 100,
      ttftMs: 1000,
    });
    const tool = {
      id: "tool",
      type: "command_execution",
      providerTurnId: live.id,
      status: "running",
      startedAt: timestamp(12),
    };
    update([first, tool], 15);
    expect(store.getThreadSummary(15000).currentTurn).toMatchObject({
      waitingOnTool: true,
      toolWaitMs: 3000,
      decodeMs: 1000,
    });
    store.update(view);
    expect(store.getThreadSummary().currentTurn).toMatchObject({
      isEstimated: false,
      outputTokens: 900,
      toolUses: 0,
    });
  });
  it("uses the current provider's latest context and handles compaction and uncached input", () => {
    const meter = new TpsStore(thread.id);
    const usage = {
      ...turn(1).turnTokenUsage,
      cachedInputTokens: 0,
      otherUsage: { inputTokens: 20, outputTokens: 30 },
    };
    meter.update({
      ...view,
      providerTurns: [{ ...turn(1), turnTokenUsage: usage }],
      providerThreads: [
        {
          id: "provider",
          updatedAt: timestamp(21),
          contextUsage: {
            usedTokens: 9000,
            maxTokens: 10000,
            autoCompactThreshold: 8500,
            toolUses: 8,
          },
        },
      ],
      turnItems: [
        {
          id: "c1",
          type: "compaction",
          status: "completed",
          providerThreadId: "provider",
          afterTokenCount: 1000,
          completedAt: timestamp(22),
        },
        {
          id: "c2",
          type: "compaction",
          status: "completed",
          providerThreadId: "other",
          afterTokenCount: 500,
          completedAt: timestamp(23),
        },
      ],
    });
    expect(meter.getThreadSummary().session).toMatchObject({
      totalTokens: 2450,
      cacheHitRate: 0,
      contextUsedTokens: 1000,
      contextUsedPercent: 10,
      contextBudget: { remaining: 7500, compactFirst: true },
      toolUses: 8,
    });
    expect(formatCacheRate(0.99999)).toBe("99.9");
  });
  it("cancels open-chat history reads and timer updates when a pane closes", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    let state: Row = { status: "live", data: { value: view }, history: { hasMoreHistory: true } };
    let listener = () => {};
    const off = vi.fn();
    const registry = {
      get: () => state,
      subscribe: (_atom: unknown, cb: () => void) => {
        listener = cb;
        return off;
      },
    };
    let finish!: (rows: unknown[]) => void;
    const readTurns = vi.fn(
      (_ref: unknown, _signal: AbortSignal) =>
        new Promise<unknown[]>((resolve) => {
          finish = resolve;
        }),
    );
    const render = vi.fn();
    const dispose = observeTokens(
      { registry, details: { stateAtom: (r) => r }, readTurns },
      ref,
      render,
    );
    expect(readTurns).toHaveBeenCalledOnce();
    state = { ...state, sequence: 2 };
    listener();
    listener();
    await vi.advanceTimersByTimeAsync(250);
    expect(readTurns).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledTimes(2);
    listener();
    dispose();
    expect(readTurns.mock.calls[0][1].aborted).toBe(true);
    finish([turn(2)]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).toHaveBeenCalledTimes(2);
    expect(off).toHaveBeenCalledOnce();
  });
  it("keeps placement and reply controls independent of the appearance preset", () => {
    const values = new Map<string, string>([
      ["t3code-plugin:hud:mode:v1", "model-inline"],
      ["t3code-plugin:turn-stats:v1", "false"],
    ]);
    const storage = {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => void values.set(k, v),
    };
    const host = createPluginHost({ storage });
    expect(host.getTokenOptions()).toEqual({
      mode: "model-inline",
      stats: false,
      units: "compact",
    });
    host.setTokenOptions({ mode: "both", stats: true, units: "full" });
    host.setOptions(presets.reading);
    host.setOptions({ enabled: false });
    expect(createPluginHost({ storage }).getTokenOptions()).toEqual({
      mode: "both",
      stats: true,
      units: "full",
    });
    expect(() =>
      importPreferences(
        host,
        JSON.stringify({ t3hud: 2, preferences: { enabled: true }, tokens: { mode: "unknown" } }),
      ),
    ).toThrow();
    expect(host.getOptions().enabled).toBe(false);
  });
});
