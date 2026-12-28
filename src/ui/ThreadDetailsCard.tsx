import { h } from "preact";
import { useMemo } from "preact/hooks";
import type { ThreadSummary } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import { EcgIcon, Icon } from "./EcgIcon.tsx";
import { RollingNumber } from "./RollingNumber.tsx";
import { contextDisplay, formatCacheRate, separated, SessionDetails } from "./SessionDetails.tsx";
import { box, buttonStyle, Panel, Settings } from "./SettingsPopover.tsx";
import { TpsCurveChart } from "./TpsCurveChart.tsx";
import { ComposerQuota, HudTools } from "./HudTools.tsx";
import { TaskOverview } from "./TaskOverview.tsx";

type Props = Hud & { summary: ThreadSummary; inline: boolean };
function RecentTrend({
  turns,
  t,
  engine,
}: {
  turns: ThreadSummary["recentCompletedTurns"];
  t: Hud["t"];
  engine: Hud["engine"];
}) {
  if (turns.length < 2) return null;
  const speed = turns.map((turn) => turn.displayTps || null);
  const peak = Math.max(1, ...speed.map((value) => value ?? 0));
  const rates = turns.map((turn) => turn.cacheHitRate);
  const line = (series: (number | null)[], max: number) => {
    let connected = false;
    return series
      .map((value, i) => {
        const cmd = connected ? "L" : "M";
        connected = value !== null;
        return value === null
          ? ""
          : cmd + (10 + (180 * i) / (series.length - 1)) + " " + (34 - (30 * value) / max);
      })
      .join(" ");
  };
  return (
    <section class="t3p-trend border-t border-border pt-2" aria-label={t("trend")}>
      <header>
        <span>tok/s</span>
        <span>{t("recentCache", { count: turns.length })}</span>
      </header>
      <svg viewBox="0 0 200 38" aria-hidden="true" preserveAspectRatio="none">
        <path d={line(speed, peak)} stroke="var(--t3p-accent)" />
        <path d={line(rates, 1)} stroke="currentColor" stroke-dasharray="3 3" />
      </svg>
      <ol>
        {turns.map((turn, i) => {
          const label = [
            turn.model,
            t("turnTtft") + " " + engine.formatTtft(turn.ttftMs),
            turn.isPartialUsage && t("sessionPartial"),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={turn.turnId} title={label}>
              <span>
                {turn.displayTps
                  ? (turn.isSpeedEstimated ? "~" : "") + engine.formatTps(turn.displayTps)
                  : "—"}
              </span>
              <span>{rates[i] === null ? "—" : formatCacheRate(rates[i]!) + "%"}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function ThreadDetailsCard({ summary: data, inline, ...hud }: Props) {
  const { currentTurn, session, threadId, recentCompletedTurns } = data;
  const { host, engine, t } = hud;
  const options = host.getOptions();
  const { formatTps, formatTtft, formatTokens } = engine;
  const turn = currentTurn;
  const live = !!turn?.isRunning;
  const wait = !!turn?.waitingOnTool;
  const mark = turn?.isSpeedEstimated && !live ? "~" : "";
  const speed =
    turn && !turn.ttftPending && turn.displayTps > 0 && mark + formatTps(turn.displayTps);
  const state = wait ? "tool" : live && speed ? "live" : "idle";
  const icon = h(EcgIcon, { state, size: inline ? 13 : 14 });
  const details = useMemo(
    () => h(SessionDetails, { session, live, engine, t }),
    [session, live, engine, t],
  );
  const recent = useMemo(
    () => h(RecentTrend, { turns: recentCompletedTurns, t, engine }),
    [recentCompletedTurns, t, engine],
  );
  if (!inline) return card();

  const { pct, color, remaining } = contextDisplay(session, engine, t);
  const amount = pct === null ? "—" : `${pct}%`;
  const title = [t("sessionOverview"), `${t("sessionContext")} ${amount}`, remaining]
    .filter(Boolean)
    .join(" · ");
  const style = {
    "--used": `${pct ?? 0}%`,
    "--tone": options.context === "muted" ? "currentColor" : color,
  };
  const ring = h("span", { class: "t3p-context-ring", style, "aria-hidden": true });
  const cls = `${buttonStyle} t3p-overview inline-flex items-center justify-center gap-1 h-6 font-mono`;
  const overview = h(
    Panel,
    {
      class: cls,
      title,
      "aria-label": title,
      content: card,
      style: options.context === "icon" ? { width: "24px" } : undefined,
    },
    ring,
    options.context !== "icon" && h("span", { class: "t3p-percent" }, amount),
  );
  const badge = h(Settings, { ...hud, inline }, icon, live && speed ? `${speed} tok/s` : "-");
  return (
    <span class="inline-flex items-center">
      {options.speed && badge}
      {options.context !== "off" && overview}
      {host.getShowLimits() && options.quotaMode !== "off" && (
        <ComposerQuota {...hud} threadId={threadId} limits={true} mode={options.quotaMode} />
      )}
    </span>
  );

  function card() {
    const pending = live && !speed;
    const unit = pending ? !wait && t("waitingFirstToken") : speed ? "tok/s" : t("emptyState");
    const value =
      speed && turn
        ? h(RollingNumber, { live, text: speed, value: turn.displayTps })
        : pending && turn
          ? formatTtft(turn.liveTtftMs ?? turn.wallMs)
          : t("title");
    const cnt = turn?.outputTokens;
    const out =
      cnt &&
      h(RollingNumber, { live, value: cnt, text: formatTokens(cnt), template: t("outputLabel") });
    const captions = separated(
      !live && speed && t("lastTurn"),
      !pending && turn?.ttftMs != null && t("firstTokenLabel", { ttft: formatTtft(turn.ttftMs) }),
      out,
    );
    const style = { fontSize: speed ? "19px" : "14px" };
    const metric = h("strong", { class: "text-foreground tracking-tight", style }, value);
    const main = box("flex items-center gap-1.5 whitespace-nowrap font-mono", icon, metric, unit);
    const sub = box("t3p-sub pl-5 font-mono truncate", captions);
    const summary = h("div", { key: turn?.turnId, class: "min-w-0" }, main, sub);
    const settings =
      !inline && h(Settings, { ...hud, inline }, h(Icon, { name: "settings", size: 14 }));
    const head = box("flex justify-between gap-2", summary, settings);
    const chart =
      host.getShowChart() && !!turn?.tpsSeries.length && h(TpsCurveChart, { turn, formatTps });
    const sec = {
      class: "t3p-card flex flex-col gap-2 px-3.5 py-2.5 text-muted-foreground",
      "aria-label": t("title"),
    };
    return h(
      "section",
      sec,
      head,
      chart,
      details,
      options.trend && recent,
      options.overview && h(TaskOverview, { ...hud, threadId, showOrb: options.orb }),
      h(HudTools, { ...hud, threadId, limits: host.getShowLimits() }),
    );
  }
}
