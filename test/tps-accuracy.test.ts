import { describe, expect, it } from "vite-plus/test";
import { TpsStore, type Row, type TurnMetrics } from "../src/core/tps-engine.ts";

// Every scenario simulates a model that truly decodes at 100 tok/s, then checks what the HUD reports
// both when the turn is watched live and when the finished turn is loaded from a snapshot.
const TRUE_TPS = 100;
const T0 = Date.parse("2026-12-24T00:00:00.000Z");
const iso = (sec: number) => new Date(T0 + sec * 1000).toISOString();
const textOf = (tokens: number) => "abcd".repeat(Math.round(tokens));

type Step =
  | { kind: "text" | "reasoning"; from: number; to: number }
  | { kind: "tool"; from: number; to: number; args: number };
type Scenario = { steps: Step[]; end: number; output: number; reasoning?: number };
const text = (from: number, to: number): Step => ({ kind: "text", from, to });
const think = (from: number, to: number): Step => ({ kind: "reasoning", from, to });
/** `from` is when the call is issued, i.e. after its arguments were written. */
const tool = (from: number, to: number, args = 0): Step => ({ kind: "tool", from, to, args });

function simulate({ steps, end, output, reasoning = 0 }: Scenario) {
  const turnRow = (done: boolean) => ({
    id: "turn",
    threadId: "T",
    ordinal: 1,
    model: "m",
    status: done ? "completed" : "running",
    startedAt: iso(0),
    ...(done && {
      completedAt: iso(end),
      turnTokenUsage: {
        usageStatus: "complete",
        inputTokens: 1,
        outputTokens: output,
        reasoningTokens: reasoning,
      },
    }),
  });
  const changes: Array<[number, Row]> = [];
  const items = steps.map((step, index) => {
    const item = {
      id: "item-" + index,
      providerTurnId: "turn",
      startedAt: iso(step.from),
      ...(step.kind === "tool"
        ? { type: "file_change", newStr: textOf(step.args) }
        : { type: step.kind === "text" ? "assistant_message" : "reasoning", text: "" }),
    };
    const running = { ...item, status: "running", updatedAt: iso(step.from) };
    changes.push([step.from, running]);
    if (step.kind !== "tool") {
      const ticks = Math.round((step.to - step.from) * 10);
      for (let k = 1; k <= ticks; k++) {
        const at = step.from + k / 10;
        changes.push([at, { ...running, text: textOf((TRUE_TPS * k) / 10), updatedAt: iso(at) }]);
      }
    }
    const finished = {
      ...item,
      ...(step.kind === "tool" ? {} : { text: textOf((step.to - step.from) * TRUE_TPS) }),
      status: "completed",
      completedAt: iso(step.to),
      updatedAt: iso(step.to),
    };
    changes.push([step.to, finished]);
    return finished;
  });
  const store = new TpsStore("T");
  const current = new Map<unknown, Row>();
  const thread = { id: "T" };
  const pending = turnRow(false);
  for (const [at, item] of changes.sort((a, b) => a[0] - b[0])) {
    current.set(item.id, item);
    const now = T0 + at * 1000;
    store.update(
      { thread, providerTurns: [pending], turnItems: Array.from(current.values()) },
      false,
      now,
    );
    store.getThreadSummary(now);
  }
  const beforeEnd = store.getThreadSummary(T0 + end * 1000).currentTurn!;
  const projection = { thread, providerTurns: [turnRow(true)], turnItems: items };
  store.update(projection);
  const reloaded = new TpsStore("T");
  reloaded.update(projection);
  return {
    live: store.getThreadSummary().currentTurn!,
    beforeEnd,
    reloaded: reloaded.getThreadSummary().currentTurn!,
  };
}

function expectAccurate(turns: TurnMetrics[], tolerance: number) {
  for (const turn of turns) {
    expect(Math.abs(turn.decodeTps - TRUE_TPS)).toBeLessThanOrEqual(TRUE_TPS * tolerance);
  }
}

describe("TPS accuracy against a known 100 tok/s model", () => {
  it("plain text reply", () => {
    const r = simulate({ steps: [text(2, 12)], end: 12, output: 1000 });
    expectAccurate([r.live, r.reloaded], 0.01);
    expect(r.live.ttftMs).toBe(2000);
    // End-to-end speed keeps the 2s first-token wait: 1000 tokens over 12s
    expect(r.live.genTps).toBeCloseTo(1000 / 12, 2);
    expect(r.live.isSpeedEstimated).toBe(false);
  });

  it("visible reasoning followed by text", () => {
    const steps = [think(2, 7), text(7, 12)];
    const r = simulate({ steps, end: 12, output: 1000, reasoning: 500 });
    expectAccurate([r.live, r.reloaded], 0.01);
    expect(r.reloaded.decodeTokens).toBe(1000);
  });

  it("text, tool, then text after a wait", () => {
    const steps = [text(2, 6), tool(6, 16), text(18, 24)];
    const r = simulate({ steps, end: 24, output: 1000 });
    expectAccurate([r.live, r.reloaded], 0.01);
    expect(r.live.isSpeedEstimated).toBe(false);
  });

  it("hidden reasoning before a short text reply", () => {
    const r = simulate({ steps: [text(10, 12)], end: 12, output: 1000, reasoning: 800 });
    expectAccurate([r.live, r.reloaded], 0.01);
    expect(r.live.outputTokens).toBe(1000);
    expect(r.live.decodeTokens).toBe(200);
    expect(r.live.isSpeedEstimated).toBe(false);
  });

  // Each step: 1s wait, 5s writing 500 argument tokens, 1s execution
  const editRun = (first: Step[], at: number, count: number) => [
    ...first,
    ...Array.from({ length: count }, (_, i) => tool(at + i * 7 + 6, at + i * 7 + 7, 500)),
  ];

  it("agent run with five consecutive edits", () => {
    const steps = [...editRun([text(1, 2)], 2, 5), text(38, 40)];
    const r = simulate({ steps, end: 40, output: 2800 });
    expectAccurate([r.live, r.reloaded], 0.05);
    expect(r.live.decodeTps).toBeCloseTo(r.reloaded.decodeTps, 0);
    expect(r.live.isSpeedEstimated && r.reloaded.isSpeedEstimated).toBe(true);
    // Already accurate while running, not only once the exact usage arrives
    expectAccurate([r.beforeEnd], 0.05);
  });

  it("agent run that opens with a tool call instead of text", () => {
    const steps = [...editRun([], 0, 5), text(36, 38)];
    const r = simulate({ steps, end: 38, output: 2700 });
    expectAccurate([r.live, r.reloaded], 0.05);
  });

  it("parallel edits issued together from one step", () => {
    const steps = [text(1, 2), tool(12, 13, 500), tool(12.05, 13, 500), text(14, 16)];
    const r = simulate({ steps, end: 16, output: 1300 });
    expectAccurate([r.live, r.reloaded], 0.05);
  });
});
