import { describe, expect, it } from "vite-plus/test";
import {
  TpsStore,
  decodeCompactIds,
  estimateTokensFromText,
  formatDuration,
  formatModelName,
  formatTokens,
  formatTtft,
  sumMergedIntervals,
} from "../src/core/tps-engine.ts";
import { parseCompactNumber } from "../src/ui/RollingNumber.tsx";
import { formatCacheRate } from "../src/ui/SessionDetails.tsx";

describe("estimateTokensFromText", () => {
  it("estimates English and CJK text differently", () => {
    expect(estimateTokensFromText("")).toBe(0);
    expect(estimateTokensFromText("abcdefgh")).toBe(2);
    expect(estimateTokensFromText("你好世界你好")).toBe(4);
  });
});

describe("sumMergedIntervals", () => {
  it("merges overlapping tool intervals and clips to turn bounds", () => {
    const total = sumMergedIntervals(
      [
        { startMs: 900, endMs: 2500 },
        { startMs: 2000, endMs: 4000 },
        { startMs: 6000, endMs: 8500 },
      ],
      1000,
      8000,
    );
    expect(total).toBe(5000);
  });
});

describe("decodeCompactIds", () => {
  it("hydrates compact numeric IDs in snapshot projections", () => {
    const frame = {
      kind: "snapshot",
      ids: ["thread-1", "turn-1", "item-1"],
      projection: {
        thread: { id: 0 as unknown as string, title: "Demo" },
        providerTurns: [
          { id: 1 as unknown as string, threadId: 0 as unknown as string, status: "completed" },
        ],
        turnItems: [
          {
            id: 2 as unknown as string,
            threadId: 0 as unknown as string,
            providerTurnId: 1 as unknown as string,
            type: "command_execution",
          },
        ],
      },
    };
    decodeCompactIds(frame);
    expect(frame.projection.thread.id).toBe("thread-1");
    expect(frame.projection.providerTurns[0].id).toBe("turn-1");
    expect(frame.projection.turnItems[0].providerTurnId).toBe("turn-1");
  });
});

function subscribe(store: TpsStore, id: string, threadId: string) {
  store.handleOutboundMessage(
    JSON.stringify({
      _tag: "Request",
      id,
      tag: "orchestration.subscribeThread",
      payload: { threadId },
    }),
  );
  return (...values: unknown[]) =>
    store.handleInboundMessage(JSON.stringify({ _tag: "Chunk", requestId: id, values }));
}
const iso = (time: number) => new Date(time).toISOString();
const snapshot = (projection: object, extra: object = {}) => ({
  kind: "snapshot",
  ...extra,
  projection,
});
const update = (type: string) => (sequence: number, payload: object) => ({
  kind: "event",
  sequence,
  event: { type, payload },
});
const turnUpdate = update("provider-turn.updated");
const itemUpdate = update("turn-item.updated");
const providerUpdate = update("provider-thread.updated");
const threadUpdate = update("thread.updated");
const messageDelta = (
  sequence: number,
  id: string,
  chunk: string,
  occurredAt: string,
  extra: object = {},
) => ({
  kind: "text-delta",
  target: "message",
  sequence,
  id,
  chunk,
  occurredAt,
  ...extra,
});

describe("TpsStore end-to-end RPC flow", () => {
  it("computes live estimated TPS during streaming and exact tool-excluded TPS on completion", () => {
    let clock = Date.parse("2026-12-16T10:00:00.000Z");
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-1", "thread-abc");

    send(
      turnUpdate(1, {
        id: "turn-1",
        threadId: "thread-abc",
        ordinal: 1,
        status: "running",
        model: "openai/gpt-6.3-astra",
        startedAt: "2026-12-16T10:00:00.000Z",
        completedAt: null,
      }),
    );

    clock += 1000;
    send(messageDelta(2, "msg-1", "a".repeat(200), iso(clock)));
    clock += 1000;
    send(messageDelta(3, "msg-1", "b".repeat(200), iso(clock)));

    const liveTurn = store.getThreadSummary().currentTurn!;
    expect(liveTurn.isRunning).toBe(true);
    expect(liveTurn.isEstimated).toBe(true);
    expect(liveTurn.model).toBe("gpt-6.3-astra");
    expect(liveTurn.outputTokens).toBe(100);
    expect(liveTurn.ttftMs).toBe(1000);
    expect(liveTurn.ttftPending).toBe(false);
    expect(liveTurn.displayTps).toBeGreaterThan(40);

    send(
      itemUpdate(4, {
        id: "cmd-1",
        threadId: "thread-abc",
        providerTurnId: "turn-1",
        type: "command_execution",
        status: "completed",
        startedAt: "2026-12-16T10:00:02.000Z",
        completedAt: "2026-12-16T10:00:08.000Z",
      }),
    );

    clock = Date.parse("2026-12-16T10:00:10.000Z");
    send(
      turnUpdate(5, {
        id: "turn-1",
        threadId: "thread-abc",
        ordinal: 1,
        status: "completed",
        model: "openai/gpt-6.3-astra",
        startedAt: "2026-12-16T10:00:00.000Z",
        completedAt: "2026-12-16T10:00:10.000Z",
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 1200,
          outputTokens: 400,
          reasoningTokens: 120,
          hasSubagents: false,
        },
      }),
    );

    const doneTurn = store.getThreadSummary().currentTurn!;
    expect(doneTurn.isRunning).toBe(false);
    expect(doneTurn.isEstimated).toBe(false);
    expect(doneTurn.outputTokens).toBe(400);
    expect(doneTurn.reasoningTokens).toBe(120);
    expect(doneTurn.wallMs).toBe(10000);
    expect(doneTurn.toolWaitMs).toBe(6000);
    expect(doneTurn.genMs).toBe(4000);
    expect(doneTurn.ttftMs).toBe(1000);
    expect(doneTurn.decodeMs).toBe(3000);
    // 120 reasoning tokens were never shown, so neither they nor their time count toward speed
    expect(doneTurn.decodeTokens).toBe(280);
    expect(doneTurn.decodeTps).toBeCloseTo(280 / 3, 2);
    expect(doneTurn.displayTps).toBeCloseTo(280 / 3, 2);
    expect(doneTurn.genTps).toBe(100);
    expect(doneTurn.wallTps).toBe(40);
    expect(doneTurn.tpsSeries.length).toBeGreaterThanOrEqual(2);

    const leaderboard = store.getModelLeaderboard();
    expect(leaderboard).toHaveLength(1);
    expect(leaderboard[0].model).toBe("gpt-6.3-astra");
    expect(leaderboard[0].avgTps).toBeCloseTo(280 / 3, 2);
    expect(leaderboard[0].avgTtftMs).toBe(1000);
    expect(leaderboard[0].turns).toBe(1);
  });

  it("tracks pending TTFT live before first token arrives and derives TTFT from snapshot items", () => {
    let clock = Date.parse("2026-12-16T11:00:00.000Z");
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-2", "thread-ttft");

    send(
      turnUpdate(1, {
        id: "turn-pending",
        threadId: "thread-ttft",
        ordinal: 1,
        status: "running",
        model: "claude-opus-4-6",
        startedAt: "2026-12-16T11:00:00.000Z",
        completedAt: null,
      }),
    );

    clock += 850;
    const waiting = store.getThreadSummary().currentTurn!;
    expect(waiting.ttftPending).toBe(true);
    expect(waiting.ttftMs).toBeNull();
    expect(waiting.liveTtftMs).toBe(850);
    expect(formatTtft(850)).toBe("850ms");
    expect(formatTtft(1460)).toBe("1.5s");

    send(
      snapshot(
        {
          thread: { id: "thread-snap", title: "Snap" },
          turnItems: [
            {
              id: "item-a",
              threadId: "thread-snap",
              providerTurnId: "turn-snap",
              type: "assistant_message",
              status: "completed",
              startedAt: "2026-12-16T12:00:00.620Z",
              completedAt: "2026-12-16T12:00:03.620Z",
            },
          ],
          providerTurns: [
            {
              id: "turn-snap",
              threadId: "thread-snap",
              ordinal: 1,
              status: "completed",
              model: "claude-opus-4-6",
              startedAt: "2026-12-16T12:00:00.000Z",
              completedAt: "2026-12-16T12:00:03.620Z",
              turnTokenUsage: {
                usageScope: "main_agent",
                usageStatus: "complete",
                inputTokens: 500,
                outputTokens: 300,
                hasSubagents: false,
              },
            },
          ],
        },
        { snapshotSequence: 10 },
      ),
    );

    const snap = store.getThreadSummary("thread-snap").currentTurn!;
    expect(snap.ttftMs).toBe(620);
    expect(snap.decodeMs).toBe(3000);
    expect(snap.decodeTps).toBe(100);
    expect(snap.tpsSeries.length).toBeGreaterThanOrEqual(3);
    expect(snap.tpsSeries[0].elapsedSec).toBe(0);
    expect(snap.tpsSeries[0].tps).toBe(0);
  });

  it("formats durations and model names cleanly", () => {
    expect(formatDuration(98000)).toBe("1m 38s");
    expect(formatDuration(4250)).toBe("4.3s");
    expect(formatModelName("anthropic/claude-opus-4-6")).toBe("claude-opus-4-6");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(12345)).toBe("12.3k");
    expect(formatTokens(1234567)).toBe("1.2m");
  });

  it("maintains a fixed 60-second rolling window and isolates main vs side chat threads", () => {
    let clock = Date.parse("2026-12-16T13:00:00.000Z");
    const store = new TpsStore({ now: () => clock, autoSwitchOnSubscribe: false });
    store.setActiveThreadId("thread-main");

    const sendMain = subscribe(store, "req-main", "thread-main");
    const sendSide = subscribe(store, "req-side", "thread-side");
    expect(store.activeThreadId).toBe("thread-main");

    sendMain(
      turnUpdate(1, {
        id: "turn-main-1",
        threadId: "thread-main",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(clock),
      }),
    );
    sendSide(
      turnUpdate(1, {
        id: "turn-side-1",
        threadId: "thread-side",
        ordinal: 1,
        status: "running",
        model: "anthropic/claude-sonnet-4-6",
        startedAt: iso(clock),
      }),
    );

    for (let i = 1; i <= 125; i++) {
      clock += 1000;
      sendMain(messageDelta(i + 1, "msg-main", "a".repeat(80), iso(clock)));
      if (i <= 3) {
        sendSide(messageDelta(i + 1, "msg-side", "b".repeat(200), iso(clock)));
      }
    }

    const mainTurn = store.getThreadSummary("thread-main").currentTurn!;
    const sideTurn = store.getThreadSummary("thread-side").currentTurn!;
    expect(mainTurn.model).toBe("gemini-4-neon");
    expect(sideTurn.model).toBe("claude-sonnet-4-6");
    expect(mainTurn.tpsSeries.length).toBeGreaterThanOrEqual(60);
    expect(mainTurn.tpsSeries.length).toBeLessThanOrEqual(62);
    expect(mainTurn.tpsSeries[0].elapsedSec).toBeGreaterThanOrEqual(64);
    expect(mainTurn.tpsSeries[mainTurn.tpsSeries.length - 1].elapsedSec).toBeGreaterThanOrEqual(
      124,
    );
    for (let i = 1; i < mainTurn.tpsSeries.length; i++) {
      expect(mainTurn.tpsSeries[i].elapsedSec).toBeGreaterThan(
        mainTurn.tpsSeries[i - 1].elapsedSec,
      );
    }
    expect(sideTurn.outputTokens).toBe(150);
  });

  it("avoids fake 0s ramp when joining mid-turn and keeps series strictly monotonic on out-of-order timestamps", () => {
    const turnStart = Date.parse("2026-12-16T14:00:00.000Z");
    let clock = turnStart + 115000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-mid", "thread-mid");
    send(
      turnUpdate(1, {
        id: "turn-mid",
        threadId: "thread-mid",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(turnStart),
      }),
    );

    const offsets = [115000, 116000, 114000, 117000, 118000];
    offsets.forEach((off, idx) => {
      clock = Math.max(clock, turnStart + off);
      send(messageDelta(idx + 2, "m-mid", "x".repeat(200), iso(turnStart + off)));
    });

    const pts = store.getThreadSummary("thread-mid").currentTurn!.tpsSeries;
    expect(pts.length).toBeGreaterThanOrEqual(2);
    expect(pts[0].elapsedSec).toBeGreaterThanOrEqual(110);
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].elapsedSec).toBeGreaterThan(pts[i - 1].elapsedSec);
    }
  });

  it("tracks live TPS immediately from turn-item.updated reasoning text and tool call inputs without double-counting text-delta", () => {
    const start = Date.parse("2026-12-16T15:00:00.000Z");
    let clock = start;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-reas", "thread-reas");
    send(
      turnUpdate(1, {
        id: "turn-reas",
        threadId: "thread-reas",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
      }),
    );

    clock = start + 2000;
    send(
      itemUpdate(2, {
        id: "reas-1",
        threadId: "thread-reas",
        providerTurnId: "turn-reas",
        type: "reasoning",
        status: "running",
        text: "a".repeat(400),
        startedAt: iso(start + 1000),
        updatedAt: iso(clock),
      }),
    );

    const afterReas = store.getThreadSummary("thread-reas").currentTurn!;
    expect(afterReas.ttftPending).toBe(false);
    expect(afterReas.outputTokens).toBe(100);
    expect(afterReas.displayTps).toBeGreaterThan(50);
    expect(afterReas.tpsSeries).toHaveLength(1);
    expect(afterReas.tpsSeries[0].elapsedSec).toBe(2);
    expect(afterReas.tpsSeries[0].tps).toBeCloseTo(100, 1);

    clock = start + 3000;
    send(
      itemUpdate(3, {
        id: "cmd-1",
        threadId: "thread-reas",
        providerTurnId: "turn-reas",
        type: "command_execution",
        status: "completed",
        input: "b".repeat(400),
        output: "c".repeat(4000),
        startedAt: iso(start + 2500),
        completedAt: iso(clock),
        updatedAt: iso(clock),
      }),
    );

    expect(store.getThreadSummary("thread-reas").currentTurn!.outputTokens).toBe(200);

    clock = start + 4000;
    send(
      itemUpdate(4, {
        id: "msg-item-1",
        threadId: "thread-reas",
        providerTurnId: "turn-reas",
        type: "assistant_message",
        status: "running",
        text: "",
        startedAt: iso(clock),
        updatedAt: iso(clock),
      }),
      messageDelta(5, "m1", "d".repeat(200), iso(clock), { mirrorItemId: "msg-item-1", offset: 0 }),
      itemUpdate(6, {
        id: "msg-item-1",
        threadId: "thread-reas",
        providerTurnId: "turn-reas",
        type: "assistant_message",
        status: "completed",
        text: "d".repeat(200),
        startedAt: iso(clock),
        completedAt: iso(clock),
        updatedAt: iso(clock),
      }),
    );

    expect(store.getThreadSummary("thread-reas").currentTurn!.outputTokens).toBe(250);
  });

  it("handles partial snapshots on long turns without bogus 9m TTFT or backwards curve loops", () => {
    const start = Date.parse("2026-12-16T16:00:00.000Z");
    const end = start + 546000; // 9m 6s
    const store = new TpsStore({ now: () => end });

    const send = subscribe(store, "req-partial", "thread-partial");

    // Partial snapshot only includes items near the end (tool at 8m55s, final message at 9m00s)
    send(
      snapshot(
        {
          thread: { id: "thread-partial", title: "Long Turn" },
          visibleTurnItems: [
            {
              id: "tool-tail",
              threadId: "thread-partial",
              providerTurnId: "turn-long",
              type: "command_execution",
              status: "completed",
              startedAt: iso(start + 535000),
              completedAt: iso(start + 538000),
            },
            {
              id: "msg-tail",
              threadId: "thread-partial",
              providerTurnId: "turn-long",
              type: "assistant_message",
              status: "completed",
              startedAt: iso(start + 540000),
              completedAt: iso(end),
            },
          ],
          providerTurns: [
            {
              id: "turn-long",
              threadId: "thread-partial",
              ordinal: 1,
              status: "completed",
              model: "google/gemini-4-neon",
              startedAt: iso(start),
              completedAt: iso(end),
              turnTokenUsage: {
                usageScope: "main_agent",
                usageStatus: "complete",
                inputTokens: 50000,
                outputTokens: 68200,
                hasSubagents: false,
              },
            },
          ],
        },
        { snapshotSequence: 99 },
      ),
    );

    const turn = store.getThreadSummary("thread-partial").currentTurn!;
    // Partial snapshot must not report a misleading 9m TTFT
    expect(turn.ttftMs).toBeNull();
    // Curve must start at rate (no fake 9m ramp from 0) and be strictly ascending in time
    expect(turn.tpsSeries[0].elapsedSec).toBe(0);
    expect(turn.tpsSeries[0].tps).toBeGreaterThan(100);
    for (let i = 1; i < turn.tpsSeries.length; i++) {
      expect(turn.tpsSeries[i].elapsedSec).toBeGreaterThan(turn.tpsSeries[i - 1].elapsedSec);
    }
  });

  it("publishes live points immediately and only refreshes the active 250ms edge", () => {
    const start = Date.parse("2026-12-16T17:00:00.000Z");
    let clock = start + 1000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-tick", "thread-tick");
    send(
      turnUpdate(1, {
        id: "turn-tick",
        threadId: "thread-tick",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
      }),
      messageDelta(2, "m-tick", "a".repeat(200), iso(clock)),
    );

    // First token is visible immediately; no closed 1-second bucket is required.
    const t1 = store.getThreadSummary("thread-tick").currentTurn!;
    expect(t1.tpsSeries).toHaveLength(1);
    expect(t1.tpsSeries[0].elapsedSec).toBe(1);
    expect(t1.tpsSeries[0].tps).toBeCloseTo(50, 1);

    // Inside the same 250ms slot, only the active edge may refresh.
    clock = start + 1150;
    const t1Mid = store.getThreadSummary("thread-tick").currentTurn!;
    expect(t1Mid.tpsSeries).toHaveLength(1);
    expect(t1Mid.tpsSeries[0].elapsedSec).toBe(1);
    expect(t1Mid.tpsSeries[0].tps).toBeCloseTo(50, 1);

    // Crossing the 250ms slot appends a new point without moving prior points.
    clock = start + 1260;
    const t2 = store.getThreadSummary("thread-tick").currentTurn!;
    expect(t2.tpsSeries).toHaveLength(2);
    expect(t2.tpsSeries[0]).toEqual(t1.tpsSeries[0]);
    expect(t2.tpsSeries[1].elapsedSec).toBeCloseTo(1.26, 2);

    // A later burst changes only the live edge, never the already-published history.
    clock = start + 2000;
    send(messageDelta(3, "m-tick", "a".repeat(400), iso(clock)));
    const t3 = store.getThreadSummary("thread-tick").currentTurn!;
    expect(t3.tpsSeries[0]).toEqual(t1.tpsSeries[0]);
    expect(t3.tpsSeries[t3.tpsSeries.length - 1].tps).toBeCloseTo(100, 1);

    // Silent pause: the trailing 1-second window decays naturally to zero.
    clock = start + 4250;
    const t4 = store.getThreadSummary("thread-tick").currentTurn!;
    expect(t4.tpsSeries[t4.tpsSeries.length - 1].elapsedSec).toBeCloseTo(4.25, 2);
    expect(t4.tpsSeries[t4.tpsSeries.length - 1].tps).toBe(0);
  });

  it("keeps ttftPending true when empty reasoning or lifecycle items arrive before any tokens", () => {
    const start = Date.parse("2026-12-16T18:00:00.000Z");
    let clock = start + 15000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-empty-item", "thread-empty-item");
    send(
      turnUpdate(1, {
        id: "turn-empty-item",
        threadId: "thread-empty-item",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
      }),
      itemUpdate(2, {
        id: "item-compaction",
        threadId: "thread-empty-item",
        providerTurnId: "turn-empty-item",
        type: "compaction",
        status: "running",
        startedAt: iso(start + 200),
        updatedAt: iso(start + 1000),
      }),
      itemUpdate(3, {
        id: "item-reas-placeholder",
        threadId: "thread-empty-item",
        providerTurnId: "turn-empty-item",
        type: "reasoning",
        status: "running",
        text: "",
        startedAt: iso(start + 500),
        updatedAt: iso(clock),
      }),
    );

    const turn = store.getThreadSummary("thread-empty-item").currentTurn!;
    expect(turn.isRunning).toBe(true);
    expect(turn.waitingOnTool).toBe(false);
    expect(turn.ttftPending).toBe(true);
    expect(turn.liveTtftMs).toBe(15000);
    expect(turn.outputTokens).toBe(0);
  });

  it("seeds running turn tokens from mid-turn snapshot without double-counting on re-snapshot", () => {
    const start = Date.parse("2026-12-16T18:10:00.000Z");
    const clock = start + 123000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-mid-snap", "thread-mid-snap");

    const snapshotPayload = snapshot({
      thread: { id: "thread-mid-snap", title: "Reloaded mid-turn" },
      providerTurns: [
        {
          id: "turn-mid-snap",
          ordinal: 2,
          status: "running",
          model: "google/gemini-4-neon",
          startedAt: iso(start),
          tokenUsage: null,
          turnTokenUsage: null,
        },
      ],
      visibleTurnItems: [
        {
          item: {
            id: "mid-reas",
            providerTurnId: "turn-mid-snap",
            type: "reasoning",
            status: "completed",
            text: "Discrepancy identified between the metric display refresh rate and the underlying time-series aggregation bucket interval.",
            startedAt: iso(start + 2000),
            updatedAt: iso(start + 6000),
          },
        },
        {
          item: {
            id: "mid-tool",
            providerTurnId: "turn-mid-snap",
            type: "dynamic_tool",
            toolName: "read_file",
            status: "completed",
            input: { Path: "/src/core/tps-engine.ts", StartLine: 1, EndLine: 200 },
            startedAt: iso(start + 8000),
            completedAt: iso(start + 9000),
            updatedAt: iso(start + 9000),
          },
        },
      ],
    });

    send(snapshotPayload);
    const first = store.getThreadSummary("thread-mid-snap").currentTurn!;
    expect(first.isRunning).toBe(true);
    expect(first.outputTokens).toBeGreaterThan(20);
    expect(first.displayTps).toBeGreaterThan(0);
    // A running snapshot has no trustworthy per-second history; never synthesize one.
    expect(first.tpsSeries).toHaveLength(0);

    // Re-receiving the exact same snapshot must be idempotent
    send(snapshotPayload);
    const second = store.getThreadSummary("thread-mid-snap").currentTurn!;
    expect(second.outputTokens).toBe(first.outputTokens);
    expect(second.tpsSeries).toHaveLength(0);
  });

  it("excludes post-tool TTFT when computing final Decode TPS", () => {
    const start = Date.parse("2026-12-16T19:00:00.000Z");
    let clock = start + 1000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-post-tool-ttft", "thread-post-tool-ttft");
    send(
      turnUpdate(1, {
        id: "turn-post-tool-ttft",
        threadId: "thread-post-tool-ttft",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
      }),
      messageDelta(2, "m-post-tool-ttft", "a".repeat(200), iso(clock)),
    );

    clock = start + 8000;
    send(
      itemUpdate(3, {
        id: "tool-post-ttft",
        threadId: "thread-post-tool-ttft",
        providerTurnId: "turn-post-tool-ttft",
        type: "command_execution",
        status: "completed",
        startedAt: iso(start + 2000),
        completedAt: iso(start + 8000),
      }),
    );

    clock = start + 9000;
    send(messageDelta(4, "m-post-tool-ttft-2", "b".repeat(200), iso(clock)));

    clock = start + 10000;
    send(
      turnUpdate(5, {
        id: "turn-post-tool-ttft",
        threadId: "thread-post-tool-ttft",
        ordinal: 1,
        status: "completed",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
        completedAt: iso(clock),
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 1000,
          outputTokens: 400,
          hasSubagents: false,
        },
      }),
    );

    const done = store.getThreadSummary("thread-post-tool-ttft").currentTurn!;
    expect(done.ttftMs).toBe(1000);
    expect(done.toolWaitMs).toBe(6000);
    expect(done.decodeMs).toBe(2000);
    expect(done.decodeTps).toBeCloseTo(200, 1);
    expect(done.displayTps).toBeCloseTo(200, 1);
  });

  it("does not double-count replayed text-delta offsets", () => {
    const start = Date.parse("2026-12-16T20:00:00.000Z");
    let clock = start + 1000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-duplicate-delta", "thread-duplicate-delta");
    send(
      turnUpdate(1, {
        id: "turn-duplicate-delta",
        threadId: "thread-duplicate-delta",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
      }),
    );

    const delta = {
      kind: "text-delta",
      target: "message",
      id: "m-duplicate-delta",
      offset: 0,
      chunk: "a".repeat(200),
    };
    send({ ...delta, sequence: 2, occurredAt: iso(clock) });
    clock = start + 2000;
    send({ ...delta, sequence: 3, occurredAt: iso(clock) });

    expect(store.getThreadSummary("thread-duplicate-delta").currentTurn!.outputTokens).toBe(50);
  });

  it("aggregates whole-session tokens, cache, reasoning, tools, cost, and context usage", () => {
    const start = Date.parse("2026-12-16T21:00:00.000Z");
    const clock = start + 100000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-session", "thread-session");
    send(
      snapshot({
        thread: { id: "thread-session", title: "Session" },
        providerThreads: [
          {
            id: "provider-thread-1",
            lastRunOrdinal: 2,
            updatedAt: iso(start + 99000),
            contextUsage: {
              usedTokens: 12000,
              maxTokens: 200000,
              autoCompactThreshold: 160000,
              inputTokens: 3000,
              cachedInputTokens: 2100,
              outputTokens: 500,
              reasoningOutputTokens: 150,
              toolUses: 7,
              durationMs: 65000,
              cost: { amount: 0.12, currency: "USD" },
            },
          },
        ],
        providerTurns: [
          {
            id: "turn-session-1",
            threadId: "thread-session",
            providerThreadId: "provider-thread-1",
            ordinal: 1,
            status: "completed",
            model: "openai/gpt-6.3-astra",
            startedAt: iso(start),
            completedAt: iso(start + 40000),
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 1000,
              cachedInputTokens: 600,
              cacheCreationTokens: 100,
              outputTokens: 200,
              reasoningTokens: 50,
              hasSubagents: false,
            },
          },
          {
            id: "turn-session-2",
            threadId: "thread-session",
            providerThreadId: "provider-thread-1",
            ordinal: 2,
            status: "completed",
            model: "openai/gpt-6.3-astra",
            startedAt: iso(start + 45000),
            completedAt: iso(start + 90000),
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 2000,
              cachedInputTokens: 1500,
              outputTokens: 300,
              reasoningTokens: 100,
              otherUsage: { inputTokens: 100, outputTokens: 50 },
              hasSubagents: true,
            },
          },
        ],
      }),
    );

    const session = store.getThreadSummary("thread-session").session;
    expect(session.turns).toBe(2);
    expect(session.inputTokens).toBe(3000);
    expect(session.cachedInputTokens).toBe(2100);
    expect(session.cacheCreationTokens).toBe(100);
    expect(session.outputTokens).toBe(500);
    expect(session.reasoningTokens).toBe(150);
    expect(session.otherTokens).toBe(150);
    expect(session.totalTokens).toBe(3650);
    expect(session.cacheHitRate).toBeCloseTo(0.7, 4);
    expect(session.contextUsedTokens).toBe(12000);
    expect(session.contextMaxTokens).toBe(200000);
    expect(session.contextAutoCompactTokens).toBe(160000);
    expect(session.contextUsedPercent).toBeCloseTo(6, 2);
    expect(session.contextBudget).toEqual({ limit: 160000, remaining: 148000, compactFirst: true });
    expect(session.toolUses).toBe(7);
    expect(session.durationMs).toBe(65000);
    expect(session.cost).toEqual({ amount: 0.12, currency: "USD" });
    expect(session.usageSource).toBe("turns");
    expect(session.isPartial).toBe(false);
    expect(session.updatedAtMs).toBe(start + 99000);
  });

  it("uses a newer post-compaction context size instead of stale provider context usage", () => {
    const start = Date.parse("2026-12-16T22:00:00.000Z");
    const clock = start + 20000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-compaction-session", "thread-compaction-session");
    send(
      snapshot({
        thread: { id: "thread-compaction-session", title: "Compacted" },
        providerThreads: [
          {
            id: "provider-thread-compact",
            updatedAt: iso(start + 10000),
            contextUsage: { usedTokens: 50000, maxTokens: 200000 },
          },
        ],
        providerTurns: [
          {
            id: "turn-compact",
            threadId: "thread-compaction-session",
            providerThreadId: "provider-thread-compact",
            ordinal: 1,
            status: "completed",
            model: "openai/gpt-6.3-astra",
            startedAt: iso(start),
            completedAt: iso(start + 9000),
          },
        ],
        visibleTurnItems: [
          {
            item: {
              id: "compaction-1",
              providerTurnId: "turn-compact",
              type: "compaction",
              status: "completed",
              beforeTokenCount: 50000,
              afterTokenCount: 12000,
              startedAt: iso(start + 11000),
              completedAt: iso(start + 12000),
              updatedAt: iso(start + 12000),
            },
          },
        ],
      }),
    );

    const session = store.getThreadSummary("thread-compaction-session").session;
    expect(session.contextUsedTokens).toBe(12000);
    expect(session.contextMaxTokens).toBe(200000);
    expect(session.contextAutoCompactTokens).toBeNull();
    expect(session.contextUsedPercent).toBeCloseTo(6, 2);
    expect(session.contextBudget).toEqual({
      limit: 200000,
      remaining: 188000,
      compactFirst: false,
    });
  });

  it("updates live session context usage from provider-thread.updated events", () => {
    const start = Date.parse("2026-12-16T23:00:00.000Z");
    let clock = start + 5000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-provider-thread", "thread-provider-thread");
    send(
      turnUpdate(1, {
        id: "turn-provider-thread",
        threadId: "thread-provider-thread",
        providerThreadId: "provider-thread-live",
        ordinal: 1,
        status: "running",
        model: "openai/gpt-6.3-astra",
        startedAt: iso(start),
      }),
      providerUpdate(2, {
        id: "provider-thread-live",
        lastRunOrdinal: 1,
        updatedAt: iso(clock),
        contextUsage: { usedTokens: 5000, maxTokens: 100000 },
      }),
    );

    expect(store.getThreadSummary("thread-provider-thread").session.contextUsedTokens).toBe(5000);

    clock = start + 7000;
    send(
      providerUpdate(3, {
        id: "provider-thread-live",
        lastRunOrdinal: 1,
        updatedAt: iso(clock),
        contextUsage: { usedTokens: 6500, maxTokens: 100000 },
      }),
    );

    const session = store.getThreadSummary("thread-provider-thread").session;
    expect(session.contextUsedTokens).toBe(6500);
    expect(session.contextUsedPercent).toBeCloseTo(6.5, 2);
  });

  it("preserves inter-tool decode time and records accurate leaderboard metrics for multi-tool snapshots", () => {
    const start = Date.parse("2026-12-17T00:00:00.000Z");
    const clock = start + 15000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-multi-tool-snap", "thread-multi-tool-snap");
    send(
      snapshot({
        thread: { id: "thread-multi-tool-snap", title: "Multi-tool snapshot" },
        providerTurns: [
          {
            id: "turn-multi-tool",
            threadId: "thread-multi-tool-snap",
            ordinal: 1,
            status: "completed",
            model: "openai/gpt-6.3-astra",
            startedAt: iso(start),
            completedAt: iso(start + 10000),
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 1000,
              outputTokens: 300,
              hasSubagents: false,
            },
          },
        ],
        turnItems: [
          {
            id: "msg-1",
            providerTurnId: "turn-multi-tool",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(start + 1000),
            completedAt: iso(start + 2000),
          },
          {
            id: "tool-1",
            providerTurnId: "turn-multi-tool",
            type: "command_execution",
            status: "completed",
            startedAt: iso(start + 2000),
            completedAt: iso(start + 4000),
          },
          {
            id: "msg-2",
            providerTurnId: "turn-multi-tool",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(start + 5000),
            completedAt: iso(start + 6000),
          },
          {
            id: "tool-2",
            providerTurnId: "turn-multi-tool",
            type: "command_execution",
            status: "completed",
            startedAt: iso(start + 6000),
            completedAt: iso(start + 8000),
          },
          {
            id: "msg-3",
            providerTurnId: "turn-multi-tool",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(start + 9000),
            completedAt: iso(start + 10000),
          },
        ],
      }),
    );

    const turn = store.getThreadSummary("thread-multi-tool-snap").currentTurn!;
    expect(turn.ttftMs).toBe(1000);
    expect(turn.toolWaitMs).toBe(4000);
    // Active decode intervals: [1s..2s] + [5s..6s] + [9s..10s] = 3000ms
    expect(turn.decodeMs).toBe(3000);
    expect(turn.decodeTps).toBeCloseTo(100, 1);

    // Leaderboard must reflect the post-items tool-excluded decodeTps, not raw wall time
    const leaderboard = store.getModelLeaderboard();
    expect(leaderboard).toHaveLength(1);
    expect(leaderboard[0].avgTps).toBeCloseTo(100, 1);
    expect(leaderboard[0].avgTtftMs).toBe(1000);
  });

  it("decays live ratePoints across silent gaps and ignores late or duplicate text-deltas", () => {
    const start = Date.parse("2026-12-17T01:00:00.000Z");
    let clock = start + 1000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-gap", "thread-gap");
    send(
      turnUpdate(1, {
        id: "turn-gap",
        threadId: "thread-gap",
        ordinal: 1,
        status: "running",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
      }),
      itemUpdate(2, {
        id: "item-gap-1",
        providerTurnId: "turn-gap",
        messageId: "msg-gap-1",
        type: "assistant_message",
        status: "running",
        text: "a".repeat(200),
        startedAt: iso(clock),
        updatedAt: iso(clock),
      }), // Replayed text-delta without mirrorItemId after turn-item.updated must not double-count
      messageDelta(3, "msg-gap-1", "a".repeat(200), iso(clock), { offset: 0 }),
    );

    expect(store.getThreadSummary("thread-gap").currentTurn!.outputTokens).toBe(50);

    // Jump 6 seconds forward (e.g. backgrounded tab / tool wait) and emit another burst
    clock = start + 7000;
    send(messageDelta(4, "msg-gap-2", "b".repeat(200), iso(clock), { offset: 0 }));

    const series = store.getThreadSummary("thread-gap").currentTurn!.tpsSeries;
    // Must contain a zero-rate point during the 6-second silence rather than bridging 50 tok/s
    expect(series.some((pt) => pt.elapsedSec > 1.5 && pt.elapsedSec < 6.9 && pt.tps === 0)).toBe(
      true,
    );
    expect(series[series.length - 1].tps).toBeCloseTo(50, 1);

    // Complete turn; late text-delta arriving afterward must be ignored
    clock = start + 8000;
    send(
      turnUpdate(5, {
        id: "turn-gap",
        threadId: "thread-gap",
        ordinal: 1,
        status: "completed",
        model: "google/gemini-4-neon",
        startedAt: iso(start),
        completedAt: iso(clock),
      }),
    );
    const doneBeforeLate = store.getThreadSummary("thread-gap").currentTurn!;
    clock = start + 9000;
    send(messageDelta(6, "msg-gap-2", "c".repeat(400), iso(clock), { offset: 200 }));
    const doneAfterLate = store.getThreadSummary("thread-gap").currentTurn!;
    expect(doneAfterLate.outputTokens).toBe(doneBeforeLate.outputTokens);
    expect(doneAfterLate.tpsSeries).toEqual(doneBeforeLate.tpsSeries);
  });

  it("scopes compaction by providerThreadId, prefers fresher turn tokenUsage, and filters promptDropped turns", () => {
    const start = Date.parse("2026-12-17T02:00:00.000Z");
    const clock = start + 30000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-session-edge", "thread-session-edge");
    send(
      snapshot({
        thread: {
          id: "thread-session-edge",
          title: "Edge Session",
          activeProviderThreadId: "pt-new",
        },
        providerThreads: [
          {
            id: "pt-old",
            updatedAt: iso(start + 5000),
            contextUsage: { usedTokens: 90000, maxTokens: 200000 },
          },
          {
            id: "pt-new",
            updatedAt: iso(start + 10000),
            contextUsage: {
              usedTokens: 14000,
              maxTokens: 200000,
              toolUses: 4,
              durationMs: 22000,
              cost: { amount: 0.0042, currency: "USD" },
            },
          },
        ],
        providerTurns: [
          {
            id: "turn-1",
            threadId: "thread-session-edge",
            providerThreadId: "pt-new",
            ordinal: 1,
            status: "completed",
            model: "openai/gpt-6.3-astra",
            startedAt: iso(start),
            completedAt: iso(start + 9000),
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 4000,
              cachedInputTokens: 3000,
              outputTokens: 500,
              hasSubagents: false,
            },
          },
          {
            id: "turn-2-missing-usage",
            threadId: "thread-session-edge",
            providerThreadId: "pt-new",
            ordinal: 2,
            status: "completed",
            model: "openai/gpt-6.3-astra",
            startedAt: iso(start + 12000),
            completedAt: iso(start + 20000),
            tokenUsage: {
              usedTokens: 26000,
              autoCompactThreshold: 170000,
              updatedAt: iso(start + 20000),
            },
          },
          {
            id: "turn-3-dropped",
            threadId: "thread-session-edge",
            providerThreadId: "pt-new",
            ordinal: 3,
            status: "cancelled",
            promptDropped: true,
            model: "openai/gpt-6.3-astra",
            startedAt: iso(start + 21000),
            completedAt: iso(start + 21500),
          },
        ],
        visibleTurnItems: [
          {
            // Newer compaction on pt-old must NOT override pt-new context usage
            item: {
              id: "compaction-old-pt",
              providerThreadId: "pt-old",
              type: "compaction",
              status: "completed",
              beforeTokenCount: 90000,
              afterTokenCount: 8000,
              completedAt: iso(start + 25000),
            },
          },
        ],
      }),
    );

    const summary = store.getThreadSummary("thread-session-edge");
    // promptDropped turn must be excluded from turns count and currentTurn
    expect(summary.turns).toHaveLength(2);
    expect(summary.session.turns).toBe(2);
    // Fresher turn.tokenUsage (26000 @ +20s) beats stale providerThread.contextUsage (14000 @ +10s)
    // and ignores compaction on pt-old, while preserving maxTokens/toolUses/durationMs/cost from pt-new
    expect(summary.session.contextUsedTokens).toBe(26000);
    expect(summary.session.contextMaxTokens).toBe(200000);
    expect(summary.session.contextAutoCompactTokens).toBe(170000);
    expect(summary.session.contextUsedPercent).toBeCloseTo(13, 2);
    expect(summary.session.toolUses).toBe(4);
    expect(summary.session.durationMs).toBe(22000);
    expect(summary.session.cost).toEqual({ amount: 0.0042, currency: "USD" });
    // turn-2-missing-usage completed without turnTokenUsage -> session totals must be flagged partial
    expect(summary.session.isPartial).toBe(true);
  });

  it("samples live tokenUsage output deltas during hidden reasoning without double-counting and exposes toolSpans", () => {
    const start = Date.parse("2026-12-17T03:00:00.000Z");
    let clock = start + 1000;
    const store = new TpsStore({ now: () => clock });

    const send = subscribe(store, "req-hidden-think", "thread-hidden-think");

    // Running turn starts with hidden reasoning: no text-delta, only live tokenUsage.outputTokens
    send(
      turnUpdate(1, {
        id: "turn-hidden-think",
        threadId: "thread-hidden-think",
        ordinal: 1,
        status: "running",
        model: "openai/gpt-6.3-astra",
        startedAt: iso(start),
        tokenUsage: {
          usedTokens: 5000,
          outputTokens: 80,
          reasoningOutputTokens: 80,
          updatedAt: iso(clock),
        },
      }),
    );

    const t1 = store.getThreadSummary("thread-hidden-think").currentTurn!;
    expect(t1.ttftPending).toBe(false);
    expect(t1.isEstimated).toBe(false);
    expect(t1.outputTokens).toBe(80);
    expect(t1.tpsSeries).toHaveLength(1);
    expect(t1.tpsSeries[0].tps).toBeCloseTo(80, 1);

    // Visible assistant message streams 50 estimated tokens, then tokenUsage reconciles to 130 total
    clock = start + 2000;
    send(
      messageDelta(2, "msg-hidden-1", "a".repeat(200), iso(clock), { offset: 0 }),
      turnUpdate(3, {
        id: "turn-hidden-think",
        threadId: "thread-hidden-think",
        ordinal: 1,
        status: "running",
        model: "openai/gpt-6.3-astra",
        startedAt: iso(start),
        tokenUsage: {
          usedTokens: 5130,
          outputTokens: 130,
          reasoningOutputTokens: 80,
          updatedAt: iso(clock),
        },
      }),
    );

    const t2 = store.getThreadSummary("thread-hidden-think").currentTurn!;
    expect(t2.outputTokens).toBe(130);
    // Trailing 1s window at +2s only contains the 50 new tokens (no double counting from 80->130)
    expect(t2.tpsSeries[t2.tpsSeries.length - 1].tps).toBeCloseTo(50, 1);

    // Active tool call produces an explicit toolSpan on TurnMetrics
    clock = start + 5000;
    send(
      itemUpdate(4, {
        id: "tool-active",
        providerTurnId: "turn-hidden-think",
        type: "command_execution",
        status: "running",
        startedAt: iso(start + 2500),
        updatedAt: iso(clock),
      }),
    );

    const t3 = store.getThreadSummary("thread-hidden-think").currentTurn!;
    expect(t3.waitingOnTool).toBe(true);
    expect(t3.toolSpans).toEqual([{ startSec: 2.5, endSec: 5 }]);
  });

  it("restores persisted historical turn data when idle or on a fresh store without active calls", () => {
    const start = Date.parse("2026-12-17T04:00:00.000Z");
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };

    const store1 = new TpsStore({ now: () => start + 5000, storage });
    const send = subscribe(store1, "req-hist", "thread-hist-1");
    send(
      snapshot({
        thread: { id: "thread-hist-1", title: "History Thread" },
        providerTurns: [
          {
            id: "turn-hist-1",
            threadId: "thread-hist-1",
            ordinal: 1,
            status: "completed",
            model: "google/gemini-4-neon",
            startedAt: iso(start),
            completedAt: iso(start + 5000),
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 1000,
              outputTokens: 400,
              hasSubagents: false,
            },
          },
        ],
        turnItems: [
          {
            id: "msg-hist-1",
            providerTurnId: "turn-hist-1",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(start + 1000),
            completedAt: iso(start + 5000),
          },
        ],
      }),
    );

    // Simulate reload: brand-new TpsStore with the same storage and no WebSocket traffic yet
    const store2 = new TpsStore({ now: () => start + 60000, storage });
    const restored = store2.getThreadSummary("thread-hist-1").currentTurn;
    expect(restored).not.toBeNull();
    expect(restored!.displayTps).toBeCloseTo(100, 1);
    expect(restored!.ttftMs).toBe(1000);
    expect(restored!.outputTokens).toBe(400);
    expect(restored!.tpsSeries.length).toBeGreaterThanOrEqual(2);

    // Brand-new thread with no turns of its own still gets global historical fallback via getLatestHistoryTurn
    expect(store2.getThreadSummary("thread-brand-new").currentTurn).toBeNull();
    const fallback = store2.getLatestHistoryTurn("thread-brand-new");
    expect(fallback).not.toBeNull();
    expect(fallback!.model).toBe("gemini-4-neon");
    expect(fallback!.displayTps).toBeCloseTo(100, 1);
  });

  it("computes full per-turn usage metrics, capping, partial/unavailable status, fallback tokenUsage, and history backward compatibility", () => {
    const start = Date.parse("2026-12-18T10:00:00.000Z");
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };
    const store = new TpsStore({ now: () => start + 20_000, storage });

    const send = subscribe(store, "req-usage", "thread-usage");

    send(
      snapshot({
        thread: { id: "thread-usage", title: "Usage Breakdown" },
        providerTurns: [
          {
            id: "turn-full",
            threadId: "thread-usage",
            ordinal: 1,
            status: "completed",
            model: "anthropic/claude-sonnet-4-6",
            startedAt: iso(start),
            completedAt: iso(start + 10_000),
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 2000,
              cachedInputTokens: 1500,
              cacheCreationTokens: 300,
              outputTokens: 500,
              reasoningTokens: 120,
              otherUsage: { inputTokens: 80, outputTokens: 20 },
              hasSubagents: true,
              models: ["anthropic/claude-sonnet-4-6", "openai/gpt-5", "claude-sonnet-4-6", ""],
            },
          },
          {
            id: "turn-capped-partial",
            threadId: "thread-usage",
            ordinal: 2,
            status: "completed",
            model: "openai/gpt-5",
            startedAt: iso(start + 10_000),
            completedAt: iso(start + 15_000),
            turnTokenUsage: {
              usageStatus: "partial",
              inputTokens: 500,
              cachedInputTokens: 900,
              cacheCreationTokens: 700,
              outputTokens: 100,
              hasSubagents: false,
              models: [],
            },
          },
          {
            id: "turn-fallback",
            threadId: "thread-usage",
            ordinal: 3,
            status: "completed",
            model: null,
            startedAt: iso(start + 15_000),
            completedAt: iso(start + 18_000),
            tokenUsage: {
              inputTokens: 1000,
              cachedInputTokens: 400,
              outputTokens: 200,
              reasoningOutputTokens: 50,
            },
          },
          {
            id: "turn-unavail",
            threadId: "thread-usage",
            ordinal: 4,
            status: "completed",
            startedAt: iso(start + 18_000),
            completedAt: iso(start + 19_000),
            turnTokenUsage: {
              usageStatus: "unavailable",
              inputTokens: 0,
              cachedInputTokens: 0,
              outputTokens: 0,
            },
          },
        ],
        turnItems: [
          {
            id: "item-tool-1",
            providerTurnId: "turn-full",
            type: "command_execution",
            status: "completed",
            startedAt: iso(start + 1000),
            completedAt: iso(start + 2000),
          },
          {
            id: "item-tool-2",
            providerTurnId: "turn-full",
            type: "file_change",
            status: "completed",
            startedAt: iso(start + 2500),
            completedAt: iso(start + 3000),
          },
          {
            id: "item-nonexec",
            providerTurnId: "turn-full",
            type: "dynamic_tool",
            toolNonExecutionKind: "ask_user",
            status: "completed",
          },
          {
            id: "item-msg-1",
            messageId: "msg-full-1",
            providerTurnId: "turn-full",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(start + 500),
            completedAt: iso(start + 10_000),
          },
        ],
      }),
    );

    const byId = new Map(store.getThreadSummary("thread-usage").turns.map((t) => [t.turnId, t]));

    const full = byId.get("turn-full")!;
    expect(full.inputTokens).toBe(2000);
    expect(full.cachedInputTokens).toBe(1500);
    expect(full.cacheCreationTokens).toBe(300);
    expect(full.cacheHitRate).toBeCloseTo(0.75, 4);
    expect(full.outputTokens).toBe(500);
    expect(full.reasoningTokens).toBe(120);
    expect(full.otherTokens).toBe(100);
    expect(full.totalTokens).toBe(2600);
    expect(full.toolUses).toBe(2);
    expect(full.hasSubagents).toBe(true);
    expect(full.models).toEqual(["claude-sonnet-4-6", "gpt-5"]);
    expect(full.isPartialUsage).toBe(false);

    const capped = byId.get("turn-capped-partial")!;
    expect(capped.inputTokens).toBe(500);
    expect(capped.cachedInputTokens).toBe(500);
    expect(capped.cacheCreationTokens).toBe(500);
    expect(capped.cacheHitRate).toBe(1);
    expect(capped.isPartialUsage).toBe(true);
    expect(capped.isEstimated).toBe(true);
    expect(capped.models).toEqual(["gpt-5"]);

    const fb = byId.get("turn-fallback")!;
    expect(fb.inputTokens).toBe(1000);
    expect(fb.cachedInputTokens).toBe(400);
    expect(fb.cacheCreationTokens).toBeNull();
    expect(fb.cacheHitRate).toBeCloseTo(0.4, 4);
    expect(fb.outputTokens).toBe(200);
    expect(fb.reasoningTokens).toBe(50);
    expect(fb.otherTokens).toBe(0);
    expect(fb.totalTokens).toBe(1200);
    expect(fb.models).toEqual([]);
    expect(fb.isPartialUsage).toBe(false);

    const unavail = byId.get("turn-unavail")!;
    expect(unavail.inputTokens).toBe(0);
    expect(unavail.cacheHitRate).toBeNull();
    expect(unavail.isPartialUsage).toBe(true);
    expect(unavail.totalTokens).toBe(0);

    // Persisted history preserves new optional fields
    const restoredStore = new TpsStore({ now: () => start + 30_000, storage });
    const restoredFull = restoredStore.history.find((h) => h.turnId === "turn-full");
    expect(restoredFull?.inputTokens).toBe(2000);
    expect(restoredFull?.cachedInputTokens).toBe(1500);
    expect(restoredFull?.cacheCreationTokens).toBe(300);
    expect(restoredFull?.reasoningTokens).toBe(120);
    expect(restoredFull?.otherTokens).toBe(100);
    expect(restoredFull?.toolUses).toBe(2);

    // Older history format without new fields remains backward-compatible
    const legacyMem = new Map<string, string>([
      [
        "t3code-tps:model-history:v2",
        JSON.stringify([
          {
            turnId: "legacy-turn",
            threadId: "legacy-thread",
            model: "openai/gpt-5",
            outputTokens: 250,
            genMs: 2500,
            decodeMs: 2000,
            wallMs: 3000,
            toolWaitMs: 500,
            ttftMs: 500,
            genTps: 100,
            decodeTps: 125,
            wallTps: 83.33,
            isEstimated: false,
            completedAtMs: start + 3000,
          },
        ]),
      ],
    ]);
    const legacyStore = new TpsStore({
      now: () => start + 10_000,
      storage: {
        getItem: (k) => legacyMem.get(k) ?? null,
        setItem: (k, v) => {
          legacyMem.set(k, v);
        },
      },
    });
    const legacyMetrics = legacyStore.getThreadSummary("legacy-thread").currentTurn!;
    expect(legacyMetrics.inputTokens).toBeNull();
    expect(legacyMetrics.cachedInputTokens).toBeNull();
    expect(legacyMetrics.cacheCreationTokens).toBeNull();
    expect(legacyMetrics.cacheHitRate).toBeNull();
    expect(legacyMetrics.reasoningTokens).toBeNull();
    expect(legacyMetrics.otherTokens).toBe(0);
    expect(legacyMetrics.totalTokens).toBe(250);
    expect(legacyMetrics.toolUses).toBe(0);
    expect(legacyMetrics.hasSubagents).toBe(false);
    expect(legacyMetrics.models).toEqual(["gpt-5"]);
    expect(legacyMetrics.isPartialUsage).toBe(false);
  });

  it("resolves turns via getTurnByMessageId across multi-message turns, snapshots, cross-thread fallbacks, live deltas, dropped turns, and missing providerTurnId", () => {
    let clock = Date.parse("2026-12-18T12:00:00.000Z");
    const store = new TpsStore({ now: () => clock });

    // Subscribe main thread and side-chat thread
    const sendMain = subscribe(store, "req-main", "thread-main");
    const sendSide = subscribe(store, "req-side", "thread-side");
    store.setActiveThreadId("thread-main");

    // Snapshot on main thread with multi-message turn and a dropped turn
    sendMain(
      snapshot({
        thread: { id: "thread-main", title: "Main" },
        providerTurns: [
          {
            id: "turn-m1",
            threadId: "thread-main",
            ordinal: 1,
            status: "completed",
            model: "openai/gpt-6.3-astra",
            startedAt: iso(clock),
            completedAt: iso(clock + 6000),
            turnTokenUsage: {
              inputTokens: 1500,
              cachedInputTokens: 1200,
              outputTokens: 300,
              usageStatus: "complete",
            },
          },
          {
            id: "turn-dropped",
            threadId: "thread-main",
            ordinal: 2,
            status: "completed",
            promptDropped: true,
            startedAt: iso(clock + 6000),
            completedAt: iso(clock + 7000),
            turnTokenUsage: { inputTokens: 100, outputTokens: 50 },
          },
        ],
        turnItems: [
          {
            id: "item-m1-a",
            messageId: "msg-m1-intermediate",
            providerTurnId: "turn-m1",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(clock + 500),
            completedAt: iso(clock + 1500),
          },
          {
            id: "item-m1-tool",
            providerTurnId: "turn-m1",
            type: "command_execution",
            status: "completed",
            startedAt: iso(clock + 1500),
            completedAt: iso(clock + 3500),
          },
          {
            id: "item-m1-b",
            messageId: "msg-m1-final",
            providerTurnId: "turn-m1",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(clock + 4000),
            completedAt: iso(clock + 6000),
          },
          {
            id: "item-dropped",
            messageId: "msg-dropped",
            providerTurnId: "turn-dropped",
            type: "assistant_message",
            status: "completed",
          },
        ],
      }),
    );

    // Snapshot on side-chat thread
    sendSide(
      snapshot({
        thread: { id: "thread-side", title: "Side Chat" },
        providerTurns: [
          {
            id: "turn-s1",
            threadId: "thread-side",
            ordinal: 1,
            status: "completed",
            model: "anthropic/claude-opus-4-6",
            startedAt: iso(clock),
            completedAt: iso(clock + 4000),
            turnTokenUsage: {
              inputTokens: 800,
              outputTokens: 200,
              usageStatus: "complete",
            },
          },
        ],
        visibleTurnItems: [
          {
            id: "item-s1",
            messageId: "msg-side-1",
            providerTurnId: "turn-s1",
            type: "assistant_message",
            status: "completed",
            startedAt: iso(clock + 500),
            completedAt: iso(clock + 4000),
          },
        ],
      }),
    );

    // Multi-message turn: both intermediate & final messageId (and item id) resolve to turn-m1
    const m1Final = store.getTurnByMessageId("msg-m1-final", "thread-main");
    const m1Inter = store.getTurnByMessageId("msg-m1-intermediate", "thread-main");
    const m1ByItemId = store.getTurnByMessageId("item-m1-b", "thread-main");
    expect(m1Final?.turnId).toBe("turn-m1");
    expect(m1Final?.toolUses).toBe(1);
    expect(m1Final?.totalTokens).toBe(1800);
    expect(m1Inter?.turnId).toBe("turn-m1");
    expect(m1ByItemId?.turnId).toBe("turn-m1");

    // Cross-thread lookups: exact threadId and fallback when activeThreadId is thread-main
    expect(store.getTurnByMessageId("msg-side-1", "thread-side")?.turnId).toBe("turn-s1");
    expect(store.getTurnByMessageId("msg-side-1")?.turnId).toBe("turn-s1");
    expect(store.getTurnByMessageId("msg-side-1", "thread-main")?.turnId).toBe("turn-s1");

    // Dropped turn, unknown id, empty id all return null
    expect(store.getTurnByMessageId("msg-dropped", "thread-main")).toBeNull();
    expect(store.getTurnByMessageId("msg-unknown", "thread-main")).toBeNull();
    expect(store.getTurnByMessageId("", "thread-main")).toBeNull();

    // Live running turn on thread-main: text-delta maps messageId & mirrorItemId immediately
    clock += 10_000;
    const liveStart = clock;
    sendMain(
      turnUpdate(10, {
        id: "turn-m2",
        threadId: "thread-main",
        ordinal: 3,
        status: "running",
        model: "openai/gpt-6.3-astra",
        startedAt: iso(liveStart),
      }),
      messageDelta(11, "msg-live-1", "a".repeat(80), iso(liveStart + 500), {
        mirrorItemId: "item-live-1",
      }),
    );

    expect(store.getTurnByMessageId("msg-live-1", "thread-main")?.turnId).toBe("turn-m2");
    expect(store.getTurnByMessageId("item-live-1", "thread-main")?.turnId).toBe("turn-m2");

    // Live turn-item.updated without providerTurnId:
    // - live item (>= turn start) attaches to running turn
    // - historical item (< turn start) is NOT misattributed to running turn
    sendMain(
      itemUpdate(12, {
        id: "item-live-no-tid",
        messageId: "msg-live-no-tid",
        type: "assistant_message",
        status: "running",
        startedAt: iso(liveStart + 800),
        text: "hello world",
      }),
      itemUpdate(13, {
        id: "item-old-no-tid",
        messageId: "msg-old-no-tid",
        type: "assistant_message",
        status: "completed",
        startedAt: iso(liveStart - 5000),
        completedAt: iso(liveStart - 4000),
        text: "old message",
      }),
    );

    expect(store.getTurnByMessageId("msg-live-no-tid", "thread-main")?.turnId).toBe("turn-m2");
    expect(store.getTurnByMessageId("item-live-no-tid", "thread-main")?.turnId).toBe("turn-m2");
    expect(store.getTurnByMessageId("msg-old-no-tid", "thread-main")).toBeNull();
    expect(store.getTurnByMessageId("item-old-no-tid", "thread-main")).toBeNull();
  });

  it("extracts, switches, and persists provider Session IDs across reloads", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => void map.set(k, String(v)),
    };
    const t0 = Date.parse("2026-12-23T01:00:00.000Z");
    const store = new TpsStore({ now: () => t0, storage });

    const sendFirst = subscribe(store, "req-sid-1", "11111111-1111-4111-8111-111111111111");

    sendFirst(
      snapshot(
        {
          thread: {
            id: "11111111-1111-4111-8111-111111111111",
            activeProviderThreadId: 1,
          },
          providerThreads: [
            {
              id: 0,
              driver: "claude",
              lastRunOrdinal: 1,
              updatedAt: iso(t0 - 10_000),
              nativeThreadRef: { driver: "claude", nativeId: 2, strength: "strong" },
            },
            {
              id: 1,
              driver: "codex",
              lastRunOrdinal: 2,
              updatedAt: iso(t0),
              nativeThreadRef: { driver: "codex", nativeId: 3, strength: "strong" },
            },
          ],
        },
        { ids: ["pt-old", "pt-active", "sess-claude-old", "sess-codex-active"] },
      ),
    );

    const id1 = store.getSessionIdentity("11111111-1111-4111-8111-111111111111");
    expect(id1?.sessionId).toBe("sess-codex-active");
    expect(id1?.driver).toBe("codex");
    expect(store.getThreadSummary("11111111-1111-4111-8111-111111111111").sessionId).toBe(
      "sess-codex-active",
    );

    // Switching activeProviderThreadId updates resolved Session ID
    sendFirst(
      threadUpdate(2, {
        id: "11111111-1111-4111-8111-111111111111",
        activeProviderThreadId: "pt-old",
      }),
    );
    expect(store.getSessionIdentity("11111111-1111-4111-8111-111111111111")?.sessionId).toBe(
      "sess-claude-old",
    );

    // Turn-level nativeThreadRef fills in sessionId when providerThread snapshot hasn't arrived yet
    const sendSecond = subscribe(store, "req-sid-2", "22222222-2222-4222-8222-222222222222");
    sendSecond(
      turnUpdate(1, {
        id: "turn-ref-1",
        threadId: "22222222-2222-4222-8222-222222222222",
        providerThreadId: "pt-2",
        ordinal: 1,
        status: "running",
        nativeThreadRef: { driver: "antigravity", nativeId: "conv-agy-999" },
      }),
    );
    expect(store.getSessionIdentity("22222222-2222-4222-8222-222222222222")?.sessionId).toBe(
      "conv-agy-999",
    );

    // Cold reload restores persisted Session IDs for unopened sidebar threads
    const reloaded = new TpsStore({ now: () => t0 + 60_000, storage });
    expect(reloaded.getSessionIdentity("11111111-1111-4111-8111-111111111111")?.sessionId).toBe(
      "sess-claude-old",
    );
    expect(reloaded.getSessionIdentity("22222222-2222-4222-8222-222222222222")?.sessionId).toBe(
      "conv-agy-999",
    );
    expect(reloaded.getSessionIdentity("33333333-3333-4333-8333-333333333333")).toBeNull();
  });
});

describe("formatCacheRate", () => {
  it("formats cache hit rate with one decimal place and never rounds sub-100% rates up to 100.0%", () => {
    expect(formatCacheRate(0)).toBe("0.0");
    expect(formatCacheRate(0.8234)).toBe("82.3");
    expect(formatCacheRate(0.995)).toBe("99.5");
    expect(formatCacheRate(0.996)).toBe("99.6");
    expect(formatCacheRate(0.9997)).toBe("99.9");
    expect(formatCacheRate(1)).toBe("100.0");
  });
});

describe("parseCompactNumber", () => {
  it("parses formatted tokens, percentages, and currency for rolling direction", () => {
    expect(parseCompactNumber("1,240")).toBe(1240);
    expect(parseCompactNumber("12.4k")).toBe(12400);
    expect(parseCompactNumber("1.5m")).toBe(1500000);
    expect(parseCompactNumber("$0.14")).toBe(0.14);
    expect(parseCompactNumber("94.2%")).toBe(94.2);
    expect(parseCompactNumber("—")).toBeNull();
  });
});
