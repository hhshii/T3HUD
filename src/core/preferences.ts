import { isPlainObject, safeCall } from "./rpc.ts";
import type { HudMode, PluginHost, StorageLike } from "./types.ts";
import type { QuotaMode } from "./quota.ts";

export interface Enhancements {
  beamSpeed: number;
  intensity: number;
  sidebar: "off" | "sweep" | "inner" | "outer";
  dates: boolean;
  workingGroup: boolean;
  unread: boolean;
  workspace: boolean;
  quick: boolean;
  navigator: boolean;
  overview: boolean;
  orb: boolean;
  quotaMode: QuotaMode | "off";
  quotaBorder: "off" | "short" | "weekly";
  context: "standard" | "muted" | "icon" | "off";
  speed: boolean;
  trend: boolean;
  units: "compact" | "full" | "chinese";
  currency: (typeof currencies)[number];
  tint: number;
  weight: "auto" | "400" | "500" | "600";
}
export interface Preferences extends Enhancements {
  mode: HudMode;
  stats: boolean;
  chart: boolean;
  limits: boolean;
  compact: boolean;
  glow: boolean;
  accent: string;
  locale: string;
}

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

export const currencies = [
  "USD",
  "CNY",
  "EUR",
  "GBP",
  "JPY",
  "KRW",
  "HKD",
  "TWD",
  "CAD",
  "AUD",
  "INR",
  "SGD",
  "CHF",
  "BRL",
  "TRY",
  "THB",
] as const;
const optionsKey = "t3code-plugin:options:v1";
const defaults: Enhancements = {
  beamSpeed: 1,
  intensity: 1,
  sidebar: "off",
  dates: false,
  workingGroup: false,
  unread: false,
  workspace: false,
  quick: false,
  navigator: true,
  overview: true,
  orb: true,
  quotaMode: "auto",
  quotaBorder: "off",
  context: "standard",
  speed: true,
  trend: true,
  units: "compact",
  currency: "USD",
  tint: 0,
  weight: "auto",
};
export const preferenceDefaults: Preferences = {
  ...defaults,
  mode: "thread-details",
  stats: true,
  chart: true,
  limits: true,
  compact: false,
  glow: true,
  accent: "#10b981",
  locale: "auto",
};
export const choices = {
  mode: ["thread-details", "model-inline", "both"],
  sidebar: ["off", "sweep", "inner", "outer"],
  quotaMode: ["auto", "short", "weekly", "both", "off"],
  quotaBorder: ["off", "short", "weekly"],
  context: ["standard", "muted", "icon", "off"],
  units: ["compact", "full", "chinese"],
  currency: currencies,
  weight: ["auto", "400", "500", "600"],
} as const;

function valid(key: keyof Preferences, value: unknown) {
  if (typeof preferenceDefaults[key] === "boolean") return typeof value === "boolean";
  if (key === "beamSpeed") return typeof value === "number" && value >= 0.25 && value <= 2;
  if (key === "intensity") return typeof value === "number" && value >= 0.2 && value <= 1;
  if (key === "tint") return typeof value === "number" && value >= 0 && value <= 40;
  if (typeof value !== "string") return false;
  if (key === "locale") return value === "auto" || Object.hasOwn(LOCALE_OPTIONS, value);
  if (key === "accent") return /^#[a-f\d]{6}$/i.test(value);
  return (
    Object.hasOwn(choices, key) &&
    (choices[key as keyof typeof choices] as readonly string[]).includes(value)
  );
}

function parseValues(data: unknown, base: Partial<Preferences>, strict: boolean) {
  if (!isPlainObject(data)) throw new Error("Invalid preferences");
  const patch: Partial<Preferences> = {};
  for (const key of Object.keys(base) as (keyof Preferences)[]) {
    if (!Object.hasOwn(data, key)) continue;
    if (valid(key, data[key])) Object.assign(patch, { [key]: data[key] });
    else if (strict) throw new Error("Invalid preference: " + key);
  }
  return patch;
}

export function createEnhancements(storage: StorageLike | null | undefined, notify: () => void) {
  const saved = safeCall(() =>
    parseValues(JSON.parse(storage?.getItem(optionsKey) ?? "{}"), defaults, false),
  );
  let value: Enhancements = { ...defaults, ...saved };
  return {
    getOptions: () => value,
    setOptions(patch: Partial<Enhancements>) {
      const changes = parseValues(patch, defaults, true);
      if (
        !Object.keys(changes).some(
          (k) => value[k as keyof Enhancements] !== changes[k as keyof Enhancements],
        )
      )
        return;
      value = { ...value, ...changes };
      safeCall(() => storage?.setItem(optionsKey, JSON.stringify(value)));
      notify();
    },
  };
}

export function preferences(host: PluginHost): Preferences {
  return {
    ...host.getOptions(),
    mode: host.getHudMode(),
    stats: host.getShowTurnStats(),
    chart: host.getShowChart(),
    limits: host.getShowLimits(),
    compact: host.getCompact(),
    glow: host.getGlow(),
    accent: host.getAccent(),
    locale: host.getLocalePreference(),
  };
}

export function applyPreferences(host: PluginHost, patch: Partial<Preferences>) {
  const { mode, stats, chart, limits, compact, glow, accent, locale, ...options } = parseValues(
    patch,
    preferenceDefaults,
    true,
  );
  if (mode !== undefined) host.setHudMode(mode);
  if (stats !== undefined) host.setShowTurnStats(stats);
  if (chart !== undefined) host.setShowChart(chart);
  if (limits !== undefined) host.setShowLimits(limits);
  if (compact !== undefined) host.setCompact(compact);
  if (glow !== undefined) host.setGlow(glow);
  if (accent !== undefined) host.setAccent(accent);
  if (locale !== undefined) host.setLocalePreference(locale);
  host.setOptions(options);
}

export function importPreferences(host: PluginHost, source: string) {
  const data: unknown = JSON.parse(source);
  if (!isPlainObject(data) || data.t3hud !== 1) throw new Error("Unknown settings format");
  const values = parseValues(data.preferences, preferenceDefaults, true);
  if (!Object.keys(values).length) throw new Error("No known settings");
  applyPreferences(host, values);
}

export function formatCount(
  n: number,
  units: Enhancements["units"],
  compact: (n: number) => string,
) {
  if (units === "compact") return compact(n);
  if (units === "chinese" && n >= 10000) {
    const large = n >= 100000000;
    return (n / (large ? 100000000 : 10000)).toFixed(1) + (large ? "亿" : "万");
  }
  return Math.round(n).toLocaleString("en-US");
}
