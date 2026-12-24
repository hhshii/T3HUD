import { Fragment, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import type { SessionMetrics, TpsEngineApi, TurnMetrics } from "../core/types.ts";
import { EcgIcon, type EcgState } from "./EcgIcon.tsx";
import { RollingNumber, renderAnimatedTemplate } from "./RollingNumber.tsx";
import { SettingsPopover, type SettingsSharedProps } from "./SettingsPopover.tsx";
import { hasSessionDetails, SessionDetails } from "./SessionDetails.tsx";
import { TpsCurveChart } from "./TpsCurveChart.tsx";

export interface ThreadDetailsCardProps extends SettingsSharedProps {
  threadId?: string | null;
  turn: TurnMetrics | null;
  fallbackTurn?: TurnMetrics | null;
  session: SessionMetrics | null;
  settingsOpen: boolean;
  onSettingsOpenChange: (open: boolean) => void;
  engine: TpsEngineApi;
}

export function ThreadDetailsCard(props: ThreadDetailsCardProps) {
  const { threadId = null, turn, fallbackTurn = null, session } = props;
  const { settingsOpen, onSettingsOpenChange, engine, ...settings } = props;
  const { t } = settings;
  const { formatTps, formatTtft, formatTokens } = engine;
  const hasCurrent = Boolean(turn && (turn.isRunning || turn.displayTps > 0));
  const a = hasCurrent ? turn : (fallbackTurn ?? turn);
  const fb = !hasCurrent && fallbackTurn && a === fallbackTurn ? fallbackTurn : null;
  const cross = Boolean(fb && threadId && fb.threadId !== threadId);
  const [running, wait, pend] = [!!a?.isRunning, !!a?.waitingOnTool, !!a?.ttftPending];
  const series = a?.tpsSeries ?? [];
  // Settled speeds carry the same "~" as the per-turn stats; live ones are always provisional.
  const mark = a && !running && a.isSpeedEstimated ? "~" : "";
  const display = a && !pend && a.displayTps > 0 ? `${mark}${formatTps(a.displayTps)}` : null;
  const showElapsed = Boolean(running && a && display === null);
  const state: EcgState = wait ? "tool" : running && display !== null ? "live" : "idle";
  const ttft = a && !pend && !showElapsed && a.liveTtftMs !== null;
  const out = a && a.outputTokens > 0;
  const liveThrottleMs = running ? 1000 : 0;
  const subParts: Array<ReactNode | false | null | undefined> = [
    cross && a?.model,
    ttft && t("firstTokenLabel", { ttft: formatTtft(a.liveTtftMs) }),
    out &&
      renderAnimatedTemplate(t("outputLabel"), {
        tokens: (
          <RollingNumber
            text={formatTokens(a.outputTokens)}
            numericValue={a.outputTokens}
            resetKey={threadId}
            throttleMs={liveThrottleMs}
          />
        ),
      }),
  ];
  const validSubParts = subParts.filter((x): x is ReactNode => Boolean(x));
  const sub = validSubParts.length
    ? validSubParts.map((part, idx) => (
        <Fragment key={idx}>
          {idx > 0 && " · "}
          {part}
        </Fragment>
      ))
    : null;
  const empty = !series.length && !showElapsed && !hasSessionDetails(session);
  const pendingTxt = a ? formatTtft(wait ? a.wallMs : (a.liveTtftMs ?? a.wallMs)) : "";
  const metric =
    display !== null ? (
      <>
        <span className="t3p-speed-value">
          <RollingNumber
            text={display}
            numericValue={a?.displayTps}
            resetKey={threadId}
            throttleMs={liveThrottleMs}
          />
        </span>
        <span className="t3p-speed-unit">tok/s</span>
      </>
    ) : showElapsed && a ? (
      <>
        <span className="t3p-speed-pending">{pendingTxt}</span>
        {!wait && <span className="t3p-speed-unit">{t("waitingFirstToken")}</span>}
      </>
    ) : (
      <>
        <span className="t3p-speed-idle">{t("title")}</span>
        <span className="t3p-speed-unit">{t("emptyState")}</span>
      </>
    );
  const trigger = (
    <button type="button" className="t3p-icon-btn" aria-label={t("settings")} title={t("settings")}>
      <Settings2 className="t3p-icon-sm" />
    </button>
  );
  const pop = { open: settingsOpen, onOpenChange: onSettingsOpenChange, formatTps, formatTtft };
  const grpCls = `t3p-speed-group${display !== null || showElapsed ? " t3p-mono" : ""}`;
  const chart = {
    series,
    toolSpans: a?.toolSpans ?? [],
    peakTps: a?.peakTps ?? 0,
    isRunning: running,
    waitingOnTool: wait,
    elapsedSec: a ? a.wallMs / 1000 : 0,
    formatTps,
  };
  return (
    <section className={`t3p-card${empty ? " is-empty" : ""}`} aria-label={t("title")}>
      <div className={`t3p-card-head${!sub ? " is-single-row" : ""}`}>
        <div className="t3p-card-head-left">
          <div className="t3p-card-metric">
            <EcgIcon state={state} size={14} />
            <span className={grpCls}>{metric}</span>
          </div>
          {sub && <div className="t3p-card-sub t3p-mono">{sub}</div>}
        </div>
        <div className="t3p-card-actions">
          <SettingsPopover {...settings} {...pop} side="top" align="end" trigger={trigger} />
        </div>
      </div>
      {series.length > 0 && <TpsCurveChart {...chart} />}
      <SessionDetails
        session={session}
        threadId={threadId}
        isRunning={running}
        t={t}
        engine={engine}
      />
    </section>
  );
}
