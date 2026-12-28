import { afterEach, describe, it, expect, vi } from "vite-plus/test";
import { TpsStore, olderTurnCounts, type Row } from "../src/core/tps-engine.ts";
import { observeTokens } from "../src/core/token-source.ts";
import { threadRef } from "../src/ui/token-mounts.tsx";
import { formatCacheRate } from "../src/ui/TokenStats.tsx";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { importPreferences, presets, tokenDefaults } from "../src/core/preferences.ts";
import { SpeedHistory } from "../src/core/tps-history.ts";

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
      ...tokenDefaults,
      mode: "model-inline",
      stats: false,
      units: "compact",
    });
    host.setTokenOptions({ mode: "both", stats: true, units: "full" });
    host.setOptions(presets.reading);
    host.setOptions({ enabled: false });
    expect(createPluginHost({ storage }).getTokenOptions()).toEqual({
      ...tokenDefaults,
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

  it("reads previous token settings, preserves the display controls and rejects malformed imports", () => {
    const values = new Map([
      [
        "t3hud:token-settings:v1",
        JSON.stringify({ mode: "thread-details", stats: false, units: "full" }),
      ],
    ]);
    const storage = {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => void values.set(k, v),
    };
    const host = createPluginHost({ storage });
    expect(host.getTokenOptions()).toEqual({
      ...tokenDefaults,
      mode: "thread-details",
      stats: false,
      units: "full",
    });
    expect(host.getTokenOptions().chart).toBe(true);
    host.setTokenOptions({
      mode: "both",
      chart: false,
      context: "icon",
      speed: false,
      trend: false,
    });
    const tokens = host.getTokenOptions();
    expect(tokens.chart).toBe(false);
    expect(createPluginHost({ storage }).getTokenOptions()).toEqual(tokens);
    expect(() =>
      importPreferences(
        host,
        JSON.stringify({
          t3hud: 2,
          preferences: { enabled: false },
          tokens: { ...tokens, context: "invalid" },
        }),
      ),
    ).toThrow();
    expect(host.getOptions().enabled).toBe(true);
    expect(host.getTokenOptions()).toEqual(tokens);
  });

  it("shows charts by default and honors the most recent explicit setting across upgrades", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
    const load = () => createPluginHost({ storage });
    expect(load().getTokenOptions().chart).toBe(true);
    expect(load().getTokenOptions().accent).toBe("#10b981");
    values.set("t3code-plugin:chart:v1", "false");
    values.set("t3code-plugin:accent:v1", "#2b85ce");
    expect(load().getTokenOptions().chart).toBe(false);
    values.set(
      "t3hud:token-settings:v1",
      JSON.stringify({ mode: "both", stats: true, units: "compact" }),
    );
    const host = load();
    expect(host.getTokenOptions().chart).toBe(false);
    expect(host.getTokenOptions().accent).toBe("#2b85ce");
    host.setTokenOptions({ chart: true, accent: "#ff9977" });
    expect(load().getTokenOptions()).toMatchObject({ chart: true, accent: "#ff9977" });
    expect(() => host.setTokenOptions({ accent: "var(--primary)" })).toThrow();
    expect(load().getTokenOptions().accent).toBe("#ff9977");
  });

  it("orders the last five completed turns across pages and preserves missing and zero cache rates", () => {
    const store = new TpsStore(thread.id);
    const rows = [4, 5, null, 0, 9, 10].map((cachedInputTokens, i) => ({
      ...turn(i + 1),
      turnTokenUsage: {
        inputTokens: 10,
        cachedInputTokens,
        outputTokens: 100,
        hasSubagents: i === 5,
      },
    }));
    const active = { ...turn(8), status: "running", turnTokenUsage: undefined };
    const dropped = { ...turn(7), promptDropped: true };
    store.update({ thread, providerTurns: [...rows.slice(4), dropped, active] }, true, 81000);
    store.setHistory(olderTurnCounts([...rows, turn(7)]));
    const result = store.getThreadSummary(81000);
    expect(result.recentCompletedTurns.map((row) => row.cacheHitRate)).toEqual([
      0.5,
      null,
      0,
      0.9,
      1,
    ]);
    expect(result.recentCompletedTurns.at(-1)?.hasSubagents).toBe(true);
    expect(result.currentTurn?.turnId).toBe(active.id);
    store.update({ thread, providerTurns: [...rows, dropped, turn(8)] });
    expect(store.getThreadSummary().recentCompletedTurns.map((row) => row.cacheHitRate)).toEqual([
      null,
      0,
      0.9,
      1,
      0.8,
    ]);
    expect(result.recentCompletedTurns.at(-1)?.turnId).toBe("turn-6");
  });

  it("imports the original inline HUD controls and remembers explicit curve choices", () => {
    const old = { context: "icon", speed: false, trend: false, units: "chinese" };
    const values = new Map([
      ["t3code-plugin:chart:v1", "true"],
      ["t3code-plugin:options:v1", JSON.stringify(old)],
    ]);
    const host = createPluginHost({
      storage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => void values.set(key, value),
      },
    });
    expect(host.getTokenOptions()).toEqual({ ...tokenDefaults, ...old, chart: true });
    importPreferences(
      host,
      JSON.stringify({
        t3hud: 1,
        preferences: {
          mode: "model-inline",
          speed: true,
          context: "muted",
          stats: false,
          chart: false,
          accent: "#228899",
          locale: "zh",
        },
      }),
    );
    expect(host.getTokenOptions()).toEqual({
      mode: "model-inline",
      speed: true,
      context: "muted",
      chart: false,
      accent: "#228899",
      stats: false,
      trend: false,
      units: "chinese",
    });
  });

  it("keeps the last measured rate when the most recent turn has no output and clears it when dropped", () => {
    const store = new TpsStore(thread.id);
    store.update({ ...view, providerTurns: [turn(1), turn(2, 0)] });
    expect(store.getThreadSummary().currentTurn?.turnId).toBe("turn-1");
    store.update({ ...view, providerTurns: [{ ...turn(1), promptDropped: true }, turn(2, 0)] });
    expect(store.getThreadSummary().currentTurn?.displayTps).toBe(0);
  });

  it("weights legacy model history by decoding time and skips incomplete records", () => {
    const base = {
      model: "m",
      threadId: thread.id,
      turnId: "1",
      outputTokens: 600,
      decodeTokens: 400,
      ttftMs: 500,
      decodeMs: 2000,
      genMs: 2500,
      completedAtMs: 3000,
    };
    const history = new SpeedHistory({
      getItem: (name) =>
        name.endsWith(":model-history:v2")
          ? JSON.stringify([
              base,
              null,
              { model: "invalid" },
              {
                ...base,
                turnId: "2",
                completedAtMs: 10000,
                ttftMs: 1500,
                decodeMs: 4000,
                genMs: 5500,
              },
            ])
          : null,
      setItem: () => {},
    });
    expect(history.models()).toEqual([{ model: "m", turns: 2, avgTps: 800 / 6, avgTtftMs: 1000 }]);
    expect(history.latest("desk", thread.id)).toBeUndefined();
  });

  it("persists only bounded speed measurements, reconciles corrections and isolates environments", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: vi.fn((k: string, v: string) => void values.set(k, v)),
    };
    const history = new SpeedHistory(storage);
    const session = new TpsStore(thread.id, history, "desk");
    const first = { ...turn(1), model: "company/model" };
    session.update({ ...view, providerTurns: [first] });
    session.update({ ...view, providerTurns: [{ ...first }] });
    expect(storage.setItem).toHaveBeenCalledOnce();
    expect([...values.values()].join("")).not.toContain("Sample answer");
    const restored = new SpeedHistory(storage);
    expect(new TpsStore(thread.id, restored, "desk").getThreadSummary().currentTurn).toMatchObject({
      model: "model",
      ttftMs: 1000,
      decodeTokens: 890,
      displayTps: 890 / 9,
    });
    expect(new TpsStore(thread.id, restored, "remote").getThreadSummary().currentTurn).toBeNull();
    const other = new TpsStore(thread.id, history, "remote");
    other.update({ ...view, providerTurns: [first] });
    session.update({ ...view, providerTurns: [{ ...turn(1, 460), model: "model" }] });
    expect(history.models()).toEqual([
      { model: "model", turns: 2, avgTtftMs: 1000, avgTps: (890 + 450) / 18 },
    ]);
    session.update({ ...view, providerTurns: [{ ...first, promptDropped: true }] });
    expect(history.models()[0].turns).toBe(1);
    other.update({ ...view, providerTurns: [{ ...turn(1, 0), model: "model" }] });
    expect(history.models()).toEqual([]);
    session.update({
      thread,
      providerTurns: Array.from({ length: 205 }, (_, i) => ({ ...turn(i + 1), model: "model" })),
    });
    expect(new SpeedHistory(storage).models()[0].turns).toBe(200);
    history.clear();
    const reopened = new SpeedHistory(storage);
    new TpsStore(thread.id, reopened, "desk").update({ ...view, providerTurns: [first] });
    expect(reopened.models()).toEqual([]);
  });
});
