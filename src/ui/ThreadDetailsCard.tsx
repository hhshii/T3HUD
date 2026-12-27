import { h } from "preact";
import { useMemo } from "preact/hooks";
import type { ThreadSummary } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import { EcgIcon, Icon } from "./EcgIcon.tsx";
import { RollingNumber } from "./RollingNumber.tsx";
import { separated, SessionDetails } from "./SessionDetails.tsx";
import { box, Settings } from "./SettingsPopover.tsx";
import { TpsCurveChart } from "./TpsCurveChart.tsx";

type Props = Hud & { summary: ThreadSummary };
export function ThreadDetailsCard({ summary: { currentTurn, session, threadId }, ...hud }: Props) {
  const { store, host, engine, t } = hud;
  const { formatTps, formatTtft, formatTokens } = engine;
  const inline = host.getHudMode() === "model-inline";
  const idle = !currentTurn?.isRunning && !currentTurn?.displayTps;
  const turn =
    idle && !inline ? (store.getLatestHistoryTurn(threadId) ?? currentTurn) : currentTurn;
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
  if (inline) return h(Settings, hud, icon, live && speed ? `${speed} tok/s` : "-");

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
    threadId && turn && turn.threadId !== threadId && turn.model,
    !pending && turn?.ttftMs != null && t("firstTokenLabel", { ttft: formatTtft(turn.ttftMs) }),
    out,
  );
  const style = { fontSize: speed ? "19px" : "14px" };
  const metric = h("strong", { class: "text-foreground tracking-tight", style }, value);
  const main = box("flex items-center gap-1.5 whitespace-nowrap font-mono", icon, metric, unit);
  const sub = box("t3p-sub pl-5 font-mono truncate", captions);
  const summary = h("div", { key: turn?.turnId, class: "min-w-0" }, main, sub);
  const settings = h(Settings, hud, h(Icon, { name: "settings", size: 14 }));
  const head = box("flex justify-between gap-2", summary, settings);
  const chart = !!turn?.tpsSeries.length && h(TpsCurveChart, { turn, formatTps });
  const sec = {
    class: "t3p-card flex flex-col gap-2 px-3.5 py-2.5 text-muted-foreground",
    "aria-label": t("title"),
  };
  return h("section", sec, head, chart, details);
}
