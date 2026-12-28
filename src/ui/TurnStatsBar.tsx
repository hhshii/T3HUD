import { h } from "preact";
import type { TurnMetrics } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import type { MessageKey } from "./i18n.ts";
import { formatCacheRate, grid } from "./SessionDetails.tsx";
import { box, buttonStyle, Panel, tagStyle } from "./SettingsPopover.tsx";

const join = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(" · ");

export function TurnStatsBar({ turn, engine, t }: Hud & { turn: TurnMetrics }) {
  const { formatTps, formatTtft, formatTokens, formatDuration } = engine;
  const { inputTokens, outputTokens, cachedInputTokens, cacheHitRate, totalTokens } = turn;
  const speed =
    !turn.ttftPending &&
    turn.displayTps > 0 &&
    `${turn.isSpeedEstimated ? "~" : ""}${formatTps(turn.displayTps)} tok/s`;
  const ttft = turn.ttftMs !== null && formatTtft(turn.ttftMs);
  const fmt = (n: number | null) => (n ? formatTokens(n) : "");
  const input = fmt(inputTokens);
  const output = fmt(outputTokens);
  const cache = cachedInputTokens && cacheHitRate !== null ? formatCacheRate(cacheHitRate) : "";
  const dur = turn.wallMs >= 100 && formatDuration(turn.wallMs);
  if (turn.isRunning && !speed && !ttft && !totalTokens && !turn.toolUses) return null;
  const tokens =
    [input && `↑${input}`, output && `↓${output}`].filter(Boolean).join(" ") ||
    (totalTokens ? `${formatTokens(totalTokens)} tok` : "");
  const hit = cache && t("turnCacheShort", { rate: cache });
  const rest = join(ttft && `TTFT ${ttft}`, tokens, hit, dur);
  const summary = join(speed, rest);
  if (!summary) return null;
  function content() {
    const est = turn.tokenSource === "textDeltaEstimate";
    const decode = turn.decodeMs ?? turn.genMs;
    const tools = join(
      turn.toolUses > 0 && t("sessionTools", { tools: turn.toolUses }),
      turn.toolWaitMs >= 100 && formatDuration(turn.toolWaitMs),
    );
    const group = (rows: Partial<Record<MessageKey, string | false>>) => {
      const entries = Object.entries(rows).filter(([, v]) => v);
      if (!entries.length) return null;
      const items = entries.map(([k, v], i) => [
        h("dt", { class: "text-muted-foreground" }, t(k as MessageKey)),
        h("dd", { class: `truncate text-right font-mono${i ? "" : " font-semibold"}` }, v),
      ]);
      return h("dl", { class: `${grid} px-3 py-2 border-t border-border` }, items);
    };
    const tag = (k: MessageKey, tone = "") => h("span", { class: `${tagStyle} ${tone}` }, t(k));
    const models =
      turn.models.filter((m) => m !== "Unknown Model").join(" · ") || t("turnStatsTitle");
    const tags = [
      turn.isRunning && tag("turnStatusRunning", "t3p-live"),
      ["interrupted", "cancelled"].includes(turn.status) &&
        tag("turnStatusInterrupted", "text-amber-500"),
      ["failed", "error"].includes(turn.status) && tag("turnStatusFailed", "text-destructive"),
      turn.isPartialUsage && tag("sessionPartial"),
      turn.hasSubagents && tag("turnSubagents"),
      (est || turn.isSpeedEstimated) && tag("turnEstimated"),
    ];
    const e2e = !turn.isRunning && turn.genTps > 0 && turn.decodeTps > 0;
    const times = group({
      turnSpeed: speed,
      turnEndToEndSpeed: e2e && `${formatTps(turn.genTps)} tok/s`,
      turnTtft: ttft,
      turnDuration: dur,
      turnDecodeDuration: decode >= 100 && formatDuration(decode),
      turnToolWait: tools,
    });
    const usage = group({
      turnTotalTokens: fmt(totalTokens),
      turnInputTokens: input,
      turnOutputTokens: output && (est ? "~" : "") + output,
      turnReasoningTokens: fmt(turn.reasoningTokens),
      turnCacheRead: fmt(cachedInputTokens) + (cache ? ` (${cache}%)` : ""),
      turnCacheWrite: fmt(turn.cacheCreationTokens),
      turnOtherTokens: fmt(turn.otherTokens),
    });
    const note = est
      ? t("turnEstimatedNote")
      : turn.isSpeedEstimated && t("turnSpeedEstimatedNote");
    const title = h("strong", { class: "block truncate text-xs", title: models }, models);
    return [
      box("px-3 py-2", title, box("flex flex-wrap gap-1", tags)),
      times,
      usage,
      note && h("footer", { class: "px-3 py-2 text-muted-foreground" }, note),
    ];
  }
  const cls = `${buttonStyle} t3p-turn-stats-btn font-mono text-left min-h-5 px-1`;
  const rate = speed && h("span", { class: turn.isRunning ? "t3p-live" : "" }, speed);
  const label = `${t("turnStatsAria")}: ${summary}`;
  const props = { title: t("turnStatsTooltip"), class: cls, "aria-label": label, content };
  return h(Panel, props, rate, speed && rest && " · ", rest);
}
