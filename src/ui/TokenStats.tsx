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
import { openSettings } from "./settings-navigation.ts";
import { ChartIcon, EcgIcon, SettingsIcon } from "./EcgIcon.tsx";
import { RollingNumber } from "./RollingNumber.tsx";
import { TpsCurveChart } from "./TpsCurveChart.tsx";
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
const speed = (turn: TurnMetrics, units = true) => {
  if (turn.ttftPending || turn.displayTps <= 0) return "";
  return (
    (turn.isSpeedEstimated || turn.isEstimated ? "~" : "") +
    formatTps(turn.displayTps) +
    (units ? " tok/s" : "")
  );
};

let sequence = 0;
function Panel({
  title,
  children,
  content,
  className = "",
  label = title,
}: {
  title: string;
  className?: string;
  label?: string;
  children: ComponentChildren;
  content: () => ComponentChildren;
}) {
  const [id] = useState(() => "t3p-stats-" + ++sequence);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        class={"t3p-token-button " + className}
        aria-label={label}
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
        aria-label={label}
        popover="auto"
        onClick={(event) => event.stopPropagation()}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        {open && content()}
      </div>
    </>
  );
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
    [
      "turnOutputTokens",
      (turn.tokenSource === "textDeltaEstimate" ? "~" : "") + exact(turn.outputTokens),
    ],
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
          turn.hasSubagents && t("turnSubagents"),
          (turn.isEstimated || turn.isSpeedEstimated) && t("turnEstimated"),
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
    <Panel
      title={t("turnStatsTooltip")}
      label={[t("turnStatsAria"), rate, rest].filter(Boolean).join(" · ")}
      content={() => <TurnDetails t={t} turn={turn} />}
    >
      {rate && <span class={turn.isRunning ? "t3p-live" : ""}>{rate}</span>}
      {rate && rest && " · "}
      {rest}
    </Panel>
  );
}

type SummaryProps = {
  t: Props["t"];
  options: TokenOptions;
  summary: ThreadSummary;
  toggleChart: () => void;
};

function settings(event: MouseEvent) {
  event.stopPropagation();
  openSettings();
}

function Speed({ turn, inline, t }: { turn: TurnMetrics | null; inline: boolean; t: Props["t"] }) {
  const live = !!turn?.isRunning;
  const waiting = turn?.waitingOnTool;
  const ready = turn && !turn.ttftPending && turn.displayTps > 0;
  const state = waiting ? "tool" : live && ready ? "live" : "idle";
  const estimate = turn?.isEstimated || turn?.isSpeedEstimated;
  return (
    <span class="t3p-speed" key={turn?.turnId}>
      <EcgIcon state={state} size={inline ? 13 : 14} />
      {ready ? (
        <>
          <strong>
            {estimate && "~"}
            <RollingNumber live={live} value={turn.displayTps} text={formatTps(turn.displayTps)} />
          </strong>{" "}
          tok/s
        </>
      ) : waiting ? (
        inline ? (
          formatDuration(turn.wallMs)
        ) : (
          t("toolWait")
        )
      ) : turn?.ttftPending ? (
        <>
          <span class="t3p-wait">{t("waitingFirstToken")}</span>
          {formatTtft(turn.liveTtftMs)}
        </>
      ) : inline ? (
        "—"
      ) : (
        t("emptyState")
      )}
    </span>
  );
}

function contextDisplay({ summary: { session }, options, t }: SummaryProps) {
  const { contextBudget: budget, contextUsedPercent } = session;
  const percent = contextUsedPercent === null ? null : Math.round(contextUsedPercent);
  const fraction = budget ? budget.remaining / budget.limit : 1;
  const color = !budget
    ? "currentColor"
    : fraction <= 0.1
      ? "#ef4444"
      : fraction <= 0.2
        ? "#f59e0b"
        : "var(--t3p-tps-accent)";
  const remaining =
    budget &&
    t(budget.compactFirst ? "untilCompact" : "windowRemaining", {
      tokens: count(budget.remaining, options.units),
    });
  return { percent, color, remaining };
}

function RecentTurns({ summary: { recentCompletedTurns: turns }, t }: SummaryProps) {
  if (turns.length < 2) return null;
  const hasCache = turns.some((turn) => turn.cacheHitRate !== null);
  const title = hasCache ? t("recentCache", { count: turns.length }) : t("turnSpeed") + " · tok/s";
  return (
    <section class="t3p-recent">
      <strong>{title}</strong>
      <ol class="t3p-cache-trend" aria-label={title}>
        {turns.map((turn) => {
          const rate = turn.cacheHitRate;
          const label = [
            turn.model,
            speed(turn),
            turn.ttftMs !== null && t("firstTokenLabel", { ttft: formatTtft(turn.ttftMs) }),
            turn.isPartialUsage && t("sessionPartial"),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={turn.turnId} title={label}>
              {hasCache ? (
                <>
                  <div class="t3p-cache-track" aria-hidden="true">
                    <div style={{ width: (rate ?? 0) * 100 + "%" }} />
                  </div>
                  {rate === null ? "—" : formatCacheRate(rate) + "%"}
                </>
              ) : (
                speed(turn, false) || "—"
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SessionDetails(props: SummaryProps & { inline: boolean }) {
  const { summary, t, options, inline } = props;
  const { session: s, currentTurn: turn } = summary;
  const live = !!turn?.isRunning;
  const format = (n: number) => count(n, options.units);
  const { percent, color, remaining } = contextDisplay(props);
  const used = s.contextUsedTokens,
    max = s.contextMaxTokens;
  const threshold = s.contextBudget?.compactFirst ? s.contextBudget.limit : null;
  const tick = threshold && max && threshold < max ? (100 * threshold) / max : null;
  const roll = (value: number, key?: MessageKey, text = format(value)) => (
    <RollingNumber value={value} text={text} template={key && t(key)} live={live} />
  );
  const parts = (...values: ComponentChildren[]) =>
    values.filter(Boolean).map((part, index) => (
      <>
        {index > 0 && " · "}
        {part}
      </>
    ));
  const cache = parts(
    s.cacheHitRate !== null &&
      roll(s.cacheHitRate, "sessionCached", formatCacheRate(s.cacheHitRate)),
    s.cachedInputTokens > 0 && roll(s.cachedInputTokens, "sessionCacheRead"),
    s.cacheCreationTokens > 0 && roll(s.cacheCreationTokens, "sessionCacheWrite"),
  );
  const activity = parts(
    s.toolUses && tools(t, s.toolUses),
    s.durationMs && formatDuration(s.durationMs),
  );
  const hasSession = s.turns || s.totalTokens || used !== null || activity.length;
  return (
    <section class="t3p-token-summary" aria-label={t("tokenStats")}>
      <header>
        <Speed t={t} inline={false} turn={turn} />
        <span class="t3p-chart-actions">
          <button
            type="button"
            class="t3p-token-button t3p-chart-toggle"
            title={t("chartToggle")}
            aria-label={t("chartToggle")}
            aria-pressed={options.chart}
            onClick={(event) => {
              event.stopPropagation();
              props.toggleChart();
            }}
          >
            <ChartIcon />
          </button>
          {!inline && (
            <button
              type="button"
              class="t3p-token-button t3p-settings"
              title={t("settings")}
              aria-label={t("settings")}
              onClick={settings}
            >
              <SettingsIcon />
            </button>
          )}
        </span>
      </header>
      {turn && (
        <small class="t3p-caption" key={turn.turnId}>
          {parts(
            !live && t("lastTurn"),
            turn.waitingOnTool && turn.displayTps > 0 && t("toolWait"),
            turn.ttftMs !== null && t("firstTokenLabel", { ttft: formatTtft(turn.ttftMs) }),
            turn.outputTokens > 0 && roll(turn.outputTokens, "outputLabel"),
            turn.wallMs >= 100 && formatDuration(turn.wallMs),
          )}
        </small>
      )}
      {options.chart && turn && (live || turn.tpsSeries.length > 0 || turn.displayTps > 0) && (
        <TpsCurveChart key={turn.turnId} turn={turn} label={t("chartToggle")} />
      )}
      {!!hasSession && (
        <>
          <div class="t3p-session-title">
            <strong>{t("sessionTitle")}</strong>
            <small>
              {parts(
                s.turns === 1 ? t("oneTurn") : t("sessionTurns", { turns: s.turns }),
                s.isPartial && t("sessionPartial"),
                s.estimated && t("turnEstimated"),
              )}
            </small>
          </div>
          <dl>
            {used !== null && (
              <>
                <dt>{t("sessionContext")}</dt>
                <dd
                  title={
                    threshold ? t("sessionAutoCompact", { tokens: exact(threshold) }) : undefined
                  }
                >
                  {roll(used)}
                  {!!max && <> / {roll(max)}</>}
                  {percent !== null && (
                    <>
                      {" · "}
                      {roll(percent, undefined, percent + "%")}
                      <div
                        class="t3p-context-track"
                        role="progressbar"
                        aria-label={t("sessionContext")}
                        aria-valuenow={percent}
                      >
                        <div style={{ width: percent + "%", background: color }} />
                        {tick !== null && <i style={{ left: tick + "%" }} />}
                      </div>
                    </>
                  )}
                  {remaining && <small>{remaining}</small>}
                </dd>
              </>
            )}
            <dt>{t("sessionTokens")}</dt>
            <dd title={exact(s.totalTokens)}>
              <strong>
                {s.estimated && "~"}
                {roll(s.totalTokens, "sessionTotal")}
              </strong>
              <small>
                {parts(
                  roll(s.inputTokens, "sessionInput"),
                  roll(s.outputTokens, "sessionOutput"),
                  s.reasoningTokens > 0 && roll(s.reasoningTokens, "sessionReasoning"),
                  s.otherTokens > 0 && roll(s.otherTokens, "sessionOther"),
                )}
              </small>
            </dd>
            {!!cache.length && (
              <>
                <dt>{t("sessionCache")}</dt>
                <dd>{cache}</dd>
              </>
            )}
            {!!activity.length && (
              <>
                <dt>{t("sessionActivity")}</dt>
                <dd>{activity}</dd>
              </>
            )}
          </dl>
          {s.isPartial && <small>{t("partialTokens")}</small>}
          {options.trend && <RecentTurns {...props} />}
        </>
      )}
    </section>
  );
}

export function TokenStats(props: SummaryProps & { inline: boolean }) {
  const { summary, options, t, inline } = props;
  const { currentTurn: turn, session } = summary;
  if (!turn && !session.turns && !session.totalTokens && session.contextUsedTokens === null)
    return null;
  if (!inline) return <SessionDetails {...props} />;
  const { percent, color, remaining } = contextDisplay(props);
  const amount = percent === null ? "—" : percent + "%";
  const title = [t("sessionOverview"), t("sessionContext") + " " + amount, remaining]
    .filter(Boolean)
    .join(" · ");
  const hint = [
    !turn?.isRunning && turn && t("lastTurn"),
    turn?.waitingOnTool && t("toolWait"),
    t("inlineTooltip"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      {options.speed && (
        <button
          class="t3p-token-button t3p-inline-badge"
          type="button"
          title={hint}
          aria-label={[turn && speed(turn), hint].filter(Boolean).join(" · ")}
          onClick={settings}
        >
          <Speed t={t} inline turn={turn} />
        </button>
      )}
      {options.context !== "off" && (
        <Panel title={title} className="t3p-overview" content={() => <SessionDetails {...props} />}>
          <span
            class="t3p-context-ring"
            aria-hidden="true"
            style={{
              "--used": (percent ?? 0) + "%",
              "--tone": options.context === "muted" ? "currentColor" : color,
            }}
          />
          {options.context !== "icon" && <span class="t3p-percent">{amount}</span>}
        </Panel>
      )}
    </>
  );
}
