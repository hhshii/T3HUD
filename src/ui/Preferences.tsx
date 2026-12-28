import { useEffect, useRef, useState } from "preact/hooks";
import {
  applyPreferences,
  choices,
  importPreferences,
  preferenceDefaults,
  preferences,
  type Preferences as Values,
} from "../core/preferences.ts";
import type { Hud } from "./App.tsx";
import { LOCALE_OPTIONS, type MessageKey } from "./i18n.ts";
import { router } from "./settings-navigation.ts";

const groups = [
  ["layout", ["mode", "locale", "compact", "weight", "tint", "accent"]],
  [
    "motion",
    ["glow", "beamSpeed", "intensity", "workspace", "speed", "context", "quotaMode", "quotaBorder"],
  ],
  ["navigation", ["navigator", "quick", "sidebar", "workingGroup", "dates", "unread"]],
  ["metrics", ["stats", "chart", "trend", "limits", "units", "currency", "overview", "orb"]],
] as const;
const labels = {
  mode: "displayMode",
  stats: "turnStatsToggle",
  chart: "chartToggle",
  limits: "limitsToggle",
  locale: "language",
} as const;
const ranges = {
  beamSpeed: [0.25, 2, 0.25],
  intensity: [0.2, 1, 0.05],
  tint: [0, 40, 1],
} as const;

export function Preferences({ host, t, engine, store, native }: Hud) {
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [, update] = useState(store.getHistoryVersion());
  const [connections, setConnections] = useState("");
  useEffect(() => store.subscribe(() => update(store.getHistoryVersion())), [store]);
  useEffect(() => {
    const updateConnections = () =>
      setConnections(
        native.environments
          .map((env) => [env.connected ? "●" : "○", env.label || env.id].join(" "))
          .join(" · "),
      );
    updateConnections();
    return native.subscribe(updateConnections);
  }, [native]);
  const values = preferences(host);
  const models = store.getModelLeaderboard();
  const query = search.trim().toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(query);
  const title = (key: keyof Values) =>
    t(key in labels ? labels[key as keyof typeof labels] : (key as MessageKey));
  const option = (key: keyof Values, value: string) => {
    switch (value) {
      case "compact":
        return "K / M";
      case "thread-details":
        return t("modeThreadDetails");
      case "model-inline":
        return t("modeModelInline");
      case "both":
        return t(key === "mode" ? "modeBoth" : "both");
    }
    return /^(\d+|[A-Z]{3})$/.test(value) ? value : t(value as MessageKey);
  };
  function matchesSetting(key: keyof Values) {
    if (matches(title(key)) || matches(key)) return true;
    if (key === "locale")
      return (
        matches(t("followT3", { locale: host.getDetectedLocale() })) ||
        Object.entries(LOCALE_OPTIONS).some(([code, name]) => matches(code) || matches(name))
      );
    if (key === "glow") return matches(t("beamTheme"));
    return choices[key as keyof typeof choices]?.some((item) => matches(option(key, item)));
  }
  function control(key: keyof Values) {
    const value = values[key];
    const change = (v: string | number | boolean) => applyPreferences(host, { [key]: v });
    const id = "t3p-" + key;
    if (typeof value === "boolean")
      return (
        <input
          class="t3p-switch appearance-none w-8 rounded-full cursor-pointer"
          id={id}
          type="checkbox"
          role="switch"
          checked={value}
          onChange={(e) => change(e.currentTarget.checked)}
        />
      );
    if (typeof value === "number") {
      const [min, max, step] = ranges[key as keyof typeof ranges];
      const display =
        key === "beamSpeed"
          ? value + "×"
          : Math.round(key === "intensity" ? 100 * value : value) + "%";
      return (
        <span class="t3p-slider">
          <input
            type="range"
            id={id}
            min={min}
            max={max}
            step={step}
            value={value}
            aria-valuetext={display}
            onInput={(e) => change(e.currentTarget.valueAsNumber)}
          />
          <output for={id}>{display}</output>
        </span>
      );
    }
    if (key === "accent")
      return (
        <div class="flex items-center gap-2">
          <button type="button" onClick={() => host.setAccent("")}>
            {t("reset")}
          </button>
          <input
            type="color"
            id={id}
            value={value}
            onInput={(e) => change(e.currentTarget.value)}
          />
        </div>
      );
    if (key === "locale")
      return (
        <select id={id} value={value} onChange={(e) => change(e.currentTarget.value)}>
          <option value="auto">{t("followT3", { locale: host.getDetectedLocale() })}</option>
          {Object.entries(LOCALE_OPTIONS).map(([code, name]) => (
            <option value={code}>{name}</option>
          ))}
        </select>
      );
    const items = choices[key as keyof typeof choices];
    return (
      <select id={id} value={value} onChange={(e) => change(e.currentTarget.value)}>
        {items.map((item) => (
          <option key={item} value={item}>
            {option(key, item)}
          </option>
        ))}
      </select>
    );
  }
  function download() {
    const blob = new Blob([JSON.stringify({ t3hud: 1, preferences: values }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "T3HUD-preferences.json";
    try {
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  async function upload(f: File) {
    try {
      if (f.size > 65536) throw new Error("File too large");
      const contents = await f.text();
      if (!file.current) return;
      importPreferences(host, contents);
      setNotice("imported");
    } catch {
      setNotice("settingsError");
    }
  }
  const sections = groups.map(([group, keys]) => {
    const shown = matches(t(group)) ? keys : keys.filter(matchesSetting);
    if (!shown.length) return null;
    const reset = () =>
      applyPreferences(host, Object.fromEntries(keys.map((k) => [k, preferenceDefaults[k]])));
    return (
      <section key={group} class="t3p-preferences" aria-label={t(group)}>
        <header>
          <strong>{t(group)}</strong>
          <button
            type="button"
            aria-label={t("reset") + " " + t(group)}
            disabled={keys.every((k) => values[k] === preferenceDefaults[k])}
            onClick={reset}
          >
            {t("reset")}
          </button>
        </header>
        {shown.map((key) => (
          <div key={key}>
            <label for={"t3p-" + key}>
              {title(key)}
              {key === "navigator" && <small class="t3p-theme-note">⌥ J</small>}
              {key === "glow" && <small class="t3p-theme-note">{t("beamTheme")}</small>}
            </label>
            {control(key)}
          </div>
        ))}
      </section>
    );
  });
  const showHistory = models.length > 0 && matches(t("modelHistory"));
  const nativePages = [
    ["connections", "/settings/connections"],
    ["providerSettings", "/settings/providers"],
    ["diagnostics", "/settings/diagnostics"],
  ] as const;
  const showLinks = matches(t("connectionStatus")) || nativePages.some(([key]) => matches(t(key)));
  return (
    <>
      <div class="t3p-pref-actions">
        <input
          type="search"
          aria-label={t("searchOptions")}
          placeholder={t("searchOptions")}
          value={search}
          onInput={(e) => setSearch(e.currentTarget.value)}
        />
        <button type="button" onClick={() => file.current?.click()}>
          {t("settingsImport")}
        </button>
        <button type="button" onClick={download}>
          {t("settingsExport")}
        </button>
        <input
          type="file"
          hidden
          accept=".json,application/json"
          ref={file}
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      {notice && (
        <div role="status" class="t3p-pref-notice">
          {t(notice)}
        </div>
      )}
      {!showLinks && !showHistory && !sections.some(Boolean) && (
        <p role="status">{t("noOptions")}</p>
      )}
      {sections}
      {showLinks && (
        <section class="t3p-preferences" aria-label={t("connectionStatus")}>
          <header>
            <strong>{t("connectionStatus")}</strong>
          </header>
          {connections && <div class="t3p-connections">{connections}</div>}
          {nativePages.map(([key, to]) => (
            <button
              type="button"
              key={key}
              class="t3p-page-link"
              onClick={() => {
                const app = router();
                if (app) void app.navigate({ to });
                else if (location.hash.startsWith("#/") || location.protocol === "file:")
                  location.hash = to;
                else location.assign(to);
              }}
            >
              {t(key)}
              <span>↗</span>
            </button>
          ))}
        </section>
      )}
      {showHistory && (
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
