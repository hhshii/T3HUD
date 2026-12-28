import { minBy } from "es-toolkit/array/minBy";
import { h } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatTps, type TurnMetrics } from "../core/tps-engine.ts";
import { historySeries } from "../core/tps-series.ts";
import { stroke } from "./EcgIcon.tsx";

export function fmtTime(seconds: number, axis = false) {
  if (!Number.isFinite(seconds) || seconds < 0 || (axis && !seconds)) return "0s";
  const time = axis ? Math.round(seconds) : Number(seconds.toFixed(1));
  if (time < 60) return `${axis ? time : time.toFixed(1)}s`;
  const m = Math.floor(time / 60);
  const s = Math.floor(time % 60);
  return axis && !s ? `${m}m` : `${m}m ${s}s`;
}

const [WIN, LEFT, BASE, AMBER] = [60, 30, 72, "#f59e0b"];
const TIP =
  "t3p-chart-tooltip absolute top-1 pointer-events-none rounded-md shadow-lg bg-popover px-2 py-1";
let sequence = 0;
const PATH = { stroke: "currentColor" };
type Pt = { x: number; y: number; time: number; tps: number };

function plot(turn: TurnMetrics, width: number, grad: string) {
  const { tpsSeries, toolSpans, isRunning } = turn;
  const series = tpsSeries.length ? tpsSeries : historySeries(turn);
  const peak = series.length ? turn.peakTps : 0;
  const end = Math.max(WIN, turn.wallMs / 1000, series.at(-1)?.elapsedSec ?? 0);
  const start = end - WIN;
  const target = Math.max(10, peak * 1.12);
  const unit = 10 ** Math.floor(Math.log10(target));
  const limit = unit * ([1, 2, 4, 5, 6, 8, 10].find((n) => n * unit >= target) ?? 10);
  const x = (t: number) => LEFT + ((t - start) * (width - LEFT - 6)) / WIN;
  const y = (r: number) => BASE - (r * 56) / limit;
  const color = isRunning ? "var(--t3p-tps-accent)" : "var(--foreground)";
  const spans = toolSpans.filter((s) => s.endSec > start && s.startSec < end);
  const bands = spans.map((s) => ({
    x: x(Math.max(start, s.startSec)),
    end: x(Math.min(end, s.endSec)),
  }));
  const points: Pt[] = [];
  const segments: Pt[][] = [];
  let segment: Pt[] = [];
  let band = 0;
  const gaps = spans.filter((s) => s.endSec - s.startSec >= 0.15);
  for (let i = 0; i < series.length; i++) {
    const { elapsedSec: time, tps, phase } = series[i];
    const next = series[i + 1];
    if (time < start && (!next || next.elapsedSec <= start || next.gapBefore)) continue;
    const prev = segment.at(-1)?.time ?? time;
    while (band < gaps.length && gaps[band].endSec <= prev + 0.01) band++;
    if (series[i].gapBefore || phase === "tool" || gaps[band]?.startSec < time - 0.01) segment = [];
    if (phase === "tool") continue;
    const rate =
      time < start ? tps + ((next.tps - tps) * (start - time)) / (next.elapsedSec - time) : tps;
    const clipped = Math.max(start, time);
    const point = { time: clipped, tps: rate, x: x(clipped), y: y(rate) };
    if (!segment.length) segments.push(segment);
    segment.push(point);
    points.push(point);
  }
  const xy = ({ x, y }: Pt) => `${x.toFixed(2)},${y.toFixed(2)}`;
  const lines = segments.map(
    (part) => "M" + part.map(xy).join("L") + (part.length === 1 ? "h.01" : ""),
  );
  const fills = lines.map((line, i) => `${line}V${BASE}H${segments[i][0].x}Z`);
  const tool = bands.at(-1);
  const onTool = tool && (turn.waitingOnTool || !points.length);
  const dot = onTool ? { x: tool.end, y: BASE } : points.at(-1);
  const hz = (v: number) => `M${LEFT} ${y(v)}H${width - 6}`;
  const bars = bands.flatMap((b) => {
    const r = { x: b.x, width: Math.max(2, b.end - b.x), fill: AMBER };
    return [
      h("rect", { ...r, y: 16, height: 56, rx: 2, opacity: 0.1 }),
      h("rect", { ...r, y: 70.5, height: 1.5, opacity: 0.55 }),
    ];
  });
  const axis = { x: 25, "font-size": 9, "text-anchor": "end", fill: "currentColor" } as const;
  const grid = [0, limit / 2, limit].flatMap((v) => [
    h("path", { ...PATH, d: hz(v), opacity: 0.12 }),
    h("text", { ...axis, y: y(v) + 3 }, v),
  ]);
  const top = h("stop", { "stop-color": color, "stop-opacity": isRunning ? 0.22 : 0.14 });
  const bottom = h("stop", { offset: 1, "stop-color": color, "stop-opacity": 0 });
  const shade = h("linearGradient", { id: grad, x2: 0, y2: 1 }, top, bottom);
  const line = { d: lines.join(""), stroke: color, ...stroke(1.75) };
  const mk = { r: isRunning ? 2.6 : 2.1, stroke: "var(--card)", fill: onTool ? AMBER : color };
  const pk =
    peak > 0 && h("path", { ...PATH, d: hz(peak), "stroke-dasharray": "3 3", opacity: ".3" });
  const area = h("path", { d: fills.join(""), fill: `url(#${grad})` });
  const marker = dot && h("circle", { ...mk, cx: dot.x, cy: dot.y });
  const graphic = h("g", null, shade, bars, grid, pk, area, h("path", line), marker);
  const ticks = [start, start + WIN / 2, end].map((t) => h("span", null, fmtTime(t, true)));
  return { graphic, points, bands, color, ticks, peak, labelY: y(peak) - 4 };
}

type ChartProps = { turn: TurnMetrics; label: string };
export function TpsCurveChart({ turn, label: title }: ChartProps) {
  const [grad] = useState(() => "t3p-curve-" + ++sequence);
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(220);
  const [cursor, setCursor] = useState<number | null>(null);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      if (w > 0) setWidth(w);
    });
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  const { graphic, points, bands, color, ticks, peak, labelY } = useMemo(
    () => plot(turn, width, grad),
    [turn, width, grad],
  );
  const overBand = cursor !== null && bands.some((b) => cursor >= b.x - 2 && cursor <= b.end + 2);
  const hover = cursor === null || overBand ? null : minBy(points, (p) => Math.abs(p.x - cursor));
  const left = hover && hover.x > width / 2;
  const onPointerMove = (e: PointerEvent) =>
    setCursor(e.clientX - ref.current!.getBoundingClientRect().left);
  const atPeak = { x: LEFT + 2, y: labelY, fill: "currentColor" };
  const label = peak > 0 && !left && h("text", atPeak, formatTps(peak));
  const guide = hover && [
    h("path", { ...PATH, d: `M${hover.x} 16V${BASE}`, opacity: 0.3 }),
    h("circle", { cx: hover.x, cy: hover.y, r: 3.5, fill: color, stroke: "var(--card)" }),
  ];
  const style = left ? { left: "6px" } : { right: "6px" };
  const rate =
    hover && h("strong", { class: "block text-foreground" }, `${formatTps(hover.tps)} tok/s`);
  const tip = hover && h("div", { role: "status", class: TIP, style }, rate, fmtTime(hover.time));
  const svgProps = { width: "100%", height: 88, "aria-hidden": true, onPointerMove };
  return h(
    "div",
    {
      ref,
      class: "t3p-chart relative font-mono cursor-crosshair",
      role: "figure",
      "aria-label": title,
    },
    h("svg", { ...svgProps, onPointerLeave: () => setCursor(null) }, graphic, label, guide),
    tip,
    h("div", { class: "flex justify-between opacity-80" }, ticks),
  );
}
