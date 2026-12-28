import { useEffect, useMemo, useState } from "preact/hooks";
import { memo } from "preact/compat";
import { quotaDetails, quotaFeed } from "../core/quota.ts";
import type { Hud } from "./App.tsx";
import { quotaLabels } from "./QuotaPanel.tsx";
import { openSettings, type ToolTab } from "./settings-navigation.ts";
import { throttle } from "./throttle.ts";

export const HudTools = memo(function HudTools({
  host,
  native,
  t,
  threadId,
  limits,
}: Hud & { threadId: string | null; limits: boolean }) {
  const [, redraw] = useState(0);
  const labels = useMemo(() => quotaLabels(host), [host]);
  useEffect(() => {
    const update = throttle(() => redraw((v) => v + 1), 500);
    const offNative = native.subscribe(update);
    const offFeed = quotaFeed(host).changed.on(update);
    const timer = window.setInterval(update, 60000);
    return () => {
      offNative();
      offFeed();
      window.clearInterval(timer);
      update.cancel();
    };
  }, [host, native]);
  const connected = new Set(
    native.environments.filter((env) => env.connected).map((env) => env.id),
  );
  let running = 0,
    waiting = 0;
  const thread = native.threads.find((row) => row.id === threadId);
  for (const row of native.threads) {
    if (row.archived || !connected.has(row.environmentId)) continue;
    if (row.attention) waiting++;
    if (row.busy || row.activeAgents || row.backgroundTasks) running++;
  }
  const now = Date.now();
  const provider =
    limits &&
    thread &&
    quotaDetails(native, host).find(
      (row) => row.environmentId === thread.environmentId && row.instanceId === thread.provider,
    );
  const windows = provider
    ? provider.windows.filter((w) => w.resetsAt === null || w.resetsAt > now).slice(0, 2)
    : [];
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
              <span title={`${label} · ${labels.countdown(w.resetsAt, now)}`}>
                <i
                  style={{
                    "--used": `${left}%`,
                    "--tone": left <= 10 ? "#ef4444" : left <= 20 ? "#f59e0b" : "var(--t3p-accent)",
                  }}
                  class="t3p-context-ring"
                />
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
