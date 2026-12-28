import { isPlainObject, safeCall } from "./common.ts";
import type { PluginHost, StorageLike } from "./types.ts";

export const LOCALE_OPTIONS = {
  en: "English",
  zh: "简体中文",
  "zh-TW": "繁體中文",
  ja: "日本語",
  ko: "한국어",
  fr: "Français",
  de: "Deutsch",
  es: "Español",
  pt: "Português (Brasil)",
  ru: "Русский",
  tr: "Türkçe",
  vi: "Tiếng Việt",
  th: "ไทย",
} as const;

export const choices = {
  sidebar: ["off", "sweep", "inner", "outer"],
  selection: ["native", "stripe", "tinted", "both"],
  width: ["native", "narrow", "wide", "full"],
  typeface: ["native", "sans", "serif", "mono"],
  weight: ["auto", "400", "500", "600"],
  codeWrap: ["native", "wrap", "scroll"],
} as const;

// Zero keeps T3's own value for controls with a native option.
export const ranges = {
  beamSpeed: { min: 0.25, max: 2, step: 0.25, unit: "×" },
  intensity: { min: 0.2, max: 1, step: 0.05, unit: "%" },
  thickness: { min: 1, max: 3, step: 0.5, unit: "px" },
  halo: { min: 0, max: 100, step: 5, unit: "%" },
  composerRadius: { min: 8, max: 24, step: 1, unit: "px", native: true },
  tint: { min: 0, max: 40, step: 1, unit: "%" },
  bubbleRadius: { min: 2, max: 24, step: 1, unit: "px", native: true },
  bubbleWidth: { min: 50, max: 100, step: 5, unit: "%", native: true },
  textSize: { min: 12, max: 22, step: 1, unit: "px", native: true },
  lineHeight: { min: 1.3, max: 2, step: 0.05, unit: "×", native: true },
  codeSize: { min: 11, max: 20, step: 1, unit: "px", native: true },
  codeRadius: { min: 2, max: 18, step: 1, unit: "px", native: true },
  rowRadius: { min: 2, max: 16, step: 1, unit: "px", native: true },
} as const;

type Selects = { [K in keyof typeof choices]: (typeof choices)[K][number] };
export type Appearance = Selects &
  Record<keyof typeof ranges, number> & {
    enabled: boolean;
    glow: boolean;
    focusRing: boolean;
    replyRule: boolean;
    inlineCode: boolean;
    lineNumbers: boolean;
  };
export type Preferences = Appearance & { locale: string };
export const defaults: Appearance = {
  enabled: true,
  glow: true,
  beamSpeed: 1,
  intensity: 1,
  thickness: 2,
  halo: 50,
  focusRing: false,
  composerRadius: 0,
  tint: 10,
  bubbleRadius: 0,
  bubbleWidth: 0,
  replyRule: false,
  width: "native",
  typeface: "native",
  textSize: 0,
  lineHeight: 0,
  weight: "auto",
  codeSize: 0,
  codeRadius: 0,
  codeWrap: "native",
  inlineCode: false,
  lineNumbers: false,
  selection: "stripe",
  sidebar: "off",
  rowRadius: 0,
};
export const presets = {
  soft: defaults,
  reading: {
    ...defaults,
    width: "narrow",
    textSize: 16,
    lineHeight: 1.8,
    tint: 7,
    bubbleWidth: 90,
    intensity: 0.75,
    beamSpeed: 0.75,
    halo: 25,
    codeSize: 14,
    codeWrap: "wrap",
    selection: "tinted",
  },
  compact: {
    ...defaults,
    width: "wide",
    textSize: 13,
    lineHeight: 1.45,
    codeSize: 12,
    bubbleRadius: 8,
    composerRadius: 12,
    codeRadius: 6,
    rowRadius: 4,
    thickness: 1.5,
    halo: 15,
    selection: "both",
    tint: 12,
  },
} satisfies Record<string, Appearance>;

export const appearanceStorage = "t3hud:styles:v2";
const legacyKey = "t3code-plugin:options:v1";
const tokenStorage = "t3hud:token-settings:v1";
export const modes = ["both", "model-inline", "thread-details", "off"] as const;
export const tokenUnits = ["compact", "full", "chinese"] as const;
export const contextModes = ["standard", "muted", "icon", "off"] as const;
export type TokenOptions = {
  mode: (typeof modes)[number];
  stats: boolean;
  units: (typeof tokenUnits)[number];
  speed: boolean;
  context: (typeof contextModes)[number];
  chart: boolean;
  accent: string;
  trend: boolean;
};
export const tokenDefaults: TokenOptions = {
  mode: "both",
  stats: true,
  units: "compact",
  speed: true,
  context: "standard",
  chart: true,
  accent: "#10b981",
  trend: true,
};
export const tokenKeys = Object.keys(tokenDefaults) as (keyof TokenOptions)[];

const isAccent = (v: unknown): v is string => typeof v === "string" && /^#[a-f0-9]{6}$/i.test(v);

function parseTokens(raw: unknown, fallback = tokenDefaults) {
  if (!isPlainObject(raw)) throw new Error("Invalid token settings");
  const {
    mode,
    stats,
    units,
    speed = tokenDefaults.speed,
    context = tokenDefaults.context,
    chart = fallback.chart,
    accent = fallback.accent,
    trend = tokenDefaults.trend,
  } = raw;
  if (
    typeof stats !== "boolean" ||
    typeof speed !== "boolean" ||
    typeof chart !== "boolean" ||
    !isAccent(accent) ||
    typeof trend !== "boolean" ||
    !contextModes.some((value) => value === context) ||
    !modes.some((m) => m === mode) ||
    !tokenUnits.some((unit) => unit === units)
  )
    throw new Error("Invalid token settings");
  return { mode, stats, units, speed, context, chart, accent, trend } as TokenOptions;
}

export function createTokenOptions(storage: StorageLike | null | undefined, notify: () => void) {
  const saved = safeCall(() => {
    const legacyChart = storage?.getItem("t3code-plugin:chart:v1");
    const chart =
      legacyChart == null ? tokenDefaults.chart : !/^(false|0)$/i.test(legacyChart.trim());
    const oldAccent = storage?.getItem("t3code-plugin:accent:v1");
    const accent = isAccent(oldAccent) ? oldAccent : tokenDefaults.accent;
    const raw = storage?.getItem(tokenStorage);
    if (raw) return parseTokens(JSON.parse(raw), { ...tokenDefaults, chart, accent });
    const old = JSON.parse(storage?.getItem(legacyKey) ?? "{}");
    const mode = storage?.getItem("t3code-plugin:hud:mode:v1");
    const stats = storage?.getItem("t3code-plugin:turn-stats:v1");
    return {
      mode: modes.find((m) => m === mode) ?? tokenDefaults.mode,
      stats: !/^(false|0)$/i.test(stats ?? ""),
      units: tokenUnits.find((u) => u === old?.units) ?? tokenDefaults.units,
      context: contextModes.find((value) => value === old?.context) ?? tokenDefaults.context,
      speed: old?.speed !== false,
      trend: old?.trend !== false,
      chart,
      accent,
    };
  });
  let options = saved ?? tokenDefaults;
  return {
    getTokenOptions: () => options,
    setTokenOptions(patch: Partial<TokenOptions>) {
      const next = parseTokens({ ...options, ...patch });
      if (tokenKeys.every((key) => next[key] === options[key])) return;
      options = next;
      safeCall(() => storage?.setItem(tokenStorage, JSON.stringify(options)));
      notify();
    },
  };
}
export const optionKeys = Object.keys(defaults) as (keyof Appearance)[];

function valid(name: keyof Appearance, value: unknown) {
  if (typeof defaults[name] === "boolean") return typeof value === "boolean";
  if (Object.hasOwn(choices, name)) {
    const values: readonly string[] = choices[name as keyof typeof choices];
    return typeof value === "string" && values.includes(value);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const range = ranges[name as keyof typeof ranges];
  if ("native" in range && value === 0) return true;
  return value >= range.min && value <= range.max;
}

function parseAppearance(data: unknown, strict: boolean) {
  if (!isPlainObject(data)) throw new Error("Invalid appearance settings");
  const patch: Partial<Appearance> = {};
  for (const name of optionKeys) {
    if (!Object.hasOwn(data, name)) continue;
    if (valid(name, data[name])) Object.assign(patch, { [name]: data[name] });
    else if (strict) throw new Error("Invalid appearance setting: " + name);
  }
  return patch;
}

export function createEnhancements(storage: StorageLike | null | undefined, notify: () => void) {
  const saved = safeCall(() => {
    const raw = storage?.getItem(appearanceStorage);
    if (raw) return parseAppearance(JSON.parse(raw), false);
    const old = parseAppearance(JSON.parse(storage?.getItem(legacyKey) ?? "{}"), false);
    const glow = storage?.getItem("t3code-plugin:glow:v1");
    if (glow != null) old.glow = !/^(false|0)$/i.test(glow.trim());
    return old;
  });
  let value: Appearance = { ...defaults, ...saved };
  return {
    getOptions: () => value,
    setOptions(patch: Partial<Appearance>) {
      const changes = parseAppearance(patch, true);
      if (!optionKeys.some((name) => Object.hasOwn(changes, name) && value[name] !== changes[name]))
        return;
      value = { ...value, ...changes };
      safeCall(() => storage?.setItem(appearanceStorage, JSON.stringify(value)));
      notify();
    },
  };
}
export function preferences(host: PluginHost): Preferences {
  return { ...host.getOptions(), locale: host.getLocalePreference() };
}
export function importPreferences(host: PluginHost, source: string) {
  const data: unknown = JSON.parse(source);
  if (
    !isPlainObject(data) ||
    (data.t3hud !== 1 && data.t3hud !== 2) ||
    !isPlainObject(data.preferences)
  )
    throw new Error("Unknown settings format");
  const prefs = data.preferences;
  const options = parseAppearance(prefs, true);
  // The first export format kept the HUD controls alongside appearance.
  let tokens: TokenOptions | undefined;
  if (data.tokens !== undefined) tokens = parseTokens(data.tokens);
  else if (data.t3hud === 1 && tokenKeys.some((key) => Object.hasOwn(prefs, key)))
    tokens = parseTokens({ ...host.getTokenOptions(), ...prefs });
  const locale = prefs.locale;
  if (
    locale !== undefined &&
    (typeof locale !== "string" || (locale !== "auto" && !Object.hasOwn(LOCALE_OPTIONS, locale)))
  )
    throw new Error("Unsupported language");
  if (!Object.keys(options).length && locale === undefined && !tokens)
    throw new Error("No appearance settings");
  host.setOptions(options);
  if (tokens) host.setTokenOptions(tokens);
  if (typeof locale === "string") host.setLocalePreference(locale);
}
