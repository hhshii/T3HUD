import { useRef, useState } from "preact/hooks";
import {
  choices,
  defaults,
  ranges,
  presets,
  preferences,
  importPreferences,
  optionKeys,
  LOCALE_OPTIONS,
  modes,
  contextModes,
  tokenDefaults,
  tokenKeys,
  tokenUnits,
  type TokenOptions,
  type Appearance,
} from "../core/preferences.ts";
import { formatTps, formatTtft } from "../core/tps-engine.ts";
import type { PluginContext, TranslatorFn } from "../core/types.ts";
import type { MessageKey } from "./i18n.ts";

const groups = [
  [
    "motion",
    ["glow", "beamSpeed", "intensity", "thickness", "halo", "focusRing", "composerRadius"],
  ],
  ["messages", ["tint", "bubbleRadius", "bubbleWidth", "replyRule"]],
  ["reading", ["width", "typeface", "textSize", "lineHeight", "weight"]],
  ["code", ["codeSize", "codeRadius", "codeWrap", "lineNumbers", "inlineCode"]],
  ["navigation", ["selection", "rowRadius", "sidebar"]],
] as const;
type Props = { host: PluginContext; t: TranslatorFn<MessageKey> };
type Setting = keyof Appearance;
const beamOptions = new Set<Setting>(["beamSpeed", "intensity", "thickness", "halo"]);
const tokenSwitches = {
  speed: "speed",
  stats: "turnStatsToggle",
  trend: "trend",
  chart: "chartToggle",
} as const;

export function Preferences({ host, t }: Props) {
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<MessageKey>();
  const picker = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const options = host.getOptions();
  const tokens = host.getTokenOptions();
  const models = host.speedHistory.models().slice(0, 4);
  const query = search.trim().toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(query);
  const label = (v: string) => (/^\d+$/.test(v) ? v : t(v as MessageKey));
  function show(key: Setting) {
    if (matches(key) || matches(t(key))) return true;
    return choices[key as keyof typeof choices]?.some((v) => matches(label(v)));
  }
  function change(patch: Partial<Appearance>) {
    generation.current++;
    setNotice(undefined);
    host.setOptions(patch);
  }
  function setTokens(patch: Partial<TokenOptions>) {
    generation.current++;
    setNotice(undefined);
    host.setTokenOptions(patch);
  }
  const modeNames = {
    both: t("modeBoth"),
    "model-inline": t("modeModelInline"),
    "thread-details": t("modeThreadDetails"),
    off: t("off"),
  };
  const unitNames = { compact: "K / M", full: t("exactCount"), chinese: t("chinese") };
  const showTokens = [
    t("tokenStats"),
    "TPS tok/s TTFT Token",
    ...Object.values(tokenSwitches).map((key) => t(key)),
    t("context"),
    t("accent"),
    ...contextModes.map((value) => t(value)),
    t("modelHistory"),
    ...models.map((row) => row.model),
    t("units"),
    t("displayMode"),
    ...Object.values(modeNames),
    ...Object.values(unitNames),
  ].some(matches);
  function control(key: Setting) {
    const id = "t3p-" + key;
    const value = options[key];
    const disabled =
      (key !== "enabled" && !options.enabled) || (beamOptions.has(key) && !options.glow);
    if (typeof value === "boolean") {
      return (
        <input
          type="checkbox"
          id={id}
          role="switch"
          class="t3p-switch"
          disabled={disabled}
          checked={value}
          onChange={(e) => change({ [key]: e.currentTarget.checked })}
        />
      );
    }
    if (typeof value === "number") {
      const range = ranges[key as keyof typeof ranges];
      const native = "native" in range;
      const min = native ? Number((range.min - range.step).toFixed(2)) : range.min;
      const amount = key === "intensity" ? Math.round(value * 100) : Number(value.toFixed(2));
      const display = native && value === 0 ? "T3" : amount + range.unit;
      return (
        <span class="t3p-slider">
          <input
            type="range"
            min={min}
            max={range.max}
            step={range.step}
            id={id}
            disabled={disabled}
            aria-valuetext={display}
            value={native && value === 0 ? min : value}
            onInput={(e) => {
              const n = e.currentTarget.valueAsNumber;
              change({ [key]: native && n < range.min ? 0 : n });
            }}
          />
          <output for={id}>{display}</output>
        </span>
      );
    }
    const list = choices[key as keyof typeof choices];
    return (
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => change({ [key]: e.currentTarget.value })}
      >
        {list.map((item) => (
          <option value={item} key={item}>
            {label(item)}
          </option>
        ))}
      </select>
    );
  }
  function download() {
    const blob = new Blob(
      [JSON.stringify({ t3hud: 2, preferences: preferences(host), tokens }, null, 2)],
      {
        type: "application/json",
      },
    );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "T3HUD-appearance.json";
    try {
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  }
  async function upload(file: File) {
    const request = ++generation.current;
    try {
      if (file.size > 65536) throw new Error("File too large");
      const text = await file.text();
      if (!picker.current || generation.current !== request) return;
      importPreferences(host, text);
      setNotice("imported");
    } catch {
      if (picker.current && generation.current === request) setNotice("settingsError");
    }
  }
  const sections = groups.map(([group, keys]) => {
    const shown = matches(t(group)) ? keys : keys.filter(show);
    if (!shown.length) return null;
    return (
      <section class="t3p-preferences" key={group} aria-label={t(group)}>
        <header>
          <h2>{t(group)}</h2>
          <button
            type="button"
            disabled={keys.every((k) => options[k] === defaults[k])}
            aria-label={t("reset") + " " + t(group)}
            onClick={() => change(Object.fromEntries(keys.map((k) => [k, defaults[k]])))}
          >
            {t("reset")}
          </button>
        </header>
        {shown.map((key) => (
          <div key={key} class="t3p-row">
            <label for={"t3p-" + key}>
              {t(key)}
              {key === "glow" && <small class="t3p-theme-note">{t("beamTheme")}</small>}
            </label>
            {control(key)}
          </div>
        ))}
      </section>
    );
  });
  return (
    <div class="t3p-page-content">
      <div class="t3p-hero">
        <header>
          <label for="t3p-enabled">{t("enabled")}</label>
          {control("enabled")}
        </header>
        <div class="t3p-presets" role="group" aria-label={t("presets")}>
          {(Object.keys(presets) as (keyof typeof presets)[]).map((key) => {
            const preset = presets[key];
            const selected = optionKeys.every((name) => options[name] === preset[name]);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={selected}
                onClick={() => change(preset)}
              >
                {t(key)}
              </button>
            );
          })}
        </div>
      </div>
      <div class="t3p-pref-actions">
        <input
          type="search"
          value={search}
          aria-label={t("searchOptions")}
          placeholder={t("searchOptions")}
          onInput={(e) => setSearch(e.currentTarget.value)}
        />
        <select
          aria-label={t("language")}
          value={host.getLocalePreference()}
          onChange={(e) => {
            generation.current++;
            host.setLocalePreference(e.currentTarget.value);
          }}
        >
          <option value="auto">{t("followT3", { locale: host.getDetectedLocale() })}</option>
          {Object.entries(LOCALE_OPTIONS).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {showTokens && (
        <section class="t3p-preferences" aria-label={t("tokenStats")}>
          <header>
            <h2>{t("tokenStats")}</h2>
            <button
              type="button"
              aria-label={t("reset") + " " + t("tokenStats")}
              disabled={tokenKeys.every((key) => tokens[key] === tokenDefaults[key])}
              onClick={() => setTokens(tokenDefaults)}
            >
              {t("reset")}
            </button>
          </header>
          <div class="t3p-row">
            <label for="t3p-mode">{t("displayMode")}</label>
            <select
              id="t3p-mode"
              value={tokens.mode}
              onChange={(e) => setTokens({ mode: e.currentTarget.value as TokenOptions["mode"] })}
            >
              {modes.map((mode) => (
                <option key={mode} value={mode}>
                  {modeNames[mode]}
                </option>
              ))}
            </select>
          </div>
          <div class="t3p-row">
            <label for="t3p-context">{t("context")}</label>
            <select
              id="t3p-context"
              value={tokens.context}
              onChange={(e) =>
                setTokens({ context: e.currentTarget.value as TokenOptions["context"] })
              }
            >
              {contextModes.map((mode) => (
                <option key={mode} value={mode}>
                  {t(mode)}
                </option>
              ))}
            </select>
          </div>
          {(Object.keys(tokenSwitches) as (keyof typeof tokenSwitches)[]).map((key) => (
            <div class="t3p-row" key={key}>
              <label for={"t3p-" + key}>{t(tokenSwitches[key])}</label>
              <input
                type="checkbox"
                id={"t3p-" + key}
                class="t3p-switch"
                role="switch"
                checked={tokens[key]}
                onChange={(e) => setTokens({ [key]: e.currentTarget.checked })}
              />
            </div>
          ))}
          <div class="t3p-row">
            <label for="t3p-accent">{t("accent")}</label>
            <button
              type="button"
              disabled={tokens.accent === tokenDefaults.accent}
              aria-label={t("reset") + " " + t("accent")}
              onClick={() => setTokens({ accent: tokenDefaults.accent })}
            >
              {t("reset")}
            </button>
            <input
              type="color"
              id="t3p-accent"
              value={tokens.accent}
              onInput={(event) => setTokens({ accent: event.currentTarget.value })}
            />
          </div>
          <div class="t3p-row">
            <label for="t3p-units">{t("units")}</label>
            <select
              id="t3p-units"
              value={tokens.units}
              onChange={(e) => setTokens({ units: e.currentTarget.value as TokenOptions["units"] })}
            >
              {tokenUnits.map((unit) => (
                <option key={unit} value={unit}>
                  {unitNames[unit]}
                </option>
              ))}
            </select>
          </div>
          {models.length > 0 && (
            <div class="t3p-history">
              <header>
                <h2>{t("modelHistory")}</h2>
                <button
                  type="button"
                  onClick={() => {
                    host.speedHistory.clear();
                    host.requestHudRender();
                  }}
                >
                  {t("clear")}
                </button>
              </header>
              {models.map(({ model, turns, avgTps, avgTtftMs }) => (
                <div class="t3p-row" key={model}>
                  <span>
                    {model}
                    <small>
                      {avgTtftMs === null
                        ? t("sessionTurns", { turns })
                        : t("turnsMeta", { turns, ttft: formatTtft(avgTtftMs) })}
                    </small>
                  </span>
                  <strong>{formatTps(avgTps)} tok/s</strong>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      {sections}
      {!showTokens && !sections.some(Boolean) && <p role="status">{t("noOptions")}</p>}
      <footer>
        <input
          hidden
          ref={picker}
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void upload(file);
          }}
        />
        <button type="button" onClick={() => picker.current?.click()}>
          {t("settingsImport")}
        </button>
        <button type="button" onClick={download}>
          {t("settingsExport")}
        </button>
        {notice && <span role="status">{t(notice)}</span>}
      </footer>
    </div>
  );
}
