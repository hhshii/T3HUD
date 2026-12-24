import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import type { ToolSpan, TpsSeriesPoint } from "../core/types.ts";

const [WIN, H, PT, PB, PL, PR, MIN_BREAK] = [60, 88, 16, 16, 30, 6, 0.15];
const [PLOT_H, BASE_Y, BAR_Y] = [H - PT - PB, H - PB, H - PB - 1.5];
const GRADS = { live: 0.22, done: 0.14 } as const;
type Coord = { x: number; y: number; point: TpsSeriesPoint };

export interface TpsCurveChartProps {
  series: TpsSeriesPoint[];
  toolSpans?: ToolSpan[];
  peakTps: number;
  isRunning: boolean;
  waitingOnTool?: boolean;
  elapsedSec?: number;
  formatTps: (tps: number) => string;
  onHoverPoint?: (point: TpsSeriesPoint | null) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, r: number) => a + (b - a) * r;
const niceCeil = (v: number) => {
  if (!Number.isFinite(v) || v <= 0) return 10;
  const b = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 4, 5, 6, 8, 10].find((s) => s * b >= v) ?? 10) * b;
};
const fmtAxisTps = (v: number) =>
  !Number.isFinite(v) || v <= 0 ? "0" : v >= 10 ? String(Math.round(v)) : v.toFixed(1);
export const fmtTime = (sec: number, axis = false) => {
  if (!Number.isFinite(sec) || (axis ? sec <= 0 : sec < 0)) return "0s";
  // Round before splitting so 119.7s reads "2m", never "1m 60s".
  const v = axis ? Math.round(sec) : +sec.toFixed(1);
  if (v < 60) return axis ? `${v}s` : `${v.toFixed(1)}s`;
  const [m, s] = [Math.floor(v / 60), Math.floor(v % 60)];
  return axis && !s ? `${m}m` : `${m}m ${s}s`;
};
const hasTool = (a: number, b: number, spans: ToolSpan[]) =>
  spans.some(
    (s) => s.endSec - s.startSec >= MIN_BREAK && s.endSec > a + 0.01 && s.startSec < b - 0.01,
  );
const toPath = (cs: Coord[]) =>
  cs.map((c, i) => `${i ? "L" : "M"} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`).join(" ");
const nearest = (cs: Coord[], x: number) =>
  cs.reduce<Coord | null>((b, c) => (!b || Math.abs(c.x - x) < Math.abs(b.x - x) ? c : b), null);

export function TpsCurveChart(props: TpsCurveChartProps) {
  const { series, toolSpans = [], peakTps: obsPeak, isRunning, formatTps, onHoverPoint } = props;
  const { waitingOnTool = false, elapsedSec = 0 } = props;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const gradId = useId();
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [width, setWidth] = useState(220);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const upd = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 40) setWidth(w);
    };
    upd();
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [plotW, xEnd] = [Math.max(40, width - PL - PR), width - PR];
  const chart = useMemo(() => {
    if (!Array.isArray(series) || !series.length) return null;
    const [sEnd, tEnd] = [series.at(-1)!.elapsedSec || 0, toolSpans.at(-1)?.endSec || 0];
    const max = Math.max(WIN, sEnd, tEnd, isRunning ? elapsedSec : 0);
    const min = max - WIN;
    const idx = series.findIndex((p) => p.elapsedSec >= min);
    const vis = idx >= 0 ? series.slice(idx).filter((p) => p.elapsedSec <= max + 0.001) : [];
    const [prev, first] = [idx > 0 ? series[idx - 1] : null, vis[0]];
    const canInterp =
      prev?.phase === "gen" && first?.phase === "gen" && first.elapsedSec > min + 0.001;
    if (canInterp && !hasTool(prev.elapsedSec, first.elapsedSec, toolSpans)) {
      const span = first.elapsedSec - prev.elapsedSec;
      const r = span > 0 ? clamp((min - prev.elapsedSec) / span, 0, 1) : 0;
      const [tps, tok] = [
        lerp(prev.tps, first.tps, r),
        lerp(prev.cumulativeTokens, first.cumulativeTokens, r),
      ];
      vis.unshift({
        elapsedSec: +min.toFixed(2),
        tps: +tps.toFixed(1),
        cumulativeTokens: Math.round(tok),
        phase: "gen",
      });
    }
    const toX = (sec: number) => PL + ((clamp(sec, min, max) - min) / WIN) * plotW;
    const bands = toolSpans.flatMap(({ startSec, endSec }) => {
      const [s, e] = [Math.max(min, startSec), Math.min(max, endSec)];
      if (e <= s) return [];
      const [x1, x2] = [toX(s), toX(e)];
      const [w, pad] = [Math.max(2, x2 - x1), x2 - x1 < 4 ? 3 : 2];
      return [{ x1, x2, w, pad, k: `${startSec}-${endSec}` }];
    });
    if (!vis.length && !bands.length) return null;
    let peak = Math.max(0, obsPeak || 0);
    for (const p of vis) if (p.phase === "gen" && p.tps > peak) peak = p.tps;
    const yMax = Math.max(10, niceCeil(peak * 1.12));
    const toY = (tps: number) => PT + (1 - clamp(tps / yMax, 0, 1)) * PLOT_H;
    const [gen, raw]: [Coord[], Coord[][]] = [[], []];
    let cur: Coord[] = [];
    for (const point of vis) {
      const isTool = point.phase === "tool";
      const broken =
        cur.length > 0 && hasTool(cur.at(-1)!.point.elapsedSec, point.elapsedSec, toolSpans);
      if (isTool || broken) {
        if (cur.length) raw.push(cur);
        cur = [];
        if (isTool) continue;
      }
      const c = { x: toX(point.elapsedSec), y: toY(point.tps), point };
      gen.push(c);
      cur.push(c);
    }
    if (cur.length) raw.push(cur);
    const byStr = BASE_Y.toFixed(2);
    const segs = raw.map((cs) => {
      const line = toPath(cs);
      const lastX = cs.at(-1)!.x.toFixed(2);
      return {
        cs,
        line,
        area: cs.length > 1 ? `${line} L ${lastX} ${byStr} L ${cs[0].x.toFixed(2)} ${byStr} Z` : "",
      };
    });
    const ticks = [0, yMax / 2, yMax].map((v) => ({ v, y: toY(v) }));
    const [lb, lg] = [bands.at(-1), gen.at(-1)];
    const bd = lb ? { x: lb.x2, y: BASE_Y, isTool: true } : null;
    const endDot =
      isRunning && waitingOnTool && bd ? bd : lg ? { x: lg.x, y: lg.y, isTool: false } : bd;
    return { gen, segs, bands, ticks, min, max, peak, peakY: toY(peak), endDot };
  }, [series, toolSpans, obsPeak, isRunning, waitingOnTool, elapsedSec, plotW]);
  if (!chart) return null;
  const cx = hoverX !== null ? clamp(hoverX, PL, xEnd) : null;
  const onBand = cx !== null && chart.bands.some((b) => cx >= b.x1 - b.pad && cx <= b.x2 + b.pad);
  const ht = cx === null || onBand ? null : nearest(chart.gen, cx);
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    const rx = ((e.clientX - r.left) / r.width) * width;
    setHoverX(rx);
    if (onHoverPoint) onHoverPoint(nearest(chart.gen, clamp(rx, PL, xEnd))?.point ?? null);
  };
  const onLeave = () => {
    setHoverX(null);
    onHoverPoint?.(null);
  };
  const { peakY, endDot: ed } = chart;
  const side = ht && (ht.x / width) * 100 > 52 ? "left" : "right";
  const grad = `${gradId}-${isRunning ? "live" : "done"}`;
  const grads = Object.entries(GRADS).map(([id, op]) => (
    <linearGradient key={id} id={`${gradId}-${id}`} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={`var(--t3p-${id}-accent)`} stopOpacity={op} />
      <stop offset="100%" stopColor={`var(--t3p-${id}-accent)`} stopOpacity="0" />
    </linearGradient>
  ));
  const bandEls = chart.bands.map(({ x1, w, k }) => (
    <g key={k}>
      <rect x={x1} y={PT} width={w} height={PLOT_H} rx={2} className="t3p-chart-tool-band" />
      <rect x={x1} y={BAR_Y} width={w} height={1.5} rx={0.75} className="t3p-chart-tool-bar" />
    </g>
  ));
  const yLblCls = "t3p-chart-y-label t3p-mono";
  const tickEls = chart.ticks.map(({ v, y }) => (
    <g key={v}>
      <line x1={PL} y1={y} x2={xEnd} y2={y} className="t3p-chart-grid" />
      <text x={PL - 5} y={y + 3} textAnchor="end" className={yLblCls}>
        {fmtAxisTps(v)}
      </text>
    </g>
  ));
  const segEls = chart.segs.map(({ cs, area, line }, i) => (
    <g key={i}>
      {area && <path d={area} fill={`url(#${grad})`} className="t3p-chart-area" />}
      {cs.length > 1 ? (
        <path d={line} className="t3p-chart-line" />
      ) : (
        <circle cx={cs[0].x} cy={cs[0].y} r={1.9} className="t3p-chart-single-dot" />
      )}
    </g>
  ));
  const peakLine = chart.peak > 0 && (
    <line x1={PL} y1={peakY} x2={xEnd} y2={peakY} className="t3p-chart-peak-line" />
  );
  const cross = ht && (
    <line x1={ht.x} y1={PT - 2} x2={ht.x} y2={BASE_Y} className="t3p-chart-crosshair" />
  );
  const endCls = ed ? `t3p-chart-end-dot${ed.isTool ? " is-tool" : ""}` : "";
  const endEl = ed && <circle cx={ed.x} cy={ed.y} r={isRunning ? 2.6 : 2.1} className={endCls} />;
  const peakCls = `t3p-chart-peak-label t3p-mono${ht && side === "left" ? " is-faded" : ""}`;
  const peakStyle = { left: `${PL + 2}px`, top: `${(peakY / H) * 100}%` };
  const dotStyle = ht
    ? { left: `${(ht.x / width) * 100}%`, top: `${(ht.y / H) * 100}%` }
    : undefined;
  const wrapCls = `t3p-chart-canvas${isRunning ? " is-live" : ""}`;
  const peakEl = chart.peak > 0 && (
    <span className={peakCls} style={peakStyle} aria-hidden="true">
      {formatTps(chart.peak)}
    </span>
  );
  return (
    <div className="t3p-chart-block">
      <div ref={wrapRef} className={wrapCls} onPointerMove={onMove} onPointerLeave={onLeave}>
        <svg viewBox={`0 0 ${width} ${H}`} className="t3p-chart-svg" aria-hidden="true">
          <defs>{grads}</defs>
          {bandEls}
          {tickEls}
          {peakLine}
          {segEls}
          {endEl}
          {cross}
        </svg>
        {peakEl}
        {ht && (
          <>
            <span className="t3p-chart-dot" style={dotStyle} />
            <div className={`t3p-chart-tooltip is-dock-${side}`} role="status">
              <span className="t3p-chart-tooltip-tps t3p-mono">{`${formatTps(ht.point.tps)} tok/s`}</span>
              <span className="t3p-chart-tooltip-meta t3p-mono">
                {fmtTime(ht.point.elapsedSec)}
              </span>
            </div>
          </>
        )}
      </div>
      <div className="t3p-chart-axis t3p-mono">
        <span>{fmtTime(chart.min, true)}</span>
        <span>{fmtTime(chart.min + WIN / 2, true)}</span>
        <span>{fmtTime(chart.max, true)}</span>
      </div>
    </div>
  );
}
