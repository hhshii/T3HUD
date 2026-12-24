import { Fragment, memo, useState, type SyntheticEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import type { TpsEngineApi, TranslatorFn, TurnMetrics } from "../core/types.ts";
import type { MessageKey } from "./i18n.ts";
import { formatCacheRate } from "./SessionDetails.tsx";

export interface TurnStatsBarProps {
  turn: TurnMetrics | null;
  engine: TpsEngineApi;
  t: TranslatorFn<MessageKey>;
}

type StatRow = { label: string; value: string; emphasis?: boolean };
type InlinePart = { key: string; text: string; isSpeed?: boolean };

const IGNORE_ATTRS = {
  "data-scroll-anchor-ignore": "true",
  "data-thread-find-ignore": "true",
} as const;

const stopPropagation = (e: SyntheticEvent) => {
  e.stopPropagation();
};

function hasMeaningfulTurnStats(turn: TurnMetrics | null): turn is TurnMetrics {
  if (!turn) return false;
  const hasTps = !turn.ttftPending && turn.displayTps > 0;
  const hasTtft = !turn.ttftPending && turn.ttftMs !== null;
  const hasTokens =
    turn.totalTokens > 0 ||
    turn.outputTokens > 0 ||
    (turn.inputTokens ?? 0) > 0 ||
    (turn.cachedInputTokens ?? 0) > 0 ||
    (turn.cacheCreationTokens ?? 0) > 0 ||
    (turn.reasoningTokens ?? 0) > 0 ||
    turn.otherTokens > 0;
  const hasDuration = turn.wallMs >= 100;
  if (turn.isRunning) {
    return hasTps || hasTtft || hasTokens || (turn.toolUses > 0 && hasDuration);
  }
  return hasTps || hasTtft || hasTokens || hasDuration;
}

function formatTurnModels(turn: TurnMetrics, engine: TpsEngineApi, fallback: string): string {
  const rawList = turn.models?.length
    ? turn.models
    : turn.rawModel || turn.model
      ? [turn.rawModel || turn.model]
      : [];
  const unique: string[] = [];
  for (const raw of rawList) {
    const formatted = engine.formatModelName(raw);
    if (formatted && formatted !== "Unknown Model" && !unique.includes(formatted)) {
      unique.push(formatted);
    }
  }
  return unique.length > 0 ? unique.join(" · ") : fallback;
}

/** Memoized: finished turns keep a stable metrics object, so live updates skip every settled reply. */
export const TurnStatsBar = memo(function TurnStatsBar({ turn, engine, t }: TurnStatsBarProps) {
  const [open, setOpen] = useState(false);
  if (!hasMeaningfulTurnStats(turn)) return null;

  const { formatTps, formatTtft, formatTokens, formatDuration } = engine;
  const hasIn = turn.inputTokens !== null && turn.inputTokens > 0;
  const hasOut = turn.outputTokens > 0;
  const hasCacheRate =
    turn.cacheHitRate !== null && turn.cachedInputTokens !== null && turn.cachedInputTokens > 0;
  const cachePct = hasCacheRate ? formatCacheRate(turn.cacheHitRate!) : null;

  const speedMark = turn.isSpeedEstimated ? "~" : "";
  const inlineParts: InlinePart[] = [];
  if (!turn.ttftPending && turn.displayTps > 0) {
    inlineParts.push({
      key: "tps",
      text: `${speedMark}${formatTps(turn.displayTps)} tok/s`,
      isSpeed: true,
    });
  }
  if (!turn.ttftPending && turn.ttftMs !== null) {
    inlineParts.push({ key: "ttft", text: `TTFT ${formatTtft(turn.ttftMs)}` });
  }
  if (hasIn && hasOut) {
    inlineParts.push({
      key: "tokens",
      text: `↑${formatTokens(turn.inputTokens!)} ↓${formatTokens(turn.outputTokens)}`,
    });
  } else if (hasIn) {
    inlineParts.push({ key: "tokens", text: `↑${formatTokens(turn.inputTokens!)}` });
  } else if (hasOut) {
    inlineParts.push({ key: "tokens", text: `↓${formatTokens(turn.outputTokens)}` });
  } else if (turn.totalTokens > 0) {
    inlineParts.push({ key: "tokens", text: `${formatTokens(turn.totalTokens)} tok` });
  }
  if (cachePct !== null) {
    inlineParts.push({ key: "cache", text: t("turnCacheShort", { rate: cachePct }) });
  }
  if (turn.wallMs >= 100) {
    inlineParts.push({ key: "wall", text: formatDuration(turn.wallMs) });
  }
  if (!inlineParts.length) return null;

  const timingRows: StatRow[] = [];
  const decodeTps =
    turn.decodeTps > 0
      ? turn.decodeTps
      : !turn.ttftPending && turn.displayTps > 0
        ? turn.displayTps
        : 0;
  if (decodeTps > 0) {
    timingRows.push({
      label: t("turnSpeed"),
      value: `${speedMark}${formatTps(decodeTps)} tok/s`,
      emphasis: true,
    });
  }
  // The figure OpenRouter and Artificial Analysis publish: waits count, tool execution does not.
  if (!turn.isRunning && turn.genTps > 0 && turn.decodeTps > 0) {
    timingRows.push({ label: t("turnEndToEndSpeed"), value: `${formatTps(turn.genTps)} tok/s` });
  }
  if (!turn.ttftPending && turn.ttftMs !== null) {
    timingRows.push({ label: t("turnTtft"), value: formatTtft(turn.ttftMs) });
  }
  if (turn.wallMs >= 100) {
    timingRows.push({ label: t("turnDuration"), value: formatDuration(turn.wallMs) });
  }
  const decodeMs =
    turn.decodeMs !== null && turn.decodeMs >= 100
      ? turn.decodeMs
      : turn.genMs >= 100
        ? turn.genMs
        : null;
  if (decodeMs !== null) {
    timingRows.push({ label: t("turnDecodeDuration"), value: formatDuration(decodeMs) });
  }
  if (turn.toolWaitMs >= 100 || turn.toolUses > 0) {
    const toolVal = [
      turn.toolUses > 0 && t("sessionTools", { tools: turn.toolUses }),
      turn.toolWaitMs >= 100 && formatDuration(turn.toolWaitMs),
    ]
      .filter(Boolean)
      .join(" · ");
    timingRows.push({ label: t("turnToolWait"), value: toolVal });
  }

  const isTextEstimated = turn.tokenSource === "textDeltaEstimate";
  const tokenRows: StatRow[] = [];
  if (turn.totalTokens > 0) {
    tokenRows.push({
      label: t("turnTotalTokens"),
      value: formatTokens(turn.totalTokens),
      emphasis: true,
    });
  }
  if (hasIn) {
    tokenRows.push({ label: t("turnInputTokens"), value: formatTokens(turn.inputTokens!) });
  }
  if (hasOut) {
    tokenRows.push({
      label: t("turnOutputTokens"),
      value: `${isTextEstimated ? "~" : ""}${formatTokens(turn.outputTokens)}`,
    });
  }
  if (turn.reasoningTokens !== null && turn.reasoningTokens > 0) {
    tokenRows.push({
      label: t("turnReasoningTokens"),
      value: formatTokens(turn.reasoningTokens),
    });
  }
  if (turn.cachedInputTokens !== null && turn.cachedInputTokens > 0) {
    const val =
      cachePct !== null
        ? `${formatTokens(turn.cachedInputTokens)} (${cachePct}%)`
        : formatTokens(turn.cachedInputTokens);
    tokenRows.push({ label: t("turnCacheRead"), value: val });
  }
  if (turn.cacheCreationTokens !== null && turn.cacheCreationTokens > 0) {
    tokenRows.push({
      label: t("turnCacheWrite"),
      value: formatTokens(turn.cacheCreationTokens),
    });
  }
  if (turn.otherTokens > 0) {
    tokenRows.push({ label: t("turnOtherTokens"), value: formatTokens(turn.otherTokens) });
  }

  const tags: Array<{ key: string; label: string; tone?: string }> = [];
  if (turn.isRunning) {
    tags.push({ key: "running", label: t("turnStatusRunning"), tone: "is-live" });
  } else if (turn.status === "interrupted") {
    tags.push({ key: "interrupted", label: t("turnStatusInterrupted"), tone: "is-warn" });
  } else if (turn.status === "failed" || turn.status === "error") {
    tags.push({ key: "failed", label: t("turnStatusFailed"), tone: "is-danger" });
  }
  if (turn.isPartialUsage) {
    tags.push({ key: "partial", label: t("sessionPartial") });
  }
  if (turn.hasSubagents) {
    tags.push({ key: "subagents", label: t("turnSubagents") });
  }
  if (isTextEstimated || turn.isSpeedEstimated) {
    tags.push({ key: "estimated", label: t("turnEstimated") });
  }

  const modelTitle = formatTurnModels(turn, engine, t("turnStatsTitle"));
  const fullModelTitle = turn.models?.length
    ? turn.models.join(", ")
    : turn.rawModel || turn.model || modelTitle;
  const summaryText = inlineParts.map((p) => p.text).join(" · ");

  return (
    <>
      <span className="t3p-turn-stats-sep" aria-hidden="true" {...IGNORE_ATTRS}>
        ·
      </span>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className={`t3p-turn-stats-btn t3p-mono${turn.isRunning ? " is-live" : ""}`}
            title={t("turnStatsTooltip")}
            aria-label={`${t("turnStatsAria")}: ${summaryText}`}
            onClick={stopPropagation}
            {...IGNORE_ATTRS}
          >
            {inlineParts.map((part, idx) => (
              <Fragment key={part.key}>
                {idx > 0 && (
                  <span className="t3p-turn-stats-dot" aria-hidden="true">
                    ·
                  </span>
                )}
                <span className={part.isSpeed ? "t3p-turn-stats-speed" : undefined}>
                  {part.text}
                </span>
              </Fragment>
            ))}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className="t3p-popover t3p-turn-pop"
            onOpenAutoFocus={(e) => e.preventDefault()}
            onClick={stopPropagation}
            onPointerDown={stopPropagation}
            {...IGNORE_ATTRS}
          >
            <div className="t3p-popover-header">
              <div className="t3p-turn-pop-head">
                <span className="t3p-turn-pop-model" title={fullModelTitle}>
                  {modelTitle}
                </span>
                {tags.length > 0 && (
                  <div className="t3p-turn-pop-tags">
                    {tags.map((tag) => (
                      <span
                        key={tag.key}
                        className={`t3p-pill-tag${tag.tone ? ` ${tag.tone}` : ""}`}
                      >
                        {tag.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {timingRows.length > 0 && (
              <div className="t3p-popover-section">
                <div className="t3p-turn-pop-grid">
                  {timingRows.map((row) => (
                    <div key={row.label} className="t3p-turn-pop-row">
                      <span className="t3p-turn-pop-label">{row.label}</span>
                      <span
                        className={`t3p-turn-pop-value t3p-mono${row.emphasis ? " is-strong" : ""}`}
                      >
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {tokenRows.length > 0 && (
              <div className="t3p-popover-section">
                <div className="t3p-turn-pop-grid">
                  {tokenRows.map((row) => (
                    <div key={row.label} className="t3p-turn-pop-row">
                      <span className="t3p-turn-pop-label">{row.label}</span>
                      <span
                        className={`t3p-turn-pop-value t3p-mono${row.emphasis ? " is-strong" : ""}`}
                      >
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {(isTextEstimated || turn.isSpeedEstimated) && (
              <div className="t3p-popover-footer">
                <span className="t3p-shortcut-note">
                  {t(isTextEstimated ? "turnEstimatedNote" : "turnSpeedEstimatedNote")}
                </span>
              </div>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
});
