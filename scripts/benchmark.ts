import { createPluginHost } from "../src/core/plugin-host.ts";
import { TpsStore } from "../src/core/tps-engine.ts";
import type { StorageLike } from "../src/core/types.ts";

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
function runTrial() {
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
  const store = new TpsStore({ storage });
  host.registerPlugin({
    id: "bench-tps",
    setup(ctx) {
      ctx.onRpcOutbound((raw, p) => store.handleOutboundMessage(raw, p));
      ctx.onRpcInbound((raw, p) => store.handleInboundMessage(raw, p));
    },
  });
  const snap = () => {
    host.emitOutbound(subFrame);
    host.emitInbound(snapFrame);
  };
  const read = () => {
    store.getThreadSummary();
    store.getModelLeaderboard();
  };
  return [
    time(1, snap),
    time(1000, () => host.emitInbound(noiseFrame)),
    time(1, () => deltaFrames.forEach(host.emitInbound)),
    time(100, read),
    storageWrites,
  ] as const;
}
runTrial();
const runs = Array.from({ length: 5 }, runTrial);
const avg = (i: 0 | 1 | 2 | 3) => Number((runs.reduce((s, r) => s + r[i], 0) / 5).toFixed(2));
const out = {
  snapshot40Turns600ItemsMs: avg(0),
  noise1000FramesMs: avg(1),
  streaming300DeltasMs: avg(2),
  reads100xMs: avg(3),
  snapshotStorageWrites: runs[4][4],
};
console.log(JSON.stringify(out, null, 2));
