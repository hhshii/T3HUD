import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { TokenOptions } from "../core/preferences.ts";
import type { TranslatorFn } from "../core/types.ts";
import {
  formatDuration,
  formatTps,
  formatTokens,
  formatTtft,
  type ThreadSummary,
  type TurnMetrics,
} from "../core/tps-engine.ts";
import type { MessageKey } from "./i18n.ts";
import "./token-stats.css";

type Props = { t: TranslatorFn<MessageKey>; units: TokenOptions["units"] };
const exact = new Intl.NumberFormat("en-US").format;
function count(n: number, units: Props["units"]) {
  if (units === "compact") return formatTokens(n);
  if (units === "chinese" && n >= 10000) {
    const large = n >= 100000000;
    return (n / (large ? 100000000 : 10000)).toFixed(1) + (large ? "亿" : "万");
  }
  return exact(n);
}
export const formatCacheRate = (r: number) =>
  Math.min(r < 1 ? 99.9 : 100, Math.max(0, Math.round(r * 1000) / 10)).toFixed(1);
const speed = (turn: TurnMetrics) => {
  if (turn.ttftPending || turn.displayTps <= 0) return "";
  return (
    (turn.isSpeedEstimated || turn.isEstimated ? "~" : "") + formatTps(turn.displayTps) + " tok/s"
  );
};

let sequence = 0;
function Panel({
  title,
  children,
  content,
}: {
  title: string;
  children: ComponentChildren;
  content: () => ComponentChildren;
}) {
  const [id] = useState(() => "t3p-stats-" + ++sequence);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        class="t3p-token-button"
        aria-haspopup="dialog"
        title={title}
        popovertarget={id}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </button>
      <div
        class="t3p-token-popover"
        id={id}
        role="dialog"
        aria-label={title}
        popover="auto"
        onClick={(event) => event.stopPropagation()}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        {open && content()}
      </div>
    </>
  );
}

function turnLabel(turn: TurnMetrics, t: Props["t"]) {
  if (turn.waitingOnTool) return t("toolWait");
  if (turn.ttftPending) return t("waitingFirstToken") + " " + formatTtft(turn.liveTtftMs);
  return speed(turn) || t(turn.isRunning ? "turnStatusRunning" : "emptyState");
}
function tools(t: Props["t"], count: number) {
  return count === 1 ? t("oneTool") : t("sessionTools", { tools: count });
}
function TurnDetails({ turn, t }: { turn: TurnMetrics; t: Props["t"] }) {
  const fields: [MessageKey, string | null][] = [
    ["turnSpeed", speed(turn)],
    [
      "turnEndToEndSpeed",
      turn.genTps > 0 && turn.decodeTps > 0 ? formatTps(turn.genTps) + " tok/s" : null,
    ],
    ["turnTtft", formatTtft(turn.ttftMs)],
    ["turnDuration", formatDuration(turn.wallMs)],
    ["turnDecodeDuration", turn.decodeMs === null ? null : formatDuration(turn.decodeMs)],
    [
      "turnToolWait",
      turn.toolUses ? tools(t, turn.toolUses) + " · " + formatDuration(turn.toolWaitMs) : null,
    ],
    ["turnTotalTokens", exact(turn.totalTokens)],
    ["turnInputTokens", turn.inputTokens === null ? null : exact(turn.inputTokens)],
    ["turnOutputTokens", exact(turn.outputTokens)],
    ["turnReasoningTokens", turn.reasoningTokens ? exact(turn.reasoningTokens) : null],
    [
      "turnCacheRead",
      turn.cachedInputTokens === null
        ? null
        : exact(turn.cachedInputTokens) +
          (turn.cacheHitRate === null ? "" : " · " + formatCacheRate(turn.cacheHitRate) + "%"),
    ],
    ["turnCacheWrite", turn.cacheCreationTokens ? exact(turn.cacheCreationTokens) : null],
    ["turnOtherTokens", turn.otherTokens ? exact(turn.otherTokens) : null],
  ];
  const status = turn.isRunning
    ? t("turnStatusRunning")
    : ["interrupted", "cancelled"].includes(turn.status)
      ? t("turnStatusInterrupted")
      : ["failed", "error"].includes(turn.status)
        ? t("turnStatusFailed")
        : "";
  return (
    <>
      <strong>{turn.models.join(" · ") || t("turnStatsTitle")}</strong>
      <small>
        {[
          status,
          turn.isPartialUsage && t("sessionPartial"),
          turn.isEstimated && t("turnEstimated"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      <dl>
        {fields.map(
          ([k, v]) =>
            v && (
              <>
                <dt>{t(k)}</dt>
                <dd>{v}</dd>
              </>
            ),
        )}
      </dl>
      {turn.tokenSource === "textDeltaEstimate" && <small>{t("turnEstimatedNote")}</small>}
      {turn.isSpeedEstimated && turn.decodeTps > 0 && <small>{t("turnSpeedEstimatedNote")}</small>}
    </>
  );
}

export function TurnStatsBar({ turn, t, units }: Props & { turn: TurnMetrics }) {
  if (!turn.totalTokens && !turn.toolUses && turn.ttftMs === null) return null;
  const input = turn.inputTokens === null ? "" : "↑" + count(turn.inputTokens, units);
  const output = turn.outputTokens
    ? "↓" + (turn.tokenSource === "textDeltaEstimate" ? "~" : "") + count(turn.outputTokens, units)
    : "";
  const rest = [
    turn.ttftMs !== null && "TTFT " + formatTtft(turn.ttftMs),
    [input, output].filter(Boolean).join(" "),
    turn.cacheHitRate !== null && t("turnCacheShort", { rate: formatCacheRate(turn.cacheHitRate) }),
    turn.wallMs >= 100 && formatDuration(turn.wallMs),
  ]
    .filter(Boolean)
    .join(" · ");
  const rate = speed(turn);
  return (
    <Panel title={t("turnStatsAria")} content={() => <TurnDetails t={t} turn={turn} />}>
      {rate && <span class={turn.isRunning ? "t3p-live" : ""}>{rate}</span>}
      {rate && rest && " · "}
      {rest}
    </Panel>
  );
}

function SessionDetails({ summary, t, units }: Props & { summary: ThreadSummary }) {
  const { session: s, currentTurn: turn } = summary;
  const format = (n: number) => count(n, units);
  const budget = s.contextBudget;
  const used = s.contextUsedTokens;
  const activity = [
    s.toolUses ? tools(t, s.toolUses) : "",
    s.durationMs ? formatDuration(s.durationMs) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const context =
    used === null
      ? null
      : [
          format(used) + (s.contextMaxTokens ? " / " + format(s.contextMaxTokens) : ""),
          s.contextUsedPercent !== null && Math.round(s.contextUsedPercent) + "%",
        ]
          .filter(Boolean)
          .join(" · ");
  const tokens = [
    t("sessionInput", { tokens: format(s.inputTokens) }),
    t("sessionOutput", { tokens: format(s.outputTokens) }),
    s.reasoningTokens > 0 && t("sessionReasoning", { tokens: format(s.reasoningTokens) }),
    s.otherTokens > 0 && t("sessionOther", { tokens: format(s.otherTokens) }),
  ]
    .filter(Boolean)
    .join(" · ");
  const cache = [
    s.cacheHitRate !== null && t("sessionCached", { rate: formatCacheRate(s.cacheHitRate) }),
    s.cachedInputTokens > 0 && t("sessionCacheRead", { tokens: format(s.cachedInputTokens) }),
    s.cacheCreationTokens > 0 && t("sessionCacheWrite", { tokens: format(s.cacheCreationTokens) }),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section class="t3p-token-summary" aria-label={t("tokenStats")}>
      {turn && (
        <>
          <header>
            <strong class={turn.isRunning ? "t3p-live" : ""}>{turnLabel(turn, t)}</strong>
            <small>{t(turn.isRunning ? "turnStatusRunning" : "lastTurn")}</small>
          </header>
          <small>
            {[
              turn.ttftMs !== null && t("firstTokenLabel", { ttft: formatTtft(turn.ttftMs) }),
              t("outputLabel", { tokens: format(turn.outputTokens) }),
              turn.wallMs >= 100 && formatDuration(turn.wallMs),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </>
      )}
      <div class="t3p-session-title">
        <strong>{t("sessionTitle")}</strong>
        <small>
          {[
            s.turns === 1 ? t("oneTurn") : t("sessionTurns", { turns: s.turns }),
            s.isPartial && t("sessionPartial"),
            s.estimated && t("turnEstimated"),
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </div>
      <dl>
        <dt>{t("sessionTokens")}</dt>
        <dd title={exact(s.totalTokens)}>
          <strong>
            {s.estimated ? "~" : ""}
            {t("sessionTotal", { tokens: format(s.totalTokens) })}
          </strong>
          <small>{tokens}</small>
        </dd>
        {cache && (
          <>
            <dt>{t("sessionCache")}</dt>
            <dd>{cache}</dd>
          </>
        )}
        {activity && (
          <>
            <dt>{t("sessionActivity")}</dt>
            <dd>{activity}</dd>
          </>
        )}
        {context && (
          <>
            <dt>{t("sessionContext")}</dt>
            <dd>
              {context}
              {budget && (
                <small>
                  {t(budget.compactFirst ? "untilCompact" : "windowRemaining", {
                    tokens: format(budget.remaining),
                  })}
                </small>
              )}
            </dd>
          </>
        )}
      </dl>
      {s.isPartial && <small>{t("partialTokens")}</small>}
    </section>
  );
}

export function TokenStats({
  inline,
  ...props
}: Props & { summary: ThreadSummary; inline: boolean }) {
  const { summary, t } = props;
  const turn = summary.currentTurn;
  if (
    !turn &&
    !summary.session.turns &&
    !summary.session.totalTokens &&
    summary.session.contextUsedTokens === null
  )
    return null;
  if (!inline) return <SessionDetails {...props} />;
  const current = turn ? turnLabel(turn, t) : "";
  return (
    <Panel title={t("sessionOverview")} content={() => <SessionDetails {...props} />}>
      <span class={turn?.isRunning ? "t3p-live" : ""}>{current || t("sessionTokens")}</span>
      {!!summary.session.totalTokens && (
        <span class="t3p-token-total">
          {" "}
          · {summary.session.estimated ? "~" : ""}
          {count(summary.session.totalTokens, props.units)} tok
          {summary.session.isPartial ? "*" : ""}
        </span>
      )}
    </Panel>
  );
}
