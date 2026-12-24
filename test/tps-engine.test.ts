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

describe("TpsStore end-to-end RPC flow", () => {
  it("computes live estimated TPS during streaming and exact tool-excluded TPS on completion", () => {
    let clock = Date.parse("2026-12-16T10:00:00.000Z");
    const store = new TpsStore({ now: () => clock });

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-1",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-abc" },
      }),
    );

    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-1",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-1",
                threadId: "thread-abc",
                ordinal: 1,
                status: "running",
                model: "openai/gpt-6.3-astra",
                startedAt: "2026-12-16T10:00:00.000Z",
                completedAt: null,
              },
            },
          },
        ],
      }),
    );

    clock += 1000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-1",
        values: [
          {
            kind: "text-delta",
            sequence: 2,
            target: "message",
            id: "msg-1",
            chunk: "a".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );
    clock += 1000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-1",
        values: [
          {
            kind: "text-delta",
            sequence: 3,
            target: "message",
            id: "msg-1",
            chunk: "b".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );

    const liveTurn = store.getThreadSummary().currentTurn!;
    expect(liveTurn.isRunning).toBe(true);
    expect(liveTurn.isEstimated).toBe(true);
    expect(liveTurn.model).toBe("gpt-6.3-astra");
    expect(liveTurn.outputTokens).toBe(100);
    expect(liveTurn.ttftMs).toBe(1000);
    expect(liveTurn.ttftPending).toBe(false);
    expect(liveTurn.displayTps).toBeGreaterThan(40);

    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-1",
        values: [
          {
            kind: "event",
            sequence: 4,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "cmd-1",
                threadId: "thread-abc",
                providerTurnId: "turn-1",
                type: "command_execution",
                status: "completed",
                startedAt: "2026-12-16T10:00:02.000Z",
                completedAt: "2026-12-16T10:00:08.000Z",
              },
            },
          },
        ],
      }),
    );

    clock = Date.parse("2026-12-16T10:00:10.000Z");
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-1",
        values: [
          {
            kind: "event",
            sequence: 5,
            event: {
              type: "provider-turn.updated",
              payload: {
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
              },
            },
          },
        ],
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-2",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-ttft" },
      }),
    );

    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-2",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-pending",
                threadId: "thread-ttft",
                ordinal: 1,
                status: "running",
                model: "claude-opus-4-6",
                startedAt: "2026-12-16T11:00:00.000Z",
                completedAt: null,
              },
            },
          },
        ],
      }),
    );

    clock += 850;
    const waiting = store.getThreadSummary().currentTurn!;
    expect(waiting.ttftPending).toBe(true);
    expect(waiting.ttftMs).toBeNull();
    expect(waiting.liveTtftMs).toBe(850);
    expect(formatTtft(850)).toBe("850ms");
    expect(formatTtft(1460)).toBe("1.5s");

    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-2",
        values: [
          {
            kind: "snapshot",
            snapshotSequence: 10,
            projection: {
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
          },
        ],
      }),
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-main",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-main" },
      }),
    );
    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-side",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-side" },
      }),
    );
    expect(store.activeThreadId).toBe("thread-main");

    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-main",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-main-1",
                threadId: "thread-main",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-side",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-side-1",
                threadId: "thread-side",
                ordinal: 1,
                status: "running",
                model: "anthropic/claude-sonnet-4-6",
                startedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
      }),
    );

    for (let i = 1; i <= 125; i++) {
      clock += 1000;
      store.handleInboundMessage(
        JSON.stringify({
          _tag: "Chunk",
          requestId: "req-main",
          values: [
            {
              kind: "text-delta",
              sequence: i + 1,
              target: "message",
              id: "msg-main",
              chunk: "a".repeat(80),
              occurredAt: new Date(clock).toISOString(),
            },
          ],
        }),
      );
      if (i <= 3) {
        store.handleInboundMessage(
          JSON.stringify({
            _tag: "Chunk",
            requestId: "req-side",
            values: [
              {
                kind: "text-delta",
                sequence: i + 1,
                target: "message",
                id: "msg-side",
                chunk: "b".repeat(200),
                occurredAt: new Date(clock).toISOString(),
              },
            ],
          }),
        );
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-mid",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-mid" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-mid",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-mid",
                threadId: "thread-mid",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(turnStart).toISOString(),
              },
            },
          },
        ],
      }),
    );

    const offsets = [115000, 116000, 114000, 117000, 118000];
    offsets.forEach((off, idx) => {
      clock = Math.max(clock, turnStart + off);
      store.handleInboundMessage(
        JSON.stringify({
          _tag: "Chunk",
          requestId: "req-mid",
          values: [
            {
              kind: "text-delta",
              sequence: idx + 2,
              target: "message",
              id: "m-mid",
              chunk: "x".repeat(200),
              occurredAt: new Date(turnStart + off).toISOString(),
            },
          ],
        }),
      );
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-reas",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-reas" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-reas",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-reas",
                threadId: "thread-reas",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
              },
            },
          },
        ],
      }),
    );

    clock = start + 2000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-reas",
        values: [
          {
            kind: "event",
            sequence: 2,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "reas-1",
                threadId: "thread-reas",
                providerTurnId: "turn-reas",
                type: "reasoning",
                status: "running",
                text: "a".repeat(400),
                startedAt: new Date(start + 1000).toISOString(),
                updatedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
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
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-reas",
        values: [
          {
            kind: "event",
            sequence: 3,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "cmd-1",
                threadId: "thread-reas",
                providerTurnId: "turn-reas",
                type: "command_execution",
                status: "completed",
                input: "b".repeat(400),
                output: "c".repeat(4000),
                startedAt: new Date(start + 2500).toISOString(),
                completedAt: new Date(clock).toISOString(),
                updatedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
      }),
    );

    expect(store.getThreadSummary("thread-reas").currentTurn!.outputTokens).toBe(200);

    clock = start + 4000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-reas",
        values: [
          {
            kind: "event",
            sequence: 4,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "msg-item-1",
                threadId: "thread-reas",
                providerTurnId: "turn-reas",
                type: "assistant_message",
                status: "running",
                text: "",
                startedAt: new Date(clock).toISOString(),
                updatedAt: new Date(clock).toISOString(),
              },
            },
          },
          {
            kind: "text-delta",
            sequence: 5,
            target: "message",
            id: "m1",
            mirrorItemId: "msg-item-1",
            offset: 0,
            chunk: "d".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
          {
            kind: "event",
            sequence: 6,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "msg-item-1",
                threadId: "thread-reas",
                providerTurnId: "turn-reas",
                type: "assistant_message",
                status: "completed",
                text: "d".repeat(200),
                startedAt: new Date(clock).toISOString(),
                completedAt: new Date(clock).toISOString(),
                updatedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
      }),
    );

    expect(store.getThreadSummary("thread-reas").currentTurn!.outputTokens).toBe(250);
  });

  it("handles partial snapshots on long turns without bogus 9m TTFT or backwards curve loops", () => {
    const start = Date.parse("2026-12-16T16:00:00.000Z");
    const end = start + 546000; // 9m 6s
    const store = new TpsStore({ now: () => end });

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-partial",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-partial" },
      }),
    );

    // Partial snapshot only includes items near the end (tool at 8m55s, final message at 9m00s)
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-partial",
        values: [
          {
            kind: "snapshot",
            snapshotSequence: 99,
            projection: {
              thread: { id: "thread-partial", title: "Long Turn" },
              visibleTurnItems: [
                {
                  id: "tool-tail",
                  threadId: "thread-partial",
                  providerTurnId: "turn-long",
                  type: "command_execution",
                  status: "completed",
                  startedAt: new Date(start + 535000).toISOString(),
                  completedAt: new Date(start + 538000).toISOString(),
                },
                {
                  id: "msg-tail",
                  threadId: "thread-partial",
                  providerTurnId: "turn-long",
                  type: "assistant_message",
                  status: "completed",
                  startedAt: new Date(start + 540000).toISOString(),
                  completedAt: new Date(end).toISOString(),
                },
              ],
              providerTurns: [
                {
                  id: "turn-long",
                  threadId: "thread-partial",
                  ordinal: 1,
                  status: "completed",
                  model: "google/gemini-4-neon",
                  startedAt: new Date(start).toISOString(),
                  completedAt: new Date(end).toISOString(),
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
          },
        ],
      }),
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-tick",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-tick" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-tick",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-tick",
                threadId: "thread-tick",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
              },
            },
          },
          {
            kind: "text-delta",
            sequence: 2,
            target: "message",
            id: "m-tick",
            chunk: "a".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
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
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-tick",
        values: [
          {
            kind: "text-delta",
            sequence: 3,
            target: "message",
            id: "m-tick",
            chunk: "a".repeat(400),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-empty-item",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-empty-item" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-empty-item",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-empty-item",
                threadId: "thread-empty-item",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
              },
            },
          },
          {
            kind: "event",
            sequence: 2,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "item-compaction",
                threadId: "thread-empty-item",
                providerTurnId: "turn-empty-item",
                type: "compaction",
                status: "running",
                startedAt: new Date(start + 200).toISOString(),
                updatedAt: new Date(start + 1000).toISOString(),
              },
            },
          },
          {
            kind: "event",
            sequence: 3,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "item-reas-placeholder",
                threadId: "thread-empty-item",
                providerTurnId: "turn-empty-item",
                type: "reasoning",
                status: "running",
                text: "",
                startedAt: new Date(start + 500).toISOString(),
                updatedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-mid-snap",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-mid-snap" },
      }),
    );

    const snapshotPayload = JSON.stringify({
      _tag: "Chunk",
      requestId: "req-mid-snap",
      values: [
        {
          kind: "snapshot",
          projection: {
            thread: { id: "thread-mid-snap", title: "Reloaded mid-turn" },
            providerTurns: [
              {
                id: "turn-mid-snap",
                ordinal: 2,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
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
                  startedAt: new Date(start + 2000).toISOString(),
                  updatedAt: new Date(start + 6000).toISOString(),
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
                  startedAt: new Date(start + 8000).toISOString(),
                  completedAt: new Date(start + 9000).toISOString(),
                  updatedAt: new Date(start + 9000).toISOString(),
                },
              },
            ],
          },
        },
      ],
    });

    store.handleInboundMessage(snapshotPayload);
    const first = store.getThreadSummary("thread-mid-snap").currentTurn!;
    expect(first.isRunning).toBe(true);
    expect(first.outputTokens).toBeGreaterThan(20);
    expect(first.displayTps).toBeGreaterThan(0);
    // A running snapshot has no trustworthy per-second history; never synthesize one.
    expect(first.tpsSeries).toHaveLength(0);

    // Re-receiving the exact same snapshot must be idempotent
    store.handleInboundMessage(snapshotPayload);
    const second = store.getThreadSummary("thread-mid-snap").currentTurn!;
    expect(second.outputTokens).toBe(first.outputTokens);
    expect(second.tpsSeries).toHaveLength(0);
  });

  it("excludes post-tool TTFT when computing final Decode TPS", () => {
    const start = Date.parse("2026-12-16T19:00:00.000Z");
    let clock = start + 1000;
    const store = new TpsStore({ now: () => clock });

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-post-tool-ttft",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-post-tool-ttft" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-post-tool-ttft",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-post-tool-ttft",
                threadId: "thread-post-tool-ttft",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
              },
            },
          },
          {
            kind: "text-delta",
            sequence: 2,
            target: "message",
            id: "m-post-tool-ttft",
            chunk: "a".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );

    clock = start + 8000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-post-tool-ttft",
        values: [
          {
            kind: "event",
            sequence: 3,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "tool-post-ttft",
                threadId: "thread-post-tool-ttft",
                providerTurnId: "turn-post-tool-ttft",
                type: "command_execution",
                status: "completed",
                startedAt: new Date(start + 2000).toISOString(),
                completedAt: new Date(start + 8000).toISOString(),
              },
            },
          },
        ],
      }),
    );

    clock = start + 9000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-post-tool-ttft",
        values: [
          {
            kind: "text-delta",
            sequence: 4,
            target: "message",
            id: "m-post-tool-ttft-2",
            chunk: "b".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );

    clock = start + 10000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-post-tool-ttft",
        values: [
          {
            kind: "event",
            sequence: 5,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-post-tool-ttft",
                threadId: "thread-post-tool-ttft",
                ordinal: 1,
                status: "completed",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
                completedAt: new Date(clock).toISOString(),
                turnTokenUsage: {
                  usageScope: "main_agent",
                  usageStatus: "complete",
                  inputTokens: 1000,
                  outputTokens: 400,
                  hasSubagents: false,
                },
              },
            },
          },
        ],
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-duplicate-delta",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-duplicate-delta" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-duplicate-delta",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-duplicate-delta",
                threadId: "thread-duplicate-delta",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
              },
            },
          },
        ],
      }),
    );

    const delta = {
      kind: "text-delta",
      target: "message",
      id: "m-duplicate-delta",
      offset: 0,
      chunk: "a".repeat(200),
    };
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-duplicate-delta",
        values: [{ ...delta, sequence: 2, occurredAt: new Date(clock).toISOString() }],
      }),
    );
    clock = start + 2000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-duplicate-delta",
        values: [{ ...delta, sequence: 3, occurredAt: new Date(clock).toISOString() }],
      }),
    );

    expect(store.getThreadSummary("thread-duplicate-delta").currentTurn!.outputTokens).toBe(50);
  });

  it("aggregates whole-session tokens, cache, reasoning, tools, cost, and context usage", () => {
    const start = Date.parse("2026-12-16T21:00:00.000Z");
    const clock = start + 100000;
    const store = new TpsStore({ now: () => clock });

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-session",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-session" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-session",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "thread-session", title: "Session" },
              providerThreads: [
                {
                  id: "provider-thread-1",
                  lastRunOrdinal: 2,
                  updatedAt: new Date(start + 99000).toISOString(),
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
                  startedAt: new Date(start).toISOString(),
                  completedAt: new Date(start + 40000).toISOString(),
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
                  startedAt: new Date(start + 45000).toISOString(),
                  completedAt: new Date(start + 90000).toISOString(),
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-compaction-session",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-compaction-session" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-compaction-session",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "thread-compaction-session", title: "Compacted" },
              providerThreads: [
                {
                  id: "provider-thread-compact",
                  updatedAt: new Date(start + 10000).toISOString(),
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
                  startedAt: new Date(start).toISOString(),
                  completedAt: new Date(start + 9000).toISOString(),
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
                    startedAt: new Date(start + 11000).toISOString(),
                    completedAt: new Date(start + 12000).toISOString(),
                    updatedAt: new Date(start + 12000).toISOString(),
                  },
                },
              ],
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
  });

  it("updates live session context usage from provider-thread.updated events", () => {
    const start = Date.parse("2026-12-16T23:00:00.000Z");
    let clock = start + 5000;
    const store = new TpsStore({ now: () => clock });

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-provider-thread",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-provider-thread" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-provider-thread",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-provider-thread",
                threadId: "thread-provider-thread",
                providerThreadId: "provider-thread-live",
                ordinal: 1,
                status: "running",
                model: "openai/gpt-6.3-astra",
                startedAt: new Date(start).toISOString(),
              },
            },
          },
          {
            kind: "event",
            sequence: 2,
            event: {
              type: "provider-thread.updated",
              payload: {
                id: "provider-thread-live",
                lastRunOrdinal: 1,
                updatedAt: new Date(clock).toISOString(),
                contextUsage: { usedTokens: 5000, maxTokens: 100000 },
              },
            },
          },
        ],
      }),
    );

    expect(store.getThreadSummary("thread-provider-thread").session.contextUsedTokens).toBe(5000);

    clock = start + 7000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-provider-thread",
        values: [
          {
            kind: "event",
            sequence: 3,
            event: {
              type: "provider-thread.updated",
              payload: {
                id: "provider-thread-live",
                lastRunOrdinal: 1,
                updatedAt: new Date(clock).toISOString(),
                contextUsage: { usedTokens: 6500, maxTokens: 100000 },
              },
            },
          },
        ],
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-multi-tool-snap",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-multi-tool-snap" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-multi-tool-snap",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "thread-multi-tool-snap", title: "Multi-tool snapshot" },
              providerTurns: [
                {
                  id: "turn-multi-tool",
                  threadId: "thread-multi-tool-snap",
                  ordinal: 1,
                  status: "completed",
                  model: "openai/gpt-6.3-astra",
                  startedAt: new Date(start).toISOString(),
                  completedAt: new Date(start + 10000).toISOString(),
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
                  startedAt: new Date(start + 1000).toISOString(),
                  completedAt: new Date(start + 2000).toISOString(),
                },
                {
                  id: "tool-1",
                  providerTurnId: "turn-multi-tool",
                  type: "command_execution",
                  status: "completed",
                  startedAt: new Date(start + 2000).toISOString(),
                  completedAt: new Date(start + 4000).toISOString(),
                },
                {
                  id: "msg-2",
                  providerTurnId: "turn-multi-tool",
                  type: "assistant_message",
                  status: "completed",
                  startedAt: new Date(start + 5000).toISOString(),
                  completedAt: new Date(start + 6000).toISOString(),
                },
                {
                  id: "tool-2",
                  providerTurnId: "turn-multi-tool",
                  type: "command_execution",
                  status: "completed",
                  startedAt: new Date(start + 6000).toISOString(),
                  completedAt: new Date(start + 8000).toISOString(),
                },
                {
                  id: "msg-3",
                  providerTurnId: "turn-multi-tool",
                  type: "assistant_message",
                  status: "completed",
                  startedAt: new Date(start + 9000).toISOString(),
                  completedAt: new Date(start + 10000).toISOString(),
                },
              ],
            },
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-gap",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-gap" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-gap",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-gap",
                threadId: "thread-gap",
                ordinal: 1,
                status: "running",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
              },
            },
          },
          {
            kind: "event",
            sequence: 2,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "item-gap-1",
                providerTurnId: "turn-gap",
                messageId: "msg-gap-1",
                type: "assistant_message",
                status: "running",
                text: "a".repeat(200),
                startedAt: new Date(clock).toISOString(),
                updatedAt: new Date(clock).toISOString(),
              },
            },
          },
          // Replayed text-delta without mirrorItemId after turn-item.updated must not double-count
          {
            kind: "text-delta",
            sequence: 3,
            target: "message",
            id: "msg-gap-1",
            offset: 0,
            chunk: "a".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );

    expect(store.getThreadSummary("thread-gap").currentTurn!.outputTokens).toBe(50);

    // Jump 6 seconds forward (e.g. backgrounded tab / tool wait) and emit another burst
    clock = start + 7000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-gap",
        values: [
          {
            kind: "text-delta",
            sequence: 4,
            target: "message",
            id: "msg-gap-2",
            offset: 0,
            chunk: "b".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );

    const series = store.getThreadSummary("thread-gap").currentTurn!.tpsSeries;
    // Must contain a zero-rate point during the 6-second silence rather than bridging 50 tok/s
    expect(series.some((pt) => pt.elapsedSec > 1.5 && pt.elapsedSec < 6.9 && pt.tps === 0)).toBe(
      true,
    );
    expect(series[series.length - 1].tps).toBeCloseTo(50, 1);

    // Complete turn; late text-delta arriving afterward must be ignored
    clock = start + 8000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-gap",
        values: [
          {
            kind: "event",
            sequence: 5,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-gap",
                threadId: "thread-gap",
                ordinal: 1,
                status: "completed",
                model: "google/gemini-4-neon",
                startedAt: new Date(start).toISOString(),
                completedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
      }),
    );
    const doneBeforeLate = store.getThreadSummary("thread-gap").currentTurn!;
    clock = start + 9000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-gap",
        values: [
          {
            kind: "text-delta",
            sequence: 6,
            target: "message",
            id: "msg-gap-2",
            offset: 200,
            chunk: "c".repeat(400),
            occurredAt: new Date(clock).toISOString(),
          },
        ],
      }),
    );
    const doneAfterLate = store.getThreadSummary("thread-gap").currentTurn!;
    expect(doneAfterLate.outputTokens).toBe(doneBeforeLate.outputTokens);
    expect(doneAfterLate.tpsSeries).toEqual(doneBeforeLate.tpsSeries);
  });

  it("scopes compaction by providerThreadId, prefers fresher turn tokenUsage, and filters promptDropped turns", () => {
    const start = Date.parse("2026-12-17T02:00:00.000Z");
    const clock = start + 30000;
    const store = new TpsStore({ now: () => clock });

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-session-edge",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-session-edge" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-session-edge",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: {
                id: "thread-session-edge",
                title: "Edge Session",
                activeProviderThreadId: "pt-new",
              },
              providerThreads: [
                {
                  id: "pt-old",
                  updatedAt: new Date(start + 5000).toISOString(),
                  contextUsage: { usedTokens: 90000, maxTokens: 200000 },
                },
                {
                  id: "pt-new",
                  updatedAt: new Date(start + 10000).toISOString(),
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
                  startedAt: new Date(start).toISOString(),
                  completedAt: new Date(start + 9000).toISOString(),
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
                  startedAt: new Date(start + 12000).toISOString(),
                  completedAt: new Date(start + 20000).toISOString(),
                  tokenUsage: {
                    usedTokens: 26000,
                    autoCompactThreshold: 170000,
                    updatedAt: new Date(start + 20000).toISOString(),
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
                  startedAt: new Date(start + 21000).toISOString(),
                  completedAt: new Date(start + 21500).toISOString(),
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
                    completedAt: new Date(start + 25000).toISOString(),
                  },
                },
              ],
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-hidden-think",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-hidden-think" },
      }),
    );

    // Running turn starts with hidden reasoning: no text-delta, only live tokenUsage.outputTokens
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-hidden-think",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-hidden-think",
                threadId: "thread-hidden-think",
                ordinal: 1,
                status: "running",
                model: "openai/gpt-6.3-astra",
                startedAt: new Date(start).toISOString(),
                tokenUsage: {
                  usedTokens: 5000,
                  outputTokens: 80,
                  reasoningOutputTokens: 80,
                  updatedAt: new Date(clock).toISOString(),
                },
              },
            },
          },
        ],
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
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-hidden-think",
        values: [
          {
            kind: "text-delta",
            sequence: 2,
            target: "message",
            id: "msg-hidden-1",
            offset: 0,
            chunk: "a".repeat(200),
            occurredAt: new Date(clock).toISOString(),
          },
          {
            kind: "event",
            sequence: 3,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-hidden-think",
                threadId: "thread-hidden-think",
                ordinal: 1,
                status: "running",
                model: "openai/gpt-6.3-astra",
                startedAt: new Date(start).toISOString(),
                tokenUsage: {
                  usedTokens: 5130,
                  outputTokens: 130,
                  reasoningOutputTokens: 80,
                  updatedAt: new Date(clock).toISOString(),
                },
              },
            },
          },
        ],
      }),
    );

    const t2 = store.getThreadSummary("thread-hidden-think").currentTurn!;
    expect(t2.outputTokens).toBe(130);
    // Trailing 1s window at +2s only contains the 50 new tokens (no double counting from 80->130)
    expect(t2.tpsSeries[t2.tpsSeries.length - 1].tps).toBeCloseTo(50, 1);

    // Active tool call produces an explicit toolSpan on TurnMetrics
    clock = start + 5000;
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-hidden-think",
        values: [
          {
            kind: "event",
            sequence: 4,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "tool-active",
                providerTurnId: "turn-hidden-think",
                type: "command_execution",
                status: "running",
                startedAt: new Date(start + 2500).toISOString(),
                updatedAt: new Date(clock).toISOString(),
              },
            },
          },
        ],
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
    store1.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-hist",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-hist-1" },
      }),
    );
    store1.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-hist",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "thread-hist-1", title: "History Thread" },
              providerTurns: [
                {
                  id: "turn-hist-1",
                  threadId: "thread-hist-1",
                  ordinal: 1,
                  status: "completed",
                  model: "google/gemini-4-neon",
                  startedAt: new Date(start).toISOString(),
                  completedAt: new Date(start + 5000).toISOString(),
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
                  startedAt: new Date(start + 1000).toISOString(),
                  completedAt: new Date(start + 5000).toISOString(),
                },
              ],
            },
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-usage",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-usage" },
      }),
    );

    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-usage",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "thread-usage", title: "Usage Breakdown" },
              providerTurns: [
                {
                  id: "turn-full",
                  threadId: "thread-usage",
                  ordinal: 1,
                  status: "completed",
                  model: "anthropic/claude-sonnet-4-6",
                  startedAt: new Date(start).toISOString(),
                  completedAt: new Date(start + 10_000).toISOString(),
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
                    models: [
                      "anthropic/claude-sonnet-4-6",
                      "openai/gpt-5",
                      "claude-sonnet-4-6",
                      "",
                    ],
                  },
                },
                {
                  id: "turn-capped-partial",
                  threadId: "thread-usage",
                  ordinal: 2,
                  status: "completed",
                  model: "openai/gpt-5",
                  startedAt: new Date(start + 10_000).toISOString(),
                  completedAt: new Date(start + 15_000).toISOString(),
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
                  startedAt: new Date(start + 15_000).toISOString(),
                  completedAt: new Date(start + 18_000).toISOString(),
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
                  startedAt: new Date(start + 18_000).toISOString(),
                  completedAt: new Date(start + 19_000).toISOString(),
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
                  startedAt: new Date(start + 1000).toISOString(),
                  completedAt: new Date(start + 2000).toISOString(),
                },
                {
                  id: "item-tool-2",
                  providerTurnId: "turn-full",
                  type: "file_change",
                  status: "completed",
                  startedAt: new Date(start + 2500).toISOString(),
                  completedAt: new Date(start + 3000).toISOString(),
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
                  startedAt: new Date(start + 500).toISOString(),
                  completedAt: new Date(start + 10_000).toISOString(),
                },
              ],
            },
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
    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-main",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-main" },
      }),
    );
    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-side",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-side" },
      }),
    );
    store.setActiveThreadId("thread-main");

    // Snapshot on main thread with multi-message turn and a dropped turn
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-main",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "thread-main", title: "Main" },
              providerTurns: [
                {
                  id: "turn-m1",
                  threadId: "thread-main",
                  ordinal: 1,
                  status: "completed",
                  model: "openai/gpt-6.3-astra",
                  startedAt: new Date(clock).toISOString(),
                  completedAt: new Date(clock + 6000).toISOString(),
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
                  startedAt: new Date(clock + 6000).toISOString(),
                  completedAt: new Date(clock + 7000).toISOString(),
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
                  startedAt: new Date(clock + 500).toISOString(),
                  completedAt: new Date(clock + 1500).toISOString(),
                },
                {
                  id: "item-m1-tool",
                  providerTurnId: "turn-m1",
                  type: "command_execution",
                  status: "completed",
                  startedAt: new Date(clock + 1500).toISOString(),
                  completedAt: new Date(clock + 3500).toISOString(),
                },
                {
                  id: "item-m1-b",
                  messageId: "msg-m1-final",
                  providerTurnId: "turn-m1",
                  type: "assistant_message",
                  status: "completed",
                  startedAt: new Date(clock + 4000).toISOString(),
                  completedAt: new Date(clock + 6000).toISOString(),
                },
                {
                  id: "item-dropped",
                  messageId: "msg-dropped",
                  providerTurnId: "turn-dropped",
                  type: "assistant_message",
                  status: "completed",
                },
              ],
            },
          },
        ],
      }),
    );

    // Snapshot on side-chat thread
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-side",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "thread-side", title: "Side Chat" },
              providerTurns: [
                {
                  id: "turn-s1",
                  threadId: "thread-side",
                  ordinal: 1,
                  status: "completed",
                  model: "anthropic/claude-opus-4-6",
                  startedAt: new Date(clock).toISOString(),
                  completedAt: new Date(clock + 4000).toISOString(),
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
                  startedAt: new Date(clock + 500).toISOString(),
                  completedAt: new Date(clock + 4000).toISOString(),
                },
              ],
            },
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
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-main",
        values: [
          {
            kind: "event",
            sequence: 10,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-m2",
                threadId: "thread-main",
                ordinal: 3,
                status: "running",
                model: "openai/gpt-6.3-astra",
                startedAt: new Date(liveStart).toISOString(),
              },
            },
          },
          {
            kind: "text-delta",
            sequence: 11,
            target: "message",
            id: "msg-live-1",
            mirrorItemId: "item-live-1",
            chunk: "a".repeat(80),
            occurredAt: new Date(liveStart + 500).toISOString(),
          },
        ],
      }),
    );

    expect(store.getTurnByMessageId("msg-live-1", "thread-main")?.turnId).toBe("turn-m2");
    expect(store.getTurnByMessageId("item-live-1", "thread-main")?.turnId).toBe("turn-m2");

    // Live turn-item.updated without providerTurnId:
    // - live item (>= turn start) attaches to running turn
    // - historical item (< turn start) is NOT misattributed to running turn
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-main",
        values: [
          {
            kind: "event",
            sequence: 12,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "item-live-no-tid",
                messageId: "msg-live-no-tid",
                type: "assistant_message",
                status: "running",
                startedAt: new Date(liveStart + 800).toISOString(),
                text: "hello world",
              },
            },
          },
          {
            kind: "event",
            sequence: 13,
            event: {
              type: "turn-item.updated",
              payload: {
                id: "item-old-no-tid",
                messageId: "msg-old-no-tid",
                type: "assistant_message",
                status: "completed",
                startedAt: new Date(liveStart - 5000).toISOString(),
                completedAt: new Date(liveStart - 4000).toISOString(),
                text: "old message",
              },
            },
          },
        ],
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

    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-sid-1",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "11111111-1111-4111-8111-111111111111" },
      }),
    );

    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-sid-1",
        values: [
          {
            kind: "snapshot",
            ids: ["pt-old", "pt-active", "sess-claude-old", "sess-codex-active"],
            projection: {
              thread: {
                id: "11111111-1111-4111-8111-111111111111",
                activeProviderThreadId: 1,
              },
              providerThreads: [
                {
                  id: 0,
                  driver: "claude",
                  lastRunOrdinal: 1,
                  updatedAt: new Date(t0 - 10_000).toISOString(),
                  nativeThreadRef: { driver: "claude", nativeId: 2, strength: "strong" },
                },
                {
                  id: 1,
                  driver: "codex",
                  lastRunOrdinal: 2,
                  updatedAt: new Date(t0).toISOString(),
                  nativeThreadRef: { driver: "codex", nativeId: 3, strength: "strong" },
                },
              ],
            },
          },
        ],
      }),
    );

    const id1 = store.getSessionIdentity("11111111-1111-4111-8111-111111111111");
    expect(id1?.sessionId).toBe("sess-codex-active");
    expect(id1?.driver).toBe("codex");
    expect(store.getThreadSummary("11111111-1111-4111-8111-111111111111").sessionId).toBe(
      "sess-codex-active",
    );

    // Switching activeProviderThreadId updates resolved Session ID
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-sid-1",
        values: [
          {
            kind: "event",
            sequence: 2,
            event: {
              type: "thread.updated",
              payload: {
                id: "11111111-1111-4111-8111-111111111111",
                activeProviderThreadId: "pt-old",
              },
            },
          },
        ],
      }),
    );
    expect(store.getSessionIdentity("11111111-1111-4111-8111-111111111111")?.sessionId).toBe(
      "sess-claude-old",
    );

    // Turn-level nativeThreadRef fills in sessionId when providerThread snapshot hasn't arrived yet
    store.handleOutboundMessage(
      JSON.stringify({
        _tag: "Request",
        id: "req-sid-2",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "22222222-2222-4222-8222-222222222222" },
      }),
    );
    store.handleInboundMessage(
      JSON.stringify({
        _tag: "Chunk",
        requestId: "req-sid-2",
        values: [
          {
            kind: "event",
            sequence: 1,
            event: {
              type: "provider-turn.updated",
              payload: {
                id: "turn-ref-1",
                threadId: "22222222-2222-4222-8222-222222222222",
                providerThreadId: "pt-2",
                ordinal: 1,
                status: "running",
                nativeThreadRef: { driver: "antigravity", nativeId: "conv-agy-999" },
              },
            },
          },
        ],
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
