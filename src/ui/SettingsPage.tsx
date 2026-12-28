import { useEffect, useState } from "preact/hooks";
import type { Hud } from "./App.tsx";
import { ActivityPanel } from "./ActivityPanel.tsx";
import { QuotaPanel } from "./QuotaPanel.tsx";
import { SessionTools } from "./SessionTools.tsx";
import { UsageDashboard } from "./UsageDashboard.tsx";
import { LOCALE_OPTIONS } from "./i18n.ts";
import "./settings.css";

function Preferences({ host, t, engine, store }: Hud) {
  const [, update] = useState(store.getHistoryVersion());
  useEffect(() => store.subscribe(() => update(store.getHistoryVersion())), [store]);
  const models = store.getModelLeaderboard().slice(0, 4);
  const toggle = (label: string, checked: boolean, set: (value: boolean) => void) => (
    <label>
      {label}
      <input
        class="t3p-switch appearance-none w-8 rounded-full cursor-pointer"
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => set(event.currentTarget.checked)}
      />
    </label>
  );
  return (
    <>
      <section class="t3p-preferences" aria-label={t("preferences")}>
        <label>
          {t("displayMode")}
          <select
            value={host.getHudMode()}
            onChange={(e) => host.setHudMode(e.currentTarget.value)}
          >
            <option value="thread-details">{t("modeThreadDetails")}</option>
            <option value="model-inline">{t("modeModelInline")}</option>
          </select>
        </label>
        {toggle(t("turnStatsToggle"), host.getShowTurnStats(), host.setShowTurnStats)}
        {toggle(t("compact"), host.getCompact(), host.setCompact)}
        {toggle(t("glow"), host.getGlow(), host.setGlow)}
        <div>
          <label for="t3p-accent">{t("accent")}</label>
          <div class="flex items-center gap-2">
            <button type="button" onClick={() => host.setAccent("")}>
              {t("reset")}
            </button>
            <input
              type="color"
              id="t3p-accent"
              value={host.getAccent()}
              onInput={(e) => host.setAccent(e.currentTarget.value)}
            />
          </div>
        </div>
        <label>
          {t("language")}
          <select
            value={host.getLocalePreference()}
            onChange={(e) => host.setLocalePreference(e.currentTarget.value)}
          >
            <option value="auto">{t("followT3", { locale: host.getDetectedLocale() })}</option>
            {Object.entries(LOCALE_OPTIONS).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </section>
      {models.length > 0 && (
        <section class="t3p-preferences">
          <header>
            <strong>{t("modelHistory")}</strong>
            <button type="button" onClick={() => store.clearHistory()}>
              {t("clear")}
            </button>
          </header>
          {models.map(({ model, turns, avgTtftMs, avgTps }) => (
            <div key={model}>
              <span class="min-w-0 truncate" title={model}>
                {model}
                <small class="block text-muted-foreground">
                  {t(avgTtftMs === null ? "sessionTurns" : "turnsMeta", {
                    turns,
                    ttft: engine.formatTtft(avgTtftMs),
                  })}
                </small>
              </span>
              <span class="font-mono shrink-0">{engine.formatTps(avgTps)} tok/s</span>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

const tabs = ["preferences", "usage", "activity", "sessions"] as const;
export function SettingsPage(hud: Hud) {
  const [tab, select] = useState<(typeof tabs)[number]>("preferences");
  return (
    <div class="t3p-page-content mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 pt-6 pb-12 sm:px-6">
      <div class="t3p-sections" role="group" aria-label="T3HUD">
        {tabs.map((key) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => select(key)}>
            {hud.t(key)}
          </button>
        ))}
        <kbd>⌥ T</kbd>
      </div>
      {tab === "preferences" && <Preferences {...hud} />}
      {tab === "usage" && (
        <>
          <QuotaPanel {...hud} />
          <UsageDashboard {...hud} />
        </>
      )}
      {tab === "activity" && <ActivityPanel {...hud} />}
      {tab === "sessions" && <SessionTools {...hud} />}
    </div>
  );
}
