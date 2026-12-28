import { describe, it, expect, vi } from "vite-plus/test";
import { TpsStore } from "../src/core/tps-engine.ts";
import { observeSnapshots } from "../src/core/token-source.ts";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { importPreferences } from "../src/core/preferences.ts";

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

describe("desktop snapshot compatibility", () => {
  it("hydrates cached dates and reads each window once without replaying it on every delta", async () => {
    const store = new TpsStore();
    const state = {
      status: "live",
      data: { value: view },
      history: { historyCursor: "page-2", hasMoreHistory: true },
    };
    const off = vi.fn();
    let read = () => {};
    const registry = {
      get: () => state,
      subscribe: (_atom: unknown, onChange: () => void) => {
        read = onChange;
        return off;
      },
    };
    const readTurns = vi.fn(async () => [turn(1, 10), turn(2)]);
    const stop = observeSnapshots(
      { registry, details: { stateAtom: (ref) => ref }, readTurns },
      ref,
      store,
    );
    expect(store.getTurnByMessageId("answer", thread.id, true)).toMatchObject({
      ttftMs: 1000,
      wallMs: 10000,
      outputTokens: 900,
    });
    await Promise.resolve();
    const full = store.getThreadSummary(thread.id);
    expect(full.session).toMatchObject({ turns: 2, totalTokens: 4800 });
    read();
    expect(store.getThreadSummary(thread.id)).toBe(full);
    state.history.historyCursor = "page-1";
    read();
    expect(store.getThreadSummary(thread.id).session.totalTokens).toBe(4800);
    expect(readTurns).toHaveBeenCalledOnce();
    stop();
    expect(off).toHaveBeenCalledOnce();
  });
  it("ignores late history after the pane closes", async () => {
    const store = new TpsStore();
    const state = { status: "live", data: { value: view }, history: { hasMoreHistory: true } };
    const registry = { get: () => state, subscribe: () => () => {} };
    const readTurns = vi.fn(async (_ref: unknown, _signal: AbortSignal) => [turn(2)]);
    const stop = observeSnapshots(
      { registry, details: { stateAtom: (ref) => ref }, readTurns },
      ref,
      store,
    );
    stop();
    await Promise.resolve();
    expect(readTurns.mock.calls[0][1].aborted).toBe(true);
    expect(store.getThreadSummary(thread.id).session.turns).toBe(1);
  });
  it("reads existing display preferences and keeps the restored HUD settings authoritative", () => {
    const data = new Map([
      [
        "t3hud:token-settings:v1",
        JSON.stringify({ mode: "model-inline", stats: false, chart: false }),
      ],
    ]);
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    };
    const host = createPluginHost({ storage });
    expect(host.getHudMode()).toBe("model-inline");
    expect(host.getShowTurnStats()).toBe(false);
    importPreferences(
      host,
      JSON.stringify({
        t3hud: 2,
        preferences: { enabled: false },
        tokens: { mode: "both", stats: true },
      }),
    );
    const next = createPluginHost({ storage });
    expect(next.getHudMode()).toBe("thread-details");
    expect(next.getShowTurnStats()).toBe(true);
    expect(next.getOptions().enabled).toBe(false);
  });
});
