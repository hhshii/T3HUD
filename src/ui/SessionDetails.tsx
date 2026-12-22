import { Fragment, type ReactNode } from "react";
import type { SessionMetrics, TranslatorFn, TpsEngineApi } from "../core/types.ts";
import type { MessageKey } from "./i18n.ts";
import { RollingNumber, renderAnimatedTemplate } from "./RollingNumber.tsx";

export interface SessionDetailsProps {
  session: SessionMetrics | null;
  threadId?: string | null;
  isRunning?: boolean;
  t: TranslatorFn<MessageKey>;
  engine: TpsEngineApi;
}

const fmtCost = ({ amount, currency }: NonNullable<SessionMetrics["cost"]>) => {
  const v = amount.toFixed(amount > 0 && amount < 0.01 ? 4 : 2);
  return currency.toUpperCase() === "USD" ? `$${v}` : `${v} ${currency}`;
};
const joinNodes = (xs: Array<ReactNode | false | null | undefined>): ReactNode | undefined => {
  const items = xs.filter((x): x is ReactNode => Boolean(x));
  if (!items.length) return undefined;
  return items.map((item, idx) => (
    <Fragment key={idx}>
      {idx > 0 && " · "}
      {item}
    </Fragment>
  ));
};
const BAR_ARIA = { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100 };

export const formatCacheRate = (rate: number): string => {
  const pct = Math.max(0, Math.min(100, rate * 100));
  const rounded = Math.round(pct * 10) / 10;
  return (rate < 1 && rounded >= 100 ? 99.9 : rounded).toFixed(1);
};

export const hasSessionDetails = (s: SessionMetrics | null): boolean =>
  Boolean(
    s &&
    (s.contextUsedTokens !== null ||
      s.cost !== null ||
      (s.durationMs ?? 0) > 0 ||
      s.totalTokens + s.inputTokens + s.outputTokens + s.turns + (s.toolUses ?? 0) + s.otherTokens >
        0),
  );

export function SessionDetails({
  session: s,
  threadId = null,
  isRunning = false,
  t,
  engine,
}: SessionDetailsProps) {
  if (!s || !hasSessionDetails(s)) return null;
  const f = engine.formatTokens;
  const sessionThrottleMs = isRunning ? 1000 : 0;
  const roll = (text: string, numericValue?: number | null) => (
    <RollingNumber
      text={text}
      numericValue={numericValue}
      resetKey={threadId}
      throttleMs={sessionThrottleMs}
    />
  );
  const {
    contextUsedTokens: cu,
    contextMaxTokens: cm,
    contextAutoCompactTokens: ca,
    contextUsedPercent: cp,
  } = s;
  const pct = cp !== null ? Math.round(Math.max(0, Math.min(100, cp))) : null;
  const auto = cm !== null && ca !== null && ca > 0 && ca < cm ? (ca / cm) * 100 : null;
  const tone = pct === null ? "" : pct >= 90 ? " is-danger" : pct >= 80 ? " is-warn" : "";
  const tip = auto !== null && ca !== null ? t("sessionAutoCompact", { tokens: f(ca) }) : undefined;
  const barCls = `t3p-session-bar${tone}`;
  const barProps = {
    ...BAR_ARIA,
    "aria-valuenow": pct ?? 0,
    "aria-label": t("sessionContext"),
    title: tip,
  };
  const bar = cm !== null && pct !== null && (
    <div className={barCls} {...barProps}>
      <div className="t3p-session-bar-track">
        <span className="t3p-session-bar-fill" style={{ width: `${pct}%` }} />
      </div>
      {auto !== null && (
        <span className="t3p-session-bar-tick" style={{ left: `${auto}%` }} aria-hidden="true" />
      )}
    </div>
  );
  const rows: Array<{ label: string; main?: ReactNode; sub?: ReactNode; extra?: ReactNode }> = [];
  const add = (key: MessageKey, main?: ReactNode, sub?: ReactNode, extra?: ReactNode) =>
    rows.push({ label: t(key), main, sub, extra });
  if (cu !== null) {
    const val =
      cm !== null ? (
        <>
          {roll(f(cu), cu)} / {roll(f(cm), cm)}
        </>
      ) : (
        roll(f(cu), cu)
      );
    add(
      "sessionContext",
      pct !== null ? (
        <>
          {val} · {roll(`${pct}%`, pct)}
        </>
      ) : (
        val
      ),
      undefined,
      bar,
    );
  }
  if (s.totalTokens > 0 || s.inputTokens > 0 || s.outputTokens > 0) {
    const sub = joinNodes([
      s.inputTokens > 0 &&
        renderAnimatedTemplate(t("sessionInput"), {
          tokens: roll(f(s.inputTokens), s.inputTokens),
        }),
      s.outputTokens > 0 &&
        renderAnimatedTemplate(t("sessionOutput"), {
          tokens: roll(f(s.outputTokens), s.outputTokens),
        }),
      s.reasoningTokens > 0 &&
        renderAnimatedTemplate(t("sessionReasoning"), {
          tokens: roll(f(s.reasoningTokens), s.reasoningTokens),
        }),
    ]);
    add(
      "sessionTokens",
      renderAnimatedTemplate(t("sessionTotal"), { tokens: roll(f(s.totalTokens), s.totalTokens) }),
      sub,
    );
  }
  if (s.inputTokens > 0 || s.cachedInputTokens > 0 || s.cacheCreationTokens > 0) {
    const hit = s.cacheHitRate !== null;
    const read = renderAnimatedTemplate(t("sessionCacheRead"), {
      tokens: roll(f(s.cachedInputTokens), s.cachedInputTokens),
    });
    const main = hit
      ? renderAnimatedTemplate(t("sessionCached"), {
          rate: roll(formatCacheRate(s.cacheHitRate!), s.cacheHitRate!),
        })
      : read;
    const write =
      s.cacheCreationTokens > 0 &&
      renderAnimatedTemplate(t("sessionCacheWrite"), {
        tokens: roll(f(s.cacheCreationTokens), s.cacheCreationTokens),
      });
    add("sessionCache", main, joinNodes([hit && read, write]));
  }
  const actMain = joinNodes([
    s.turns > 0 &&
      renderAnimatedTemplate(t("sessionTurns"), { turns: roll(String(s.turns), s.turns) }),
    (s.toolUses ?? 0) > 0 &&
      renderAnimatedTemplate(t("sessionTools"), {
        tools: roll(String(s.toolUses ?? 0), s.toolUses ?? 0),
      }),
  ]);
  const actSub = joinNodes([
    s.otherTokens > 0 &&
      renderAnimatedTemplate(t("sessionOther"), { tokens: roll(f(s.otherTokens), s.otherTokens) }),
    (s.durationMs ?? 0) > 0 && roll(engine.formatDuration(s.durationMs!), s.durationMs!),
    s.cost && roll(fmtCost(s.cost), s.cost.amount),
  ]);
  if (actMain || actSub) add("sessionActivity", actMain, actSub);
  if (!rows.length) return null;
  return (
    <section className="t3p-session" aria-label={t("sessionTitle")}>
      <div className="t3p-session-head">
        <span className="t3p-session-title">{t("sessionTitle")}</span>
        {s.isPartial && <span className="t3p-pill-tag is-est">{t("sessionPartial")}</span>}
      </div>
      <div className="t3p-session-grid">
        {rows.map((r) => (
          <div key={r.label} className="t3p-session-row">
            <span className="t3p-session-label">{r.label}</span>
            <div className="t3p-session-value">
              {r.main && <span className="t3p-session-main t3p-mono">{r.main}</span>}
              {r.sub && <span className="t3p-session-sub t3p-mono">{r.sub}</span>}
              {r.extra}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
