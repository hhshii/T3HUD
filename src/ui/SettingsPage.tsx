import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Hud } from "./App.tsx";
import { ActivityPanel } from "./ActivityPanel.tsx";
import { QuotaPanel } from "./QuotaPanel.tsx";
import { SessionTools } from "./SessionTools.tsx";
import { UsageDashboard } from "./UsageDashboard.tsx";
import { Preferences } from "./Preferences.tsx";
import { DeviceUsage } from "./DeviceUsage.tsx";
import { Documents } from "./Documents.tsx";
import { openSettings, tabs, type ToolTab } from "./settings-navigation.ts";
import "./settings.css";

export function SettingsPage({ tab, ...hud }: Hud & { tab: ToolTab }) {
  const [fallback, setFallback] = useState(hud.native.unavailable);
  const navigation = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = navigation.current?.querySelector<HTMLButtonElement>(
      'button[aria-pressed="true"]',
    );
    if (
      target &&
      navigation.current &&
      navigation.current.scrollWidth > navigation.current.clientWidth
    )
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab, hud.t]);
  useEffect(() => {
    const update = () => setFallback(hud.native.unavailable);
    update();
    return hud.native.subscribe(update);
  }, [hud.native]);
  return (
    <div class="t3p-page-content mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 pt-6 pb-12 sm:px-6">
      <div class="t3p-sections" role="group" aria-label="T3HUD" ref={navigation}>
        {tabs.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => openSettings(key, hud.focusThreadId)}
          >
            {hud.t(key)}
          </button>
        ))}
        <kbd>⌥ T</kbd>
      </div>
      {fallback && (
        <p role="status" class="text-muted-foreground">
          {hud.t("nativeFallback")}
        </p>
      )}
      {tab === "preferences" && <Preferences {...hud} />}
      {tab === "usage" && (
        <>
          <QuotaPanel {...hud} />
          <UsageDashboard {...hud} />
        </>
      )}
      {tab === "activity" && <ActivityPanel {...hud} />}
      {tab === "sessions" && <SessionTools {...hud} />}
      {tab === "devices" && <DeviceUsage {...hud} />}
      {tab === "documents" && <Documents host={hud.host} />}
    </div>
  );
}
