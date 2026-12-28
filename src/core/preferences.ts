import { isPlainObject, safeCall } from "./rpc.ts";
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

export const ACCENT_SWATCHES = [
  "#6366f1",
  "#3b82f6",
  "#0ea5e9",
  "#10b981",
  "#8b5cf6",
  "#f43f5e",
  "#f59e0b",
  "#ec4899",
] as const;

export const PROJECT_PALETTES: readonly (readonly [string, string])[] = [
  ["#6366f1", "#818cf8"],
  ["#0ea5e9", "#38bdf8"],
  ["#10b981", "#34d399"],
  ["#8b5cf6", "#c084fc"],
  ["#f43f5e", "#fb7185"],
  ["#f59e0b", "#fbbf24"],
  ["#14b8a6", "#2dd4bf"],
  ["#f97316", "#fb923c"],
];

export const BEAM_PALETTES = {
  theme: null,
  aurora: ["#22d3ee", "#34d399", "#818cf8"],
  prism: ["#f43f5e", "#f59e0b", "#38bdf8"],
  neon: ["#00f5d4", "#38bdf8", "#e879f9"],
  sunset: ["#f97316", "#ec4899", "#a855f7"],
  ocean: ["#06b6d4", "#3b82f6", "#6366f1"],
  custom: null,
} as const;

export const SIDEBAR_PALETTES = {
  theme: null,
  aurora: ["#22d3ee", "#34d399"],
  emerald: ["#10b981", "#34d399"],
  sky: ["#0ea5e9", "#38bdf8"],
  violet: ["#8b5cf6", "#c084fc"],
  amber: ["#f59e0b", "#fbbf24"],
  rose: ["#f43f5e", "#fb7185"],
  custom: null,
} as const;

export const BUBBLE_PALETTES = {
  theme: null,
  warm: "#d97706",
  ocean: "#0284c7",
  emerald: "#059669",
  violet: "#7c3aed",
  custom: null,
} as const;

export const choices = {
  beamPalette: ["theme", "aurora", "prism", "neon", "sunset", "ocean", "custom"],
  orbPalette: ["theme", "aurora", "prism", "neon", "sunset", "ocean", "custom"],
  animationFps: ["auto", "60", "45", "30", "24", "15"],
  sidebar: ["off", "sweep", "inner", "outer", "border"],
  sidebarPalette: ["theme", "aurora", "emerald", "sky", "violet", "amber", "rose", "custom"],
  sidebarDensity: ["native", "compact", "ultra"],
  sidebarFolders: ["native", "enhanced", "card"],
  projectThreadLimit: ["native", "1", "2", "3", "4", "5", "6", "8", "10", "all"],
  selection: ["native", "stripe", "tinted", "both", "pill"],
  bubblePalette: ["theme", "warm", "ocean", "emerald", "violet", "custom"],
  compactLayout: ["native", "compact", "ultra"],
  width: ["native", "narrow", "balanced", "wide", "full"],
  headerStyle: ["native", "compact", "glass"],
  composerStyle: ["native", "floating", "minimal", "glass"],
  messageLayout: ["native", "cards", "editorial"],
  detailsWidth: ["native", "compact", "wide"],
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
  codeMaxHeight: { min: 280, max: 720, step: 40, unit: "px", native: true },
  rowRadius: { min: 2, max: 16, step: 1, unit: "px", native: true },
  sidebarFontSize: { min: 11, max: 15, step: 1, unit: "px", native: true },
  sidebarWidth: { min: 220, max: 380, step: 10, unit: "px", native: true },
} as const;

export const colorKeys = [
  "accentColor",
  "beamColor",
  "orbColor",
  "sidebarColor",
  "bubbleColor",
] as const;
export type ColorKey = (typeof colorKeys)[number];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const MAX_CUSTOM_CSS = 32768;

type Selects = { [K in keyof typeof choices]: (typeof choices)[K][number] };
export type Appearance = Selects &
  Record<keyof typeof ranges, number> &
  Record<ColorKey, string> & {
    enabled: boolean;
    glow: boolean;
    progressOrb: boolean;
    focusRing: boolean;
    replyRule: boolean;
    inlineCode: boolean;
    lineNumbers: boolean;
    projectColors: boolean;
    sidebarMonitor: boolean;
    sidebarMonitorKeepDone: boolean;
    sidebarFilter: boolean;
    sidebarDates: boolean;
    sidebarDividers: boolean;
    confirmArchive: boolean;
    hideLocalBadge: boolean;
    titleUnreadBadge: boolean;
    turnOutline: boolean;
    hideVoiceButton: boolean;
    expandThinking: boolean;
    collapseTools: boolean;
    customCssEnabled: boolean;
    customCss: string;
  };
export type Preferences = Appearance & { locale: string };

export const defaults: Appearance = {
  enabled: true,
  accentColor: "#6366f1",
  beamPalette: "theme",
  beamColor: "#0ea5e9",
  orbPalette: "theme",
  orbColor: "#8b5cf6",
  sidebarPalette: "theme",
  sidebarColor: "#10b981",
  bubblePalette: "theme",
  bubbleColor: "#6366f1",
  glow: true,
  progressOrb: true,
  animationFps: "auto",
  beamSpeed: 1,
  intensity: 1,
  thickness: 2,
  halo: 55,
  focusRing: true,
  composerRadius: 0,
  composerStyle: "floating",
  hideVoiceButton: false,
  tint: 12,
  bubbleRadius: 0,
  bubbleWidth: 0,
  replyRule: false,
  messageLayout: "native",
  compactLayout: "compact",
  width: "native",
  headerStyle: "native",
  detailsWidth: "native",
  turnOutline: true,
  typeface: "native",
  textSize: 0,
  lineHeight: 0,
  weight: "auto",
  codeSize: 0,
  codeRadius: 0,
  codeWrap: "native",
  codeMaxHeight: 0,
  inlineCode: true,
  lineNumbers: false,
  expandThinking: false,
  collapseTools: false,
  selection: "both",
  sidebar: "sweep",
  sidebarDensity: "compact",
  sidebarFolders: "enhanced",
  projectColors: true,
  sidebarMonitor: true,
  sidebarMonitorKeepDone: true,
  sidebarFilter: true,
  sidebarDates: true,
  projectThreadLimit: "native",
  sidebarDividers: false,
  confirmArchive: true,
  hideLocalBadge: false,
  sidebarFontSize: 0,
  sidebarWidth: 0,
  rowRadius: 0,
  titleUnreadBadge: true,
  customCssEnabled: false,
  customCss: "",
};

export const presets = {
  soft: defaults,
  compact: {
    ...defaults,
    accentColor: "#3b82f6",
    beamPalette: "ocean",
    orbPalette: "ocean",
    sidebarPalette: "sky",
    compactLayout: "ultra",
    width: "wide",
    headerStyle: "compact",
    composerStyle: "minimal",
    textSize: 13,
    lineHeight: 1.45,
    codeSize: 12,
    codeMaxHeight: 440,
    bubbleRadius: 8,
    composerRadius: 12,
    codeRadius: 6,
    rowRadius: 5,
    thickness: 1.5,
    halo: 25,
    selection: "stripe",
    sidebar: "sweep",
    sidebarDensity: "ultra",
    sidebarFolders: "card",
    projectColors: true,
    sidebarDividers: true,
    hideLocalBadge: true,
    sidebarFontSize: 12,
    detailsWidth: "compact",
    tint: 12,
  },
  reading: {
    ...defaults,
    accentColor: "#d97706",
    beamPalette: "sunset",
    orbPalette: "sunset",
    sidebarPalette: "amber",
    bubblePalette: "warm",
    compactLayout: "native",
    width: "narrow",
    headerStyle: "glass",
    composerStyle: "floating",
    messageLayout: "editorial",
    typeface: "serif",
    textSize: 16,
    lineHeight: 1.8,
    tint: 9,
    bubbleWidth: 88,
    replyRule: true,
    intensity: 0.8,
    beamSpeed: 0.75,
    halo: 35,
    codeSize: 14,
    codeWrap: "wrap",
    selection: "tinted",
    sidebar: "inner",
    sidebarDensity: "native",
    sidebarFolders: "enhanced",
  },
  mineral: {
    ...defaults,
    accentColor: "#0d9488",
    beamPalette: "aurora",
    orbPalette: "aurora",
    sidebarPalette: "emerald",
    bubblePalette: "emerald",
    compactLayout: "compact",
    width: "balanced",
    headerStyle: "glass",
    composerStyle: "floating",
    messageLayout: "cards",
    tint: 10,
    bubbleRadius: 14,
    composerRadius: 16,
    codeRadius: 10,
    rowRadius: 8,
    selection: "pill",
    sidebar: "inner",
    sidebarDensity: "compact",
    sidebarFolders: "card",
    halo: 45,
  },
  neon: {
    ...defaults,
    accentColor: "#06b6d4",
    beamPalette: "neon",
    orbPalette: "neon",
    sidebarPalette: "aurora",
    bubblePalette: "violet",
    compactLayout: "compact",
    width: "wide",
    headerStyle: "glass",
    composerStyle: "glass",
    messageLayout: "cards",
    tint: 16,
    thickness: 2.5,
    halo: 80,
    beamSpeed: 1.25,
    focusRing: true,
    inlineCode: true,
    replyRule: true,
    selection: "both",
    sidebar: "border",
    sidebarDensity: "compact",
    sidebarFolders: "enhanced",
    rowRadius: 8,
  },
} satisfies Record<string, Appearance>;

export const appearanceStorage = "t3hud:styles:v2";
const legacyKey = "t3code-plugin:options:v1";
export const optionKeys = Object.keys(defaults) as (keyof Appearance)[];

export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!HEX_COLOR.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function projectPaletteFor(key: string): readonly [string, string] {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return PROJECT_PALETTES[Math.abs(hash) % PROJECT_PALETTES.length];
}

function valid(name: keyof Appearance, value: unknown) {
  if (typeof defaults[name] === "boolean") return typeof value === "boolean";
  if (name === "customCss") return typeof value === "string" && value.length <= MAX_CUSTOM_CSS;
  if ((colorKeys as readonly string[]).includes(name)) return normalizeHexColor(value) !== null;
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
    if (valid(name, data[name])) {
      const normalized = (colorKeys as readonly string[]).includes(name)
        ? normalizeHexColor(data[name])!
        : data[name];
      Object.assign(patch, { [name]: normalized });
    } else if (strict) throw new Error("Invalid appearance setting: " + name);
  }
  // Migrate previous boolean sidebarExpandFolders to projectThreadLimit.
  if (!Object.hasOwn(patch, "projectThreadLimit") && data.sidebarExpandFolders === true) {
    Object.assign(patch, { projectThreadLimit: "all" });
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
  const hud = data.tokens === undefined ? (data.t3hud === 1 ? prefs : {}) : data.tokens;
  if (
    !isPlainObject(hud) ||
    (hud.stats !== undefined && typeof hud.stats !== "boolean") ||
    (hud.mode !== undefined &&
      (typeof hud.mode !== "string" ||
        !["thread-details", "model-inline", "both", "off"].includes(hud.mode)))
  )
    throw new Error("Invalid HUD settings");
  const locale = prefs.locale;
  if (
    locale !== undefined &&
    (typeof locale !== "string" || (locale !== "auto" && !Object.hasOwn(LOCALE_OPTIONS, locale)))
  )
    throw new Error("Unsupported language");
  if (
    !Object.keys(options).length &&
    locale === undefined &&
    hud.stats === undefined &&
    hud.mode === undefined
  )
    throw new Error("No appearance settings");
  host.setOptions(options);
  if (typeof hud.mode === "string")
    host.setHudMode(hud.mode === "model-inline" ? "model-inline" : "thread-details");
  if (typeof hud.stats === "boolean") host.setShowTurnStats(hud.stats);
  if (typeof locale === "string") host.setLocalePreference(locale);
}
