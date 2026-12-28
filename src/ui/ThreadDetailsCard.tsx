import { h } from "preact";
import { useMemo } from "preact/hooks";
import type { ThreadSummary } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import { EcgIcon, Icon } from "./EcgIcon.tsx";
import { RollingNumber } from "./RollingNumber.tsx";
import { contextDisplay, formatCacheRate, separated, SessionDetails } from "./SessionDetails.tsx";
import { box, buttonStyle, Panel, Settings } from "./SettingsPopover.tsx";
import { TpsCurveChart } from "./TpsCurveChart.tsx";
import { HudTools } from "./HudTools.tsx";

type Props = Hud & { summary: ThreadSummary; inline: boolean };
function RecentCache({ turns, t }: { turns: ThreadSummary["recentCompletedTurns"]; t: Hud["t"] }) {
  if (turns.length < 2 || !turns.some((turn) => turn.cacheHitRate !== null)) return null;
  const bars = turns.map(({ turnId, cacheHitRate, model, isPartialUsage }) => {
    const rate = cacheHitRate === null ? "—" : `${formatCacheRate(cacheHitRate)}%`;
    const label = isPartialUsage ? `${model} · ${t("sessionPartial")}` : model;
    const style = { width: `${(cacheHitRate ?? 0) * 100}%` };
    const fill = h("div", { class: "h-full rounded-full bg-foreground", style });
    const track = box("t3p-cache-track rounded-full bg-muted", fill);
    return h("li", { key: turnId, title: label }, track, rate);
  });
  const title = t("recentCache", { count: turns.length });
  const list = h(
    "ol",
    { class: "t3p-cache-trend flex gap-2 font-mono", "aria-label": title },
    bars,
  );
  return box("border-t border-border pt-2", h("strong", null, title), list);
}

export function ThreadDetailsCard({ summary: data, inline, ...hud }: Props) {
  const { currentTurn, session, threadId, recentCompletedTurns } = data;
  const { host, engine, t } = hud;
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
    () => h(RecentCache, { turns: recentCompletedTurns, t }),
    [recentCompletedTurns, t],
  );
  if (!inline) return card();

  const { pct, color, remaining } = contextDisplay(session, engine, t);
  const amount = pct === null ? "—" : `${pct}%`;
  const title = [t("sessionOverview"), `${t("sessionContext")} ${amount}`, remaining]
    .filter(Boolean)
    .join(" · ");
  const style = { "--used": `${pct ?? 0}%`, "--tone": color };
  const ring = h("span", { class: "t3p-context-ring", style, "aria-hidden": true });
  const cls = `${buttonStyle} t3p-overview inline-flex items-center justify-center gap-1 h-6 font-mono`;
  const overview = h(
    Panel,
    { class: cls, title, "aria-label": title, content: card },
    ring,
    h("span", { class: "t3p-percent" }, amount),
  );
  const badge = h(Settings, { ...hud, inline }, icon, live && speed ? `${speed} tok/s` : "-");
  return h("span", { class: "inline-flex items-center" }, badge, overview);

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
      recent,
      h(HudTools, { ...hud, threadId, limits: host.getShowLimits() }),
    );
  }
}
