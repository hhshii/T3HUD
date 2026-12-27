import { h, type ComponentChildren } from "preact";
import type { SessionMetrics } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import type { MessageKey } from "./i18n.ts";
import { RollingNumber } from "./RollingNumber.tsx";
import { box, tagStyle } from "./SettingsPopover.tsx";

export const grid = "t3p-grid grid gap-x-2 gap-y-1 items-baseline";
export const formatCacheRate = (r: number) =>
  Math.min(r < 1 ? 99.9 : 100, Math.max(0, Math.round(r * 1000) / 10)).toFixed(1);
export const separated = (...items: ComponentChildren[]) =>
  items.filter(Boolean).map((item) => h("span", null, item));

type Props = Pick<Hud, "engine" | "t"> & { session: SessionMetrics; live: boolean };
export function SessionDetails({ session: s, engine, t, live }: Props) {
  const { contextUsedTokens: used, contextMaxTokens: max, cost } = s;
  const auto = s.contextAutoCompactTokens;
  if (used === null && !s.totalTokens && !s.turns && !s.toolUses && !s.durationMs && !cost)
    return null;
  const f = engine.formatTokens;
  const roll = (value: number, text = f(value), key?: MessageKey) =>
    h(RollingNumber, { text, value, live, template: key && t(key) });
  const tok = (key: MessageKey, v: number) => v > 0 && roll(v, f(v), key);
  const row = (key: MessageKey, main: ComponentChildren, ...parts: ComponentChildren[]) => {
    const sub = separated(...parts);
    if (!main && !sub.length) return;
    const head = main && box("text-foreground font-medium truncate", main);
    const tail = !!sub.length && box("t3p-sub truncate", sub);
    return [h("dt", null, t(key)), h("dd", { class: "font-mono min-w-0" }, head, tail)];
  };
  const ctx = () => {
    if (used === null || !max) return used === null ? null : roll(used);
    const pct = Math.round(s.contextUsedPercent ?? 0);
    const thr = auto && auto < max ? (auto / max) * 100 : null;
    const title = auto && thr ? t("sessionAutoCompact", { tokens: f(auto) }) : undefined;
    const background = pct >= 90 ? "#ef4444" : pct >= 80 ? "#f59e0b" : "#10b981";
    const style = { width: `${pct}%`, background };
    const fill = h("div", { class: "h-full rounded-full", style });
    const tickStyle = { left: `${thr}%`, insetBlock: "-2px" };
    const tick = thr && h("i", { class: "absolute w-px bg-muted-foreground", style: tickStyle });
    const attrs = {
      "aria-label": t("sessionContext"),
      "aria-valuenow": pct,
      role: "progressbar",
    } as const;
    const track = "relative rounded-full bg-muted mt-1";
    const bar = h("div", { ...attrs, title, class: track, style: { height: "3px" } }, fill, tick);
    return [roll(used), " / ", roll(max), " · ", roll(pct, `${pct}%`), bar];
  };
  const total = tok("sessionTotal", s.totalTokens);
  const input = tok("sessionInput", s.inputTokens);
  const output = tok("sessionOutput", s.outputTokens);
  const reasoning = tok("sessionReasoning", s.reasoningTokens);
  const cache =
    s.cacheHitRate !== null &&
    roll(s.cacheHitRate, formatCacheRate(s.cacheHitRate), "sessionCached");
  const read = roll(s.cachedInputTokens, f(s.cachedInputTokens), "sessionCacheRead");
  const written = tok("sessionCacheWrite", s.cacheCreationTokens);
  const act = separated(
    s.turns > 0 && roll(s.turns, String(s.turns), "sessionTurns"),
    !!s.toolUses && roll(s.toolUses, String(s.toolUses), "sessionTools"),
  );
  const amt = cost?.amount.toFixed(cost.amount > 0 && cost.amount < 0.01 ? 4 : 2);
  const price =
    cost && (cost.currency.toUpperCase() === "USD" ? `$${amt}` : `${amt} ${cost.currency}`);
  const time = !!s.durationMs && roll(s.durationMs, engine.formatDuration(s.durationMs));
  const title = t("sessionTitle");
  const tag = s.isPartial && h("span", { class: tagStyle }, t("sessionPartial"));
  const head = box("flex items-center justify-between mb-1", h("strong", null, title), tag);
  const activity = !!act.length && h("span", { class: "t3p-sub" }, act);
  const other = tok("sessionOther", s.otherTokens);
  const rows = [
    row("sessionContext", ctx()),
    row("sessionTokens", total, input, output, reasoning),
    (input || s.cachedInputTokens > 0 || written) &&
      row("sessionCache", cache || read, cache && read, written),
    row("sessionActivity", activity, other, time, price && roll(cost.amount, price)),
  ];
  const sec = { class: "t3p-session border-t border-border pt-2", "aria-label": title };
  return h("section", sec, head, h("dl", { class: grid }, rows));
}
