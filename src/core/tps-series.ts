export type Point = {
  elapsedSec: number;
  tps: number;
  cumulativeTokens: number;
  phase: "gen" | "tool";
};
export type Interval = [start: number, end: number];
export const sampleMs = 250;
type Sample = { time: number; tokens: number };

// Only the open 250 ms bucket can change. The rate at its edge uses the
// preceding second, independent of the whole-turn decode speed.
export class TpsSeries {
  private samples: Sample[] = [];
  private points: Point[] = [];
  private lastOutput = 0;
  private batch?: { from: number; end: number; tokens: number };
  private total: number;
  private readonly start: number;
  peak = 0;
  rate = 0;

  constructor(start: number, baseline: number) {
    this.start = start;
    this.total = baseline;
    this.lastOutput = start;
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
    if (!last && !this.samples.length) return;
    const prev = last ? this.start + last.elapsedSec * 1000 : -Infinity;
    if (at < prev) return;
    const elapsedSec = (at - this.start) / 1000;
    if (last && at - prev > 1000) {
      if (last.tps) points.push({ ...last, elapsedSec: last.elapsedSec + 1, tps: 0 });
      if (at - prev > 1000 + sampleMs && this.samples.at(-1)?.time === at)
        points.push({ ...last, elapsedSec: elapsedSec - sampleMs / 1000, tps: 0 });
    }
    while (this.samples.length && this.samples[0].time <= at - 1000) this.samples.shift();
    this.rate = this.samples.reduce((sum, sample) => sum + sample.tokens, 0);
    const tps = Math.round(this.rate * 10) / 10;
    this.peak = Math.max(this.peak, tps);
    const cumulativeTokens = Math.round(total);
    if (last && at - prev < sampleMs) {
      points[points.length - 1] = { ...last, tps, cumulativeTokens };
    } else {
      points.push({ elapsedSec, tps, cumulativeTokens, phase: "gen" });
    }
    while (points.length > 242 || points[0].elapsedSec < elapsedSec - 60.25) points.shift();
  }

  snapshot(tools: Interval[], end: number) {
    const points = this.points.slice();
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
