import { useEffect, useRef, useState } from "preact/hooks";
import {
  ACCENT_SWATCHES,
  BEAM_PALETTES,
  BUBBLE_PALETTES,
  SIDEBAR_PALETTES,
  choices,
  defaults,
  ranges,
  presets,
  preferences,
  importPreferences,
  optionKeys,
  LOCALE_OPTIONS,
  type Appearance,
  type ColorKey,
} from "../core/preferences.ts";
import { resolveAnimationFps, resolveOrbColors } from "../core/appearance.ts";
import {
  ORB_STAGES,
  createOrbCanvas,
  type OrbCanvasHandle,
  type OrbStage,
} from "./progress-orb.ts";
import type { PluginContext, TranslatorFn } from "../core/types.ts";
import type { MessageKey } from "./i18n.ts";

type Setting = keyof Appearance;
type TabId = "all" | "colors" | "motion" | "navigation" | "layout" | "code" | "tokens";

const groups: readonly (readonly [
  Exclude<TabId, "all" | "tokens">,
  MessageKey,
  readonly Setting[],
])[] = [
  ["colors", "themeColors", ["accentColor", "bubblePalette", "bubbleColor", "tint"]],
  [
    "motion",
    "motion",
    [
      "glow",
      "beamPalette",
      "beamColor",
      "beamSpeed",
      "intensity",
      "thickness",
      "halo",
      "focusRing",
      "progressOrb",
      "orbPalette",
      "orbColor",
      "animationFps",
    ],
  ],
  [
    "navigation",
    "navigation",
    [
      "sidebar",
      "sidebarPalette",
      "sidebarColor",
      "sidebarMonitor",
      "sidebarMonitorKeepDone",
      "projectColors",
      "selection",
      "sidebarDensity",
      "sidebarFolders",
      "projectThreadLimit",
      "sidebarFilter",
      "sidebarDates",
      "confirmArchive",
      "hideLocalBadge",
      "sidebarDividers",
      "titleUnreadBadge",
      "rowRadius",
      "sidebarFontSize",
      "sidebarWidth",
    ],
  ],
  [
    "layout",
    "layoutSection",
    [
      "compactLayout",
      "width",
      "headerStyle",
      "composerStyle",
      "composerRadius",
      "hideVoiceButton",
      "messageLayout",
      "turnOutline",
      "detailsWidth",
      "bubbleRadius",
      "bubbleWidth",
      "replyRule",
      "typeface",
      "textSize",
      "lineHeight",
      "weight",
    ],
  ],
  [
    "code",
    "codeAndTools",
    [
      "expandThinking",
      "collapseTools",
      "codeSize",
      "codeRadius",
      "codeMaxHeight",
      "codeWrap",
      "lineNumbers",
      "inlineCode",
      "customCssEnabled",
      "customCss",
    ],
  ],
] as const;

const tabs: readonly (readonly [TabId, MessageKey])[] = [
  ["all", "tabAll"],
  ["colors", "themeColors"],
  ["motion", "motion"],
  ["navigation", "navigation"],
  ["layout", "layoutSection"],
  ["code", "codeAndTools"],
  ["tokens", "tokenStats"],
];

const beamOptions = new Set<Setting>([
  "beamPalette",
  "beamColor",
  "beamSpeed",
  "intensity",
  "thickness",
  "halo",
]);
const orbOptions = new Set<Setting>(["orbPalette", "orbColor"]);
const sidebarMotionOptions = new Set<Setting>(["sidebarPalette", "sidebarColor"]);
const colorOptionKeys = new Set<Setting>([
  "accentColor",
  "beamColor",
  "orbColor",
  "sidebarColor",
  "bubbleColor",
]);

function palettePreviewBackground(
  key: "beamPalette" | "orbPalette" | "sidebarPalette" | "bubblePalette",
  item: string,
  options: Appearance,
): string {
  if (item === "theme") return options.accentColor;
  if (key === "beamPalette" || key === "orbPalette") {
    if (item === "custom") return key === "orbPalette" ? options.orbColor : options.beamColor;
    const stops = BEAM_PALETTES[item as keyof typeof BEAM_PALETTES];
    return stops
      ? `linear-gradient(135deg, ${stops[0]}, ${stops[1]}, ${stops[2]})`
      : options.accentColor;
  }
  if (key === "sidebarPalette") {
    if (item === "custom") return options.sidebarColor;
    const stops = SIDEBAR_PALETTES[item as keyof typeof SIDEBAR_PALETTES];
    return stops ? `linear-gradient(135deg, ${stops[0]}, ${stops[1]})` : options.accentColor;
  }
  if (item === "custom") return options.bubbleColor;
  return BUBBLE_PALETTES[item as keyof typeof BUBBLE_PALETTES] ?? options.accentColor;
}

const ORB_STAGE_KEYS: Record<OrbStage, MessageKey> = {
  solving: "orbSolving",
  searching: "orbSearching",
  working: "orbWorking",
  composing: "orbComposing",
  compacting: "orbCompacting",
  connecting: "orbConnecting",
};

function OrbLivePreview({ options, t }: { options: Appearance; t: TranslatorFn<MessageKey> }) {
  const [stage, setStage] = useState<OrbStage>("solving");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<OrbCanvasHandle | null>(null);
  const colors = resolveOrbColors(options);
  const fps = resolveAnimationFps(options.animationFps);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handle = createOrbCanvas(canvas, 62, {
      stage,
      active: stage !== "connecting",
      waiting: false,
      colors,
      fps,
    });
    handleRef.current = handle;
    return () => {
      handle.dispose();
      handleRef.current = null;
    };
  }, []);

  useEffect(() => {
    handleRef.current?.setState(stage, stage !== "connecting", false);
  }, [stage]);

  useEffect(() => {
    handleRef.current?.setStyle(colors, fps);
  }, [colors[0], colors[1], colors[2], fps]);

  return (
    <div class="t3p-preview-orb-box">
      <canvas ref={canvasRef} class="t3p-orb-canvas" aria-hidden="true" />
      <div class="t3p-preview-orb-controls">
        <span class="t3p-preview-label">{t("orbPreviewCaption")}</span>
        <div class="t3p-palette-chips" role="group" aria-label={t("progressOrb")}>
          {ORB_STAGES.map((s) => (
            <button
              key={s}
              type="button"
              class="t3p-palette-chip"
              aria-pressed={stage === s}
              onClick={() => setStage(s)}
            >
              <span>{t(ORB_STAGE_KEYS[s])}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

type Props = {
  host: PluginContext;
  t: TranslatorFn<MessageKey>;
  onPreviewGlow?: () => void;
};

export function Preferences({ host, t, onPreviewGlow }: Props) {
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<TabId>("all");
  const [notice, setNotice] = useState<MessageKey>();
  const [previewing, setPreviewing] = useState(false);
  const previewTimerRef = useRef<number>(0);
  const picker = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    },
    [],
  );
  const options = host.getOptions();
  const tokens = { mode: host.getHudMode(), stats: host.getShowTurnStats() };
  const tps = globalThis.__T3_TPS__;
  const models = tps?.getLeaderboard().slice(0, 4) ?? [];
  const query = search.trim().toLowerCase();
  const matches = (text: string) => !query || text.toLowerCase().includes(query);
  const label = (v: string, key?: Setting) => {
    if (key === "animationFps" && /^\d+$/.test(v)) return `${v} FPS`;
    if (key === "projectThreadLimit" && /^\d+$/.test(v))
      return t("projectLimitItems", { count: v });
    if (key === "projectThreadLimit" && v === "all") return t("projectLimitAll");
    return /^\d+$/.test(v) ? v : t(v as MessageKey);
  };

  function isConditionallyHidden(key: Setting) {
    if (key === "beamColor" && options.beamPalette !== "custom") return true;
    if (key === "orbColor" && options.orbPalette !== "custom") return true;
    if (key === "sidebarColor" && options.sidebarPalette !== "custom") return true;
    if (key === "bubbleColor" && options.bubblePalette !== "custom") return true;
    if (key === "sidebarMonitorKeepDone" && !options.sidebarMonitor) return true;
    if (key === "customCss" && !options.customCssEnabled) return true;
    return false;
  }

  function showKey(key: Setting) {
    if (isConditionallyHidden(key)) return false;
    if (!query) return true;
    if (matches(key) || matches(t(key as MessageKey))) return true;
    return choices[key as keyof typeof choices]?.some((v) => matches(label(v, key)));
  }

  function change(patch: Partial<Appearance>) {
    generation.current++;
    setNotice(undefined);
    host.setOptions(patch);
  }
  function setTokens(patch: Partial<typeof tokens>) {
    generation.current++;
    setNotice(undefined);
    if (patch.mode !== undefined) host.setHudMode(patch.mode);
    if (patch.stats !== undefined) host.setShowTurnStats(patch.stats);
  }

  const modeNames = {
    "thread-details": t("modeThreadDetails"),
    "model-inline": t("modeModelInline"),
  };
  const showTokens =
    (activeTab === "all" || activeTab === "tokens" || !!query) &&
    [
      t("tokenStats"),
      "TPS tok/s TTFT Token",
      t("turnStatsToggle"),
      t("modelHistory"),
      ...models.map((row) => row.model),
      t("displayMode"),
      ...Object.values(modeNames),
    ].some(matches);

  function renderColorControl(key: ColorKey, disabled: boolean) {
    const id = "t3p-" + key;
    const current = options[key];
    return (
      <div class="t3p-color-control">
        <div class="t3p-swatches" role="group" aria-label={t(key)}>
          {ACCENT_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              class="t3p-swatch"
              disabled={disabled}
              aria-label={hex}
              aria-pressed={current.toLowerCase() === hex}
              style={{ background: hex }}
              onClick={() => change({ [key]: hex })}
            />
          ))}
        </div>
        <label class="t3p-color-picker" title={t("custom")}>
          <input
            type="color"
            id={id}
            disabled={disabled}
            value={current}
            onInput={(e) => change({ [key]: e.currentTarget.value })}
            onChange={(e) => change({ [key]: e.currentTarget.value })}
          />
          <code>{current.toUpperCase()}</code>
        </label>
      </div>
    );
  }

  function renderPaletteChips(
    key: "beamPalette" | "orbPalette" | "sidebarPalette" | "bubblePalette",
    disabled: boolean,
  ) {
    const list = choices[key];
    const current = options[key];
    return (
      <div class="t3p-palette-chips" role="group" aria-label={t(key)}>
        {list.map((item) => (
          <button
            key={item}
            type="button"
            class="t3p-palette-chip"
            disabled={disabled}
            aria-pressed={current === item}
            onClick={() => change({ [key]: item })}
          >
            <span
              class="t3p-palette-dot"
              aria-hidden="true"
              style={{ background: palettePreviewBackground(key, item, options) }}
            />
            <span>{label(item, key)}</span>
          </button>
        ))}
      </div>
    );
  }

  function control(key: Setting) {
    const id = "t3p-" + key;
    const value = options[key];
    const disabled =
      (key !== "enabled" && !options.enabled) ||
      (beamOptions.has(key) && !options.glow) ||
      (orbOptions.has(key) && !options.progressOrb) ||
      (sidebarMotionOptions.has(key) && options.sidebar === "off");

    if (colorOptionKeys.has(key)) {
      return renderColorControl(key as ColorKey, disabled);
    }
    if (
      key === "beamPalette" ||
      key === "orbPalette" ||
      key === "sidebarPalette" ||
      key === "bubblePalette"
    ) {
      return renderPaletteChips(key, disabled);
    }
    if (key === "customCss") {
      return (
        <textarea
          id={id}
          class="t3p-css-editor"
          rows={5}
          spellcheck={false}
          disabled={disabled}
          placeholder={t("customCssPlaceholder")}
          value={options.customCss}
          onInput={(e) => change({ customCss: e.currentTarget.value })}
        />
      );
    }
    if (typeof value === "boolean") {
      return (
        <input
          type="checkbox"
          id={id}
          role="switch"
          class="t3p-pref-switch"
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
            {label(item, key)}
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

  function renderGlowPreview() {
    if (!options.enabled || !options.glow) return null;
    return (
      <div class="t3p-preview-box">
        <div class="t3p-preview-composer">
          <span class="t3p-composer-glow" data-running="" aria-hidden="true">
            <span class="t3p-beam-halo">
              <span class="t3p-beam">
                <span />
                <span />
                <span />
                <span />
              </span>
            </span>
            <span class="t3p-beam">
              <span />
              <span />
              <span />
              <span />
            </span>
          </span>
          <span class="t3p-preview-label">{t("glowPreviewCaption")}</span>
          {onPreviewGlow && (
            <button
              type="button"
              class="t3p-preview-trigger"
              onClick={() => {
                onPreviewGlow();
                setPreviewing(true);
                if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
                previewTimerRef.current = window.setTimeout(() => {
                  previewTimerRef.current = 0;
                  setPreviewing(false);
                }, 4000);
              }}
            >
              {previewing ? t("previewingGlow") : t("previewGlow")}
            </button>
          )}
        </div>
      </div>
    );
  }

  function renderSidebarPreview() {
    if (!options.enabled || options.sidebar === "off") return null;
    return (
      <div class="t3p-preview-box t3p-preview-sidebar-grid">
        <div class="t3p-preview-row" data-running="" data-style={options.sidebar}>
          <span class="t3p-preview-dot" />
          <span>{t("sidebarPreviewRunning")}</span>
        </div>
        <div class="t3p-preview-row" data-running="" data-waiting="" data-style={options.sidebar}>
          <span class="t3p-preview-dot t3p-preview-dot-warn" />
          <span>{t("sidebarPreviewWaiting")}</span>
        </div>
      </div>
    );
  }

  const sections = groups.map(([group, headingKey, keys]) => {
    if (!query && activeTab !== "all" && activeTab !== group) return null;
    const shown = matches(t(headingKey))
      ? keys.filter((k) => !isConditionallyHidden(k))
      : keys.filter(showKey);
    if (!shown.length) return null;
    return (
      <section class="t3p-preferences" key={group} aria-label={t(headingKey)}>
        <header>
          <h2>{t(headingKey)}</h2>
          <button
            type="button"
            disabled={keys.every((k) => options[k] === defaults[k])}
            aria-label={t("reset") + " " + t(headingKey)}
            onClick={() => change(Object.fromEntries(keys.map((k) => [k, defaults[k]])))}
          >
            {t("reset")}
          </button>
        </header>
        {group === "motion" && renderGlowPreview()}
        {group === "motion" && options.enabled && options.progressOrb && (
          <OrbLivePreview options={options} t={t} />
        )}
        {group === "navigation" && renderSidebarPreview()}
        {shown.map((key) => {
          const stacked =
            key === "accentColor" ||
            key === "beamPalette" ||
            key === "orbPalette" ||
            key === "sidebarPalette" ||
            key === "bubblePalette" ||
            key === "beamColor" ||
            key === "orbColor" ||
            key === "sidebarColor" ||
            key === "bubbleColor" ||
            key === "customCss";
          return (
            <div key={key} class={stacked ? "t3p-row t3p-row-stacked" : "t3p-row"}>
              <label for={"t3p-" + key}>
                {t(key as MessageKey)}
                {key === "accentColor" && (
                  <small class="t3p-theme-note">{t("accentColorHint")}</small>
                )}
              </label>
              {control(key)}
            </div>
          );
        })}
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
                <span
                  class="t3p-preset-dot"
                  aria-hidden="true"
                  style={{ background: preset.accentColor }}
                />
                <span>{t(key as MessageKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div class="t3p-tabs" role="tablist" aria-label={t("categories")}>
        {tabs.map(([id, key]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={!query && activeTab === id}
            onClick={() => {
              setSearch("");
              setActiveTab(id);
            }}
          >
            {t(key)}
          </button>
        ))}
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

      {sections}

      {showTokens && (
        <section class="t3p-preferences" aria-label={t("tokenStats")}>
          <header>
            <h2>{t("tokenStats")}</h2>
            <button
              type="button"
              aria-label={t("reset") + " " + t("tokenStats")}
              disabled={tokens.mode === "thread-details" && tokens.stats}
              onClick={() => setTokens({ mode: "thread-details", stats: true })}
            >
              {t("reset")}
            </button>
          </header>
          <div class="t3p-row">
            <label for="t3p-mode">{t("displayMode")}</label>
            <select
              id="t3p-mode"
              value={tokens.mode}
              onChange={(e) => setTokens({ mode: e.currentTarget.value as typeof tokens.mode })}
            >
              {(["thread-details", "model-inline"] as const).map((mode) => (
                <option key={mode} value={mode}>
                  {modeNames[mode]}
                </option>
              ))}
            </select>
          </div>
          <div class="t3p-row">
            <label for="t3p-stats">{t("turnStatsToggle")}</label>
            <input
              type="checkbox"
              id="t3p-stats"
              class="t3p-pref-switch"
              role="switch"
              checked={tokens.stats}
              onChange={(event) => setTokens({ stats: event.currentTarget.checked })}
            />
          </div>
          {tps && models.length > 0 && (
            <div class="t3p-history">
              <header>
                <h2>{t("modelHistory")}</h2>
                <button
                  type="button"
                  onClick={() => {
                    tps.store.clearHistory();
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
                        : t("turnsMeta", { turns, ttft: tps.engine.formatTtft(avgTtftMs) })}
                    </small>
                  </span>
                  <strong>{tps.engine.formatTps(avgTps)} tok/s</strong>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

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
