import { createPluginHost } from "../src/core/plugin-host.ts";
import { TpsStore } from "../src/core/tps-engine.ts";
import type { StorageLike } from "../src/core/types.ts";
import assert from "node:assert/strict";

const baseMs = Date.parse("2026-12-16T10:00:00.000Z");
const threadId = "thread-bench";
const iso = (ms: number) => new Date(ms).toISOString();
const chunk = (requestId: string, values: unknown[]) =>
  JSON.stringify({ _tag: "Chunk", requestId, values });
const types = ["command_execution", "file_change", "dynamic_tool"] as const;
const u = { outputTokens: 800, inputTokens: 2000, usageStatus: "complete", hasSubagents: false };
const rec = (id: string, ordinal: number, s: number, dur: number | null) => {
  const startedAt = iso(s);
  const completedAt = dur === null ? null : iso(s + dur);
  return { id, threadId, ordinal, status: "completed", startedAt, completedAt };
};
const turns = Array.from({ length: 40 }, (_, t) => ({
  ...rec(`turn-${t}`, t + 1, baseMs + t * 20000, t === 39 ? null : 15000),
  ...(t === 39 ? { status: "running" } : { turnTokenUsage: u }),
  model: "anthropic/claude-opus-4-6",
}));
const items = turns.flatMap((_, t) =>
  Array.from({ length: 15 }, (_, i) => ({
    ...rec(`item-${t}-${i}`, i + 1, baseMs + t * 20000 + 1000 + i * 700, 500),
    providerTurnId: `turn-${t}`,
    type: types[i % 3],
  })),
);
const subTag = "orchestration.subscribeThread";
const sub = { _tag: "Request", id: "req-1", tag: subTag, payload: { threadId } };
const subFrame = JSON.stringify(sub);
const proj = { thread: { id: threadId, title: "Bench" }, providerTurns: turns, turnItems: items };
const snapFrame = chunk("req-1", [{ kind: "snapshot", projection: proj }]);
const body = "const value = compute(x, y); // streaming chunk\n";
const d0 = { kind: "text-delta", target: "message", id: "msg-live", chunk: body };
const deltaFrames = Array.from({ length: 300 }, (_, d) =>
  chunk("req-1", [{ ...d0, occurredAt: iso(baseMs + 780500 + d * 20) }]),
);
const noiseFrame = chunk("req-term", [{ kind: "terminal-output", data: "x".repeat(4096) }]);
const time = (n: number, fn: () => void) => {
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return performance.now() - t0;
};
function setup(now?: () => number) {
  const map = new Map<string, string>();
  let storageWrites = 0;
  const storage: StorageLike = {
    getItem: (k) => map.get(k) ?? null,
    setItem(k, v) {
      storageWrites += 1;
      map.set(k, String(v));
    },
  };
  const host = createPluginHost({ storage, windowObj: null, documentObj: null });
  const store = new TpsStore({ storage, now });
  host.registerPlugin({
    id: "bench-tps",
    setup(ctx) {
      ctx.onRpcOutbound(store.handleOutboundMessage.bind(store));
      ctx.onRpcInbound(store.handleInboundMessage.bind(store));
    },
  });
  return { host, store, writes: () => storageWrites };
}
function runTrial() {
  const { host, store, writes } = setup();
  const snap = () => {
    host.emitOutbound(subFrame);
    host.emitInbound(snapFrame);
  };
  const read = () => {
    store.getThreadSummary();
    store.getModelLeaderboard();
  };
  const measurements = [
    time(1, snap),
    time(1000, () => host.emitInbound(noiseFrame)),
    time(1, () => deltaFrames.forEach(host.emitInbound)),
    time(100, read),
    writes(),
  ] as const;
  const { currentTurn, session } = store.getThreadSummary();
  assert.equal(currentTurn?.outputTokens, Math.round((deltaFrames.length * body.length) / 4));
  assert.equal(session.turns, turns.length);
  assert.equal(session.toolUses, items.length);
  assert.ok(store.getModelLeaderboard().length);
  return measurements;
}

// A long session streamed into an open details card. Each sample advances the clock
// and adds new text, so the read measures a live refresh rather than a cache hit.
const liveStart = baseMs + 1000 * 20000;
const history = Array.from({ length: 1000 }, (_, i) => ({
  ...rec(`past-${i}`, i, baseMs + i * 20000, 15000),
  tokenUsage: { ...u, updatedAt: iso(baseMs + i * 20000 + 15000) },
  turnTokenUsage: u,
}));
const active = { ...rec("active", history.length, liveStart, null), status: "running" };
const snapshot = (providerTurns: object[], turnItems: object[]) =>
  chunk("req-1", [
    { kind: "snapshot", projection: { thread: proj.thread, providerTurns, turnItems } },
  ]);
const longFrame = snapshot(
  [...history, active],
  history.flatMap((turn, i) =>
    items.slice(0, 15).map((item, j) => ({
      ...rec(`past-${i}-${j}`, j, baseMs + i * 20000 + 1000 + j * 700, 500),
      providerTurnId: turn.id,
      type: item.type,
    })),
  ),
);
const liveFrames = Array.from({ length: 100 }, (_, i) =>
  chunk("req-1", [{ ...d0, offset: i * body.length, occurredAt: iso(liveStart + 500 + i * 100) }]),
);
function streamLongSession() {
  let now = liveStart + 400;
  const { host, store } = setup(() => now);
  host.emitOutbound(subFrame);
  host.emitInbound(longFrame);
  const initial = store.getThreadSummary();
  assert.equal(initial.session.toolUses, 15000);
  const elapsed = time(1, () => {
    for (const frame of liveFrames) {
      now += 100;
      host.emitInbound(frame);
      const { currentTurn, session } = store.getThreadSummary();
      assert.equal(session.totalTokens, 2800000);
      assert.ok(currentTurn?.tpsSeries.length);
    }
  });
  assert.equal(
    store.getThreadSummary().currentTurn?.outputTokens,
    Math.round((100 * body.length) / 4),
  );
  return elapsed;
}

// Joining a running agent midway must ingest tool arguments without replaying
// every earlier tool for each item. Time parsing through the first summary read.
const editCount = 2000;
const edits = Array.from({ length: editCount }, (_, i) => ({
  ...rec(`edit-${i}`, i, liveStart + i * 3000 + 2000, 500),
  type: "file_change",
  providerTurnId: active.id,
  newStr: "abcd".repeat(40),
}));
const editFrame = snapshot([active], edits);
function joinAgentRun() {
  const { host, store } = setup(() => liveStart + editCount * 3000);
  host.emitOutbound(subFrame);
  return time(1, () => {
    host.emitInbound(editFrame);
    const { currentTurn } = store.getThreadSummary();
    assert.equal(currentTurn?.outputTokens, editCount * 40);
    assert.equal(currentTurn.toolWaitMs, editCount * 500);
    assert.equal(currentTurn.toolSpans.length, editCount);
  });
}
const median = (fn: () => number) => {
  fn();
  const times = Array.from({ length: 5 }, fn).sort((a, b) => a - b);
  return Number(times[2].toFixed(3));
};
runTrial();
const runs = Array.from({ length: 5 }, runTrial);
const avg = (i: 0 | 1 | 2 | 3) => Number((runs.reduce((s, r) => s + r[i], 0) / 5).toFixed(2));
const out = {
  snapshot40Turns600ItemsMs: avg(0),
  noise1000FramesMs: avg(1),
  streaming300DeltasMs: avg(2),
  reads100xMs: avg(3),
  snapshotStorageWrites: runs[4][4],
  live100Refreshes1000TurnsMs: median(streamLongSession),
  joinRunning2000ToolsMs: median(joinAgentRun),
};
console.log(JSON.stringify(out, null, 2));
