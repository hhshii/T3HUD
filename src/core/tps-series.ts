import type { TurnMetrics } from "./tps-engine.ts";

export type Point = {
  elapsedSec: number;
  tps: number;
  cumulativeTokens: number;
  phase: "gen" | "tool";
  gapBefore?: boolean;
};
export type Interval = [start: number, end: number];
export const sampleMs = 250;
type Sample = { time: number; tokens: number };

// Reconstruct the average generation segments when only a turn summary is available.
export function historySeries(
  turn: Pick<TurnMetrics, "wallMs" | "ttftMs" | "ttftPending" | "displayTps" | "toolSpans">,
) {
  const { wallMs: wall, ttftMs: ttft, toolSpans } = turn;
  const pts: Omit<Point, "cumulativeTokens">[] = [];
  if (turn.ttftPending || !turn.displayTps || wall < 150) return pts;
  const rate = Math.round(turn.displayTps * 10) / 10;
  const add = (t: number, tps: number, tool = false) => {
    const elapsedSec = Math.round(t / 10) / 100;
    if (pts.at(-1)?.elapsedSec === elapsedSec) pts.pop();
    pts.push({ elapsedSec, tps, phase: tool ? "tool" : "gen" });
  };
  const first = ttft && ttft >= 200 && ttft <= 30000 ? ttft : 0;
  if (first) {
    add(0, 0);
    add(first - 30, 0);
  }
  add(first, rate);
  for (const { startSec, endSec } of toolSpans) {
    const from = Math.round(startSec * 1000);
    const to = Math.round(endSec * 1000);
    if (to - from < sampleMs || to <= first) continue;
    const edge = Math.max(first, from);
    if (edge > pts.at(-1)!.elapsedSec * 1000 + 60) add(edge - 30, rate);
    add(edge, 0, true);
    if (to < wall) add(to, rate);
  }
  const wait = toolSpans.at(-1)?.endSec === wall / 1000;
  add(wall, wait ? 0 : rate, wait);
  return pts;
}

// Only the open 250 ms bucket can change. The rate at its edge uses the
// preceding second, independent of the whole-turn decode speed.
export class TpsSeries {
  private samples: Sample[] = [];
  private points: Point[] = [];
  private lastOutput = 0;
  private batch?: { from: number; end: number; tokens: number };
  private total: number;
  readonly start: number;
  private resumed = false;
  peak = 0;
  rate = 0;

  constructor(start: number, baseline: number) {
    this.start = start;
    this.total = baseline;
    this.lastOutput = start;
  }

  resume(now: number, baseline: number) {
    this.total = baseline;
    this.lastOutput = now;
    this.batch = undefined;
    this.samples = [];
    this.rate = 0;
    this.resumed = true;
  }

  observe(total: number, at: number, args?: { tokens: number; from: number; end: number }) {
    const delta = total - this.total;
    if (delta <= 0) return;
    this.total = total;
    const count = Math.min(args?.tokens ?? 0, delta);
    if (args && count) this.arguments(count, args.from, args.end, total - delta);
    if (delta > count) {
      this.batch = undefined;
      this.add(Math.max(at, this.lastOutput), delta - count, total);
    }
  }

  private add(time: number, tokens: number, total: number) {
    this.lastOutput = time;
    const prev = this.samples.at(-1);
    if (prev && prev.time === time) prev.tokens += tokens;
    else this.samples.push({ time, tokens });
    this.tick(time, total);
  }

  // Tool arguments arrive as a single payload. Distribute them over the
  // generating step, combining parallel calls issued in the same bucket.
  private arguments(tokens: number, start: number, end: number, before: number) {
    let from = Math.max(this.lastOutput, start);
    const prev = this.batch;
    if (prev && Math.abs(prev.end - end) <= sampleMs) {
      from = prev.from;
      end = Math.max(prev.end, end);
      tokens += prev.tokens;
      before -= prev.tokens;
      while (this.samples.length && this.samples.at(-1)!.time > from) this.samples.pop();
    }
    if (end <= from) return;
    this.batch = { from, end, tokens };
    while (this.points.length && this.start + this.points.at(-1)!.elapsedSec * 1000 > from)
      this.points.pop();
    const n = Math.max(1, Math.round((end - from) / sampleMs));
    for (let i = Math.max(1, n - 245); i <= n; i++)
      this.add(from + ((end - from) * i) / n, tokens / n, before + (tokens * i) / n);
  }

  tick(at: number, total = this.total) {
    const points = this.points;
    const last = points.at(-1);
    if ((!last || this.resumed) && !this.samples.length) return;
    const prev = last ? this.start + last.elapsedSec * 1000 : -Infinity;
    if (at < prev) return;
    const elapsedSec = (at - this.start) / 1000;
    if (last && !this.resumed && at - prev > 1000) {
      if (last.tps)
        points.push({ ...last, elapsedSec: last.elapsedSec + 1, tps: 0, gapBefore: false });
      if (at - prev > 1000 + sampleMs && this.samples.at(-1)?.time === at)
        points.push({
          ...last,
          elapsedSec: elapsedSec - sampleMs / 1000,
          tps: 0,
          gapBefore: false,
        });
    }
    while (this.samples.length && this.samples[0].time <= at - 1000) this.samples.shift();
    this.rate = this.samples.reduce((sum, sample) => sum + sample.tokens, 0);
    const tps = Math.round(this.rate * 10) / 10;
    this.peak = Math.max(this.peak, tps);
    const cumulativeTokens = Math.round(total);
    if (last && at - prev < sampleMs) {
      points[points.length - 1] = { ...last, tps, cumulativeTokens };
    } else {
      const point: Point = { elapsedSec, tps, cumulativeTokens, phase: "gen" };
      if (this.resumed) point.gapBefore = true;
      points.push(point);
    }
    this.resumed = false;
    while (points.length > 242 || points[0].elapsedSec < elapsedSec - 60.25) points.shift();
  }

  snapshot(tools: Interval[], end: number) {
    const points = this.points.slice();
    const cutoff = (end - this.start) / 1000 - 60.25;
    while (points.length && points[0].elapsedSec < cutoff) points.shift();
    while (points.length && points.at(-1)!.elapsedSec > (end - this.start) / 1000) points.pop();
    let i = 0;
    for (const [from, to] of tools) {
      // A generation sample at dispatch is the end of the preceding segment.
      while (i < points.length && points[i].elapsedSec <= (from - this.start) / 1000) i++;
      while (i < points.length && points[i].elapsedSec <= (to - this.start) / 1000) {
        points[i] = { ...points[i], phase: "tool" };
        i++;
      }
      if (i === points.length) break;
    }
    return points;
  }
}
