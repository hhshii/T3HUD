import { describe, expect, it } from "vite-plus/test";
import { TpsStore, type Row } from "../src/core/tps-engine.ts";
import { historySeries } from "../src/core/tps-series.ts";
import { SpeedHistory } from "../src/core/tps-history.ts";

const thread = { id: "sample" };
const running = { id: "turn", status: "running", startedAt: 0 };
const text = (n: number, at: number, type = "assistant_message") => ({
  id: "msg",
  providerTurnId: running.id,
  type,
  startedAt: 1000,
  updatedAt: at,
  text: "abcd".repeat(n),
});
const usage = (outputTokens: number, updatedAt: number) => ({
  ...running,
  tokenUsage: { outputTokens, updatedAt },
});
function meter() {
  const store = new TpsStore(thread.id);
  const read = (now: number) => store.getThreadSummary(now).currentTurn!;
  function update(now: number, turnItems: Row[], turn: Row = running) {
    store.update({ thread, providerTurns: [turn], turnItems }, false, now);
    return read(now);
  }
  update(0, []);
  return { read, update };
}

describe("live decode sampling", () => {
  it("preserves post-tool first-token timing when the same message spans a pane switch", () => {
    const history = new SpeedHistory();
    const store = new TpsStore(thread.id, history);
    const tool = {
      id: "call",
      providerTurnId: running.id,
      type: "command_execution",
      status: "completed",
      startedAt: 3000,
      completedAt: 5000,
    };
    const view = (n: number, at: number) => ({
      thread,
      providerTurns: [running],
      turnItems: [text(n, at), tool],
    });
    store.update({ thread, providerTurns: [running] }, false, 0);
    store.update({ thread, providerTurns: [running], turnItems: [text(200, 3000)] }, false, 3000);
    store.update(view(210, 7000), false, 7000);
    store.update(view(300, 8000), false, 8000);
    expect(store.getThreadSummary(8000).currentTurn?.displayTps).toBe(100);
    store.retainCurrentCurve();
    const reopened = new TpsStore(thread.id, history);
    reopened.update(view(300, 8000), false, 8000);
    expect(reopened.getThreadSummary(8000).currentTurn?.displayTps).toBe(100);
    reopened.update(view(400, 9000), false, 9000);
    expect(reopened.getThreadSummary(9000).currentTurn?.displayTps).toBe(100);
  });

  it("retains the observed curve across pane switches without counting unseen output as a burst", () => {
    const history = new SpeedHistory();
    const open = (env = "desk") => new TpsStore(thread.id, history, env);
    const view = (n: number, at: number) => ({
      thread,
      providerTurns: [running],
      turnItems: [text(n, at)],
    });
    const first = open();
    first.update(view(0, 0), false, 0);
    first.update(view(100, 2000), false, 2000);
    first.update(view(130, 2500), false, 2500);
    const samples = first.getThreadSummary(2500).currentTurn!.tpsSeries;
    expect(samples.map((p) => p.tps)).toEqual([100, 130]);
    first.retainCurrentCurve();

    const other = open("remote");
    other.update(view(500, 6000), false, 6000);
    expect(other.getThreadSummary(6000).currentTurn!.tpsSeries).toEqual([]);
    const resumed = open();
    resumed.update(view(500, 6000), false, 6000);
    expect(resumed.getThreadSummary(6000).currentTurn!.tpsSeries).toEqual(samples);
    resumed.update(view(530, 6500), false, 6500);
    const fresh = resumed.getThreadSummary(6500).currentTurn!;
    expect(fresh.tpsSeries.at(-1)).toMatchObject({ gapBefore: true, tps: 30 });
    expect(fresh.peakTps).toBe(130);

    const done = {
      ...view(530, 7000),
      providerTurns: [
        {
          ...running,
          status: "completed",
          completedAt: 7000,
          turnTokenUsage: { outputTokens: 530 },
        },
      ],
    };
    resumed.update(done, false, 7000);
    const final = resumed.getThreadSummary(7000).currentTurn!;
    resumed.retainCurrentCurve();
    const reopened = open();
    reopened.update(done, false, 9000);
    expect(reopened.getThreadSummary(9000).currentTurn!.tpsSeries).toEqual(final.tpsSeries);
  });

  it("reconstructs the initial wait and separate generation segments for reopened turns", () => {
    const turn = {
      wallMs: 10000,
      ttftMs: 1000,
      ttftPending: false,
      displayTps: 50,
      toolSpans: [{ startSec: 3, endSec: 5 }],
    };
    expect(historySeries(turn).map((p) => [p.elapsedSec, p.tps, p.phase])).toEqual([
      [0, 0, "gen"],
      [0.97, 0, "gen"],
      [1, 50, "gen"],
      [2.97, 50, "gen"],
      [3, 0, "tool"],
      [5, 50, "gen"],
      [10, 50, "gen"],
    ]);
    expect(historySeries({ ...turn, ttftPending: true })).toEqual([]);
    expect(historySeries({ ...turn, toolSpans: [{ startSec: 3, endSec: 10 }] }).at(-1)?.phase).toBe(
      "tool",
    );
  });
  it("publishes the open edge immediately and expires deltas at one second", () => {
    const { update, read } = meter();
    const a = update(1000, [text(50, 1000)]);
    expect(a.rollingTps).toBe(50);
    expect(a.tpsSeries).toHaveLength(1);
    const b = update(1150, [text(75, 1150)]);
    expect(b.tpsSeries).toEqual([{ elapsedSec: 1, tps: 75, cumulativeTokens: 75, phase: "gen" }]);
    expect(a.tpsSeries[0].tps).toBe(50);
    const c = read(1260);
    expect(c.tpsSeries).toHaveLength(2);
    expect(c.tpsSeries[0]).toEqual(b.tpsSeries[0]);
    const d = update(2000, [text(175, 2000)]);
    expect(d.rollingTps).toBe(125);
    expect(d.peakTps).toBe(125);
    expect(read(3000).rollingTps).toBe(0);
    expect(read(4500).tpsSeries.at(-1)?.tps).toBe(0);
  });

  it("uses a bounded 60-second window and never treats an existing snapshot as a burst", () => {
    const store = new TpsStore(thread.id);
    const update = (n: number) => {
      const at = 10000 + n * 250;
      store.update(
        { thread, providerTurns: [running], turnItems: [text(1000 + n * 25, at)] },
        false,
        at,
      );
      return store.getThreadSummary(at).currentTurn!;
    };
    expect(update(0).tpsSeries).toEqual([]);
    for (let i = 1; i < 600; i++) update(i);
    const final = update(600);
    expect(final.peakTps).toBe(100);
    expect(final.rollingTps).toBe(100);
    expect(final.tpsSeries.length).toBeLessThanOrEqual(242);
    expect(final.tpsSeries[0].elapsedSec).toBeGreaterThanOrEqual(99.75);
    expect(final.tpsSeries.at(-1)?.elapsedSec).toBe(160);
    expect(final.tpsSeries.every((p, i, all) => !i || all[i - 1].elapsedSec < p.elapsedSec)).toBe(
      true,
    );
  });

  it("reconciles live counts with mirrored text, handles resets and keeps the final exact speed", () => {
    const { update } = meter();
    const start = update(1000, [], usage(80, 1000));
    expect(start.rollingTps).toBe(80);
    const first = { ...text(50, 2000), startedAt: 2000 };
    const next = update(2000, [first], usage(130, 2000));
    expect(next.rollingTps).toBe(50);
    expect(next.tpsSeries.at(-1)?.cumulativeTokens).toBe(130);
    expect(update(2000, [first], usage(130, 2000)).rollingTps).toBe(50);
    expect(update(2100, [first], usage(20, 1900)).outputTokens).toBe(130);
    expect(update(2200, [first], usage(20, 2000)).outputTokens).toBe(130);
    expect(update(2300, [first], usage(20, 2300)).outputTokens).toBe(150);
    const done = update(4000, [first], {
      ...running,
      status: "completed",
      completedAt: 4000,
      turnTokenUsage: { outputTokens: 280, reasoningTokens: 80, usageStatus: "complete" },
    });
    expect(done).toMatchObject({
      ttftMs: 2000,
      decodeMs: 2000,
      decodeTps: 100,
      outputTokens: 280,
      rollingTps: 0,
    });
    expect(done.tpsSeries.at(-1)?.cumulativeTokens).toBe(280);
  });

  it("distributes batched tool arguments over their generation step and marks the tool gap", () => {
    const { update, read } = meter();
    const msg = text(100, 2000);
    update(2000, [msg]);
    const tool = {
      id: "call",
      providerTurnId: running.id,
      type: "file_change",
      status: "running",
      newStr: "abcd".repeat(400),
      startedAt: 6000,
    };
    update(6000, [msg, tool]);
    const wait = read(8000);
    expect(wait.peakTps).toBeLessThan(200);
    expect(wait.toolSpans).toEqual([{ startSec: 6, endSec: 8 }]);
    expect(wait.tpsSeries.find((p) => p.elapsedSec === 6)?.phase).toBe("gen");
    expect(wait.tpsSeries.at(-1)?.phase).toBe("tool");
    expect(wait.tpsSeries.find((p) => p.elapsedSec === 4)?.tps).toBe(100);
    const complete = { ...tool, status: "completed", completedAt: 8000 };
    const second = { ...text(110, 9000), startedAt: 1000 };
    update(9000, [second, complete]);
    const result = update(10000, [
      { ...second, text: "abcd".repeat(200), updatedAt: 10000 },
      complete,
    ]);
    expect(result.decodeMs).toBe(6000);
    expect(result.displayTps).toBe(100);
    expect(result.tpsSeries.at(-1)?.phase).toBe("gen");
  });
});
