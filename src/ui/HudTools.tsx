import { useEffect, useMemo, useState } from "preact/hooks";
import { memo } from "preact/compat";
import {
  composerWindows,
  quotaDetails,
  quotaFeed,
  quotaThread,
  threadProvider,
  type QuotaMode,
} from "../core/quota.ts";
import type { Hud } from "./App.tsx";
import { percent } from "./QuotaCurve.tsx";
import { quotaPace } from "../core/quota-history.ts";
import { quotaLabels } from "./QuotaPanel.tsx";
import { openSettings, type ToolTab } from "./settings-navigation.ts";
import { throttle } from "./throttle.ts";

type ToolProps = Hud & { threadId: string | null; limits: boolean };
function useQuota({ host, native, threadId, limits }: ToolProps) {
  const [, redraw] = useState(0);
  const labels = useMemo(() => quotaLabels(host), [host]);
  useEffect(() => {
    const update = throttle(() => redraw((v) => v + 1), 500);
    const offLocale = host.host.onLocaleChange(update);
    const offNative = native.subscribe(update);
    const offFeed = quotaFeed(host).changed.on(update);
    return () => {
      offLocale();
      offNative();
      offFeed();
      update.cancel();
    };
  }, [host, native]);
  const thread = quotaThread(native, threadId);
  const now = Date.now();
  const enabled = limits && !!thread;
  const feed = quotaFeed(host);
  const rows = useMemo(
    () => (enabled ? quotaDetails(native, host) : []),
    [enabled, host, native, native.ready, native.environments, feed.details],
  );
  const provider = threadProvider(rows, thread);
  const nextReset = Math.min(
    ...(provider?.windows.flatMap((w) =>
      w.resetsAt !== null && w.resetsAt > now ? [w.resetsAt] : [],
    ) ?? []),
  );
  useEffect(() => {
    if (!Number.isFinite(nextReset)) return;
    const timer = window.setTimeout(
      () => redraw((v) => v + 1),
      Math.min(60_000, nextReset - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [nextReset, now]);
  useEffect(() => {
    if (rows.length && rows !== feed.details) void feed.history.observe(rows);
  }, [feed, rows]);
  return { labels, now, provider, model: thread?.model };
}

export const QuotaBorder = memo(function QuotaBorder(
  props: ToolProps & { mode: "short" | "weekly" },
) {
  const { labels, now, provider, model } = useQuota(props);
  const window = provider && composerWindows(provider.windows, props.mode, now, model)[0];
  if (!window) return null;
  const left = 100 - window.used;
  return (
    <svg
      class="t3p-quota-outline"
      role="img"
      aria-label={labels.t(window.period) + " · " + labels.t("remaining") + " " + percent(left)}
      data-low={left <= 20 || undefined}
    >
      <rect x="1" y="1" rx="15" pathLength="100" stroke-dasharray={left + " 100"} />
    </svg>
  );
});

export const ComposerQuota = memo(function ComposerQuota(props: ToolProps & { mode?: QuotaMode }) {
  const { labels, now, provider, model } = useQuota(props);
  if (!provider) return null;
  const windows = composerWindows(provider.windows, props.mode ?? "auto", now, model);
  if (!windows.length) return null;
  const weekly = windows.find((w) => w.period === "weekly");
  const pace = weekly && quotaPace(weekly, now);
  const title = [
    provider.name,
    ...windows.map((w) =>
      [
        labels.t(w.period),
        w.used >= 80 && labels.t("low"),
        w.label,
        `${labels.t("remaining")} ${percent(100 - w.used)}`,
        w === weekly &&
          pace &&
          labels.t("pace", { mode: labels.t("remaining"), value: percent(100 - pace.elapsed) }),
        labels.countdown(w.resetsAt, now),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    labels.t("details"),
  ].join("\n");
  return (
    <button
      type="button"
      class="t3p-btn t3p-composer-quota"
      title={title}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation();
        openSettings("usage", props.threadId);
      }}
    >
      <svg
        aria-hidden="true"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke-width="2.5"
        style={{ transform: "rotate(-90)" }}
      >
        {windows.map((w, index) => {
          const radius = index ? 5.5 : 10;
          return (
            <g data-weekly={w.period === "weekly" || undefined}>
              <circle cx="12" cy="12" r={radius} stroke="var(--border)" />
              <circle
                cx="12"
                cy="12"
                r={radius}
                pathLength="100"
                stroke="var(--quota-ink)"
                stroke-dasharray={`${100 - w.used} 100`}
              />
              {w === weekly && pace && (
                <line
                  x1={12 + radius - 1.8}
                  x2={12 + radius + 1.8}
                  y1="12"
                  y2="12"
                  transform={`rotate(${(100 - pace.elapsed) * 3.6} 12 12)`}
                  stroke="var(--foreground)"
                  stroke-width="1.2"
                />
              )}
            </g>
          );
        })}
      </svg>
      <span aria-hidden="true">
        {windows.map((w) => (
          <span data-weekly={w.period === "weekly" || undefined}>
            {w.used >= 80 ? <b class="t3p-quota-alert">!</b> : <i />}
            {percent(100 - w.used)}
          </span>
        ))}
      </span>
    </button>
  );
});

export const HudTools = memo(function HudTools(props: ToolProps) {
  const { native, t, threadId } = props;
  const { labels, now, provider, model } = useQuota(props);
  const connected = new Set(
    native.environments.filter((env) => env.connected).map((env) => env.id),
  );
  let running = 0,
    waiting = 0;
  for (const row of native.threads) {
    if (row.archived || !connected.has(row.environmentId)) continue;
    if (row.attention) waiting++;
    if (row.busy || row.activeAgents || row.backgroundTasks) running++;
  }
  const windows = provider ? composerWindows(provider.windows, "auto", now, model) : [];
  function open(event: MouseEvent, tab: ToolTab) {
    event.stopPropagation();
    if (event.currentTarget instanceof HTMLElement)
      event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
    openSettings(tab, threadId);
  }
  return (
    <div class="t3p-tools">
      {!!windows.length && (
        <button type="button" class="t3p-btn t3p-limits" onClick={(e) => open(e, "usage")}>
          <span>{t("limitsLeft")}</span>
          {windows.map((w) => {
            const left = 100 - w.used;
            const label = [labels.t(w.period), w.label].filter(Boolean).join(" · ");
            return (
              <span
                data-weekly={w.period === "weekly" || undefined}
                title={`${label} · ${labels.countdown(w.resetsAt, now)}`}
              >
                <i
                  style={{
                    "--used": `${left}%`,
                    "--tone": "var(--quota-ink)",
                  }}
                  class="t3p-context-ring"
                />
                {w.used >= 80 && (
                  <span class="t3p-quota-alert" title={labels.t("low")}>
                    !
                  </span>
                )}
                <span class="truncate">{w.label || label}</span> {Number(left.toFixed(1))}%
              </span>
            );
          })}
        </button>
      )}
      <div>
        <button type="button" class="t3p-btn" onClick={(e) => open(e, "usage")}>
          {t("shortUsage")}
        </button>
        <button type="button" class="t3p-btn" onClick={(e) => open(e, "activity")}>
          {waiting
            ? t("attention", { n: waiting })
            : running
              ? t("activeAgents", { n: running })
              : t("agentTools")}
        </button>
        <button type="button" class="t3p-btn" onClick={(e) => open(e, "sessions")}>
          {t("shortSessions")}
        </button>
      </div>
    </div>
  );
});
