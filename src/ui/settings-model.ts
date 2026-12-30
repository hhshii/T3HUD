import {
  choices,
  defaults,
  gradientStops,
  moduleKeys,
  presets,
  ranges,
  type Appearance,
  type AppearanceModule,
  type ColorKey,
  type PresetName,
} from "../core/preferences.ts";
import type { LookList, SavedLook } from "../core/saved-looks.ts";
import type { TranslatorFn } from "../core/types.ts";
import { MESSAGES, type MessageKey } from "./i18n.ts";

export type Translate = TranslatorFn<MessageKey>;
export type Setting = keyof Appearance;
export type RangeKey = keyof typeof ranges;

export const panes = {
  overview: "paneAppearance",
  composerModule: "composerModule",
  sidebarModule: "sidebarModule",
  chatModule: "chatModule",
  workspaceModule: "workspaceModule",
  tokens: "title",
} as const satisfies Record<string, MessageKey>;
export type Pane = keyof typeof panes;

export const customColors = {
  beamPalette: "beamColor",
  orbPalette: "orbColor",
  sidebarPalette: "sidebarColor",
  bubblePalette: "bubbleColor",
} as const;
export type Palette = keyof typeof customColors;

export function isGradientStop(key: Setting) {
  return gradientStops.some((stop) => stop === key);
}

export function colorChanges(color: ColorKey, value: string): Partial<Appearance> {
  if (isGradientStop(color)) return { beamPalette: "gradient", [color]: value };
  const palette = (Object.keys(customColors) as Palette[]).find(
    (key) => customColors[key] === color,
  );
  return palette ? { [palette]: "custom", [color]: value } : { [color]: value };
}

export const groups = [
  { pane: "overview", title: "themeColors", keys: ["accentColor"] },
  {
    pane: "composerModule",
    title: "motion",
    keys: [
      "glow",
      "beamPalette",
      "beamColor",
      ...gradientStops,
      "beamSpeed",
      "beamReverse",
      "intensity",
      "thickness",
      "halo",
    ],
  },
  {
    pane: "composerModule",
    title: "modeModelInline",
    keys: ["composerStyle", "focusRing", "hideVoiceButton", "composerRadius"],
  },
  {
    pane: "sidebarModule",
    title: "threads",
    keys: [
      "sidebarDensity",
      "selection",
      "sidebarFilter",
      "projectColors",
      "sidebarFontSize",
      "rowRadius",
      "sidebarDividers",
      "sidebarDates",
      "titleUnreadBadge",
    ],
  },
  {
    pane: "sidebarModule",
    title: "paneMotion",
    keys: ["sidebar", "sidebarPalette", "sidebarColor"],
  },
  { pane: "sidebarModule", title: "projects", keys: ["sidebarFolders", "projectThreadLimit"] },
  {
    pane: "chatModule",
    title: "messages",
    keys: [
      "compactLayout",
      "messageLayout",
      "bubblePalette",
      "bubbleColor",
      "tint",
      "replyRule",
      "lineHeight",
      "weight",
      "bubbleRadius",
      "bubbleWidth",
    ],
  },
  {
    pane: "chatModule",
    title: "codeAndTools",
    keys: ["lineNumbers", "inlineCode", "codeMaxHeight", "codeRadius", "expandThinking"],
  },
  { pane: "workspaceModule", title: "paneLayout", keys: ["headerStyle"] },
  {
    pane: "workspaceModule",
    title: "progressOrbTitle",
    keys: ["progressOrb", "orbPalette", "orbColor"],
  },
] as const satisfies readonly { pane: Pane; title: MessageKey; keys: readonly Setting[] }[];

const fineAdjustments = new Set<Setting>([
  "intensity",
  "thickness",
  "halo",
  "composerRadius",
  "hideVoiceButton",
  "sidebarFontSize",
  "rowRadius",
  "sidebarDividers",
  "sidebarDates",
  "titleUnreadBadge",
  "tint",
  "codeMaxHeight",
  "replyRule",
  "lineHeight",
  "weight",
  "bubbleRadius",
  "bubbleWidth",
  "codeRadius",
  "expandThinking",
]);

export const moduleHints = {
  modelPicker: "pickerHint",
  composerModule: "glowPreviewCaption",
  sidebarModule: "navigation",
  chatModule: "chatHint",
  workspaceModule: "workspaceHint",
} as const satisfies Record<AppearanceModule, MessageKey>;

export type Group = (typeof groups)[number];

export function choiceLabel(t: Translate, key: Setting, value: string) {
  if (key === "animationFps" && /^\d+$/.test(value)) return value + " FPS";
  if (key === "projectThreadLimit") {
    if (value === "all") return t("projectLimitAll");
    if (/^\d+$/.test(value)) return t("projectLimitItems", { count: value });
  }
  return /^\d+$/.test(value) ? value : t(value as MessageKey);
}

export function parentControl(group: Group) {
  const first = group.keys[0];
  return first === "glow" || first === "progressOrb" || first === "sidebar" ? first : undefined;
}

function normalize(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

export function matchesQuery(query: string, ...values: string[]) {
  if (!query) return true;
  const words = values.map(normalize);
  return query
    .trim()
    .split(/\s+/)
    .every((part) => words.some((value) => value.includes(normalize(part))));
}

function labels(t: Translate, key: MessageKey) {
  return [key, t(key), MESSAGES.en[key], MESSAGES.zh[key]];
}

function settingLabels(key: Setting, t: Translate) {
  const terms = labels(t, key);
  const custom = customColors[key as Palette];
  if (custom) terms.push(...labels(t, custom), "HEX");
  if (key === "beamPalette") terms.push(...gradientStops.flatMap((stop) => labels(t, stop)));
  if (key === "accentColor") terms.push("HEX");
  if (key === "glow")
    terms.push(
      ...labels(t, "glowPreviewCaption"),
      ...labels(t, "orbCompacting"),
      ...labels(t, "orbWaiting"),
    );
  if (key === "progressOrb") {
    for (const stage of [
      "orbSolving",
      "orbSearching",
      "orbWorking",
      "orbComposing",
      "orbCompacting",
      "orbConnecting",
    ] as const)
      terms.push(...labels(t, stage));
  }
  for (const value of choices[key as keyof typeof choices] ?? []) {
    terms.push(choiceLabel(t, key, value));
    if (!/^\d+$/.test(value)) terms.push(...labels(t, value as MessageKey));
  }
  return terms;
}

export function visibleControls(
  group: Group,
  options: Appearance,
  t: Translate,
  query: string,
  modified = false,
) {
  const keys: readonly Setting[] = group.keys;
  const parent = parentControl(group);
  if (!query && !modified && parent && (options[parent] === false || options[parent] === "off"))
    return [parent];
  const context = query
    ? [
        ...(group.pane === "chatModule" || group.pane === "composerModule"
          ? []
          : labels(t, panes[group.pane])),
        ...labels(t, group.title),
        ...(parent ? labels(t, parent) : []),
      ]
    : [];
  if (query && group.pane === "sidebarModule") context.push("侧边栏", "側邊欄");
  if (query && group.title === "messages") context.push(...labels(t, "layoutSection"));
  const whole = matchesQuery(query, ...context);
  const visible: Setting[] = [];
  for (const key of keys) {
    // Custom colors share a row group with their palette. Keep both reachable
    // when a saved custom color is dormant behind a different selection.
    if (key !== "accentColor" && key.endsWith("Color")) continue;
    const custom = customColors[key as Palette];
    const savedColor = custom && options[custom] !== defaults[custom];
    const savedGradient =
      key === "beamPalette" && gradientStops.some((stop) => options[stop] !== defaults[stop]);
    if (modified && options[key] === defaults[key] && !savedColor && !savedGradient) continue;
    if (!whole && !matchesQuery(query, ...context, ...settingLabels(key, t))) continue;
    visible.push(key);
    if (
      custom &&
      (options[key] === "custom" ||
        (modified && savedColor) ||
        (!whole && matchesQuery(query, ...labels(t, custom), "HEX")))
    )
      visible.push(custom);
    if (
      key === "beamPalette" &&
      (options.beamPalette === "gradient" ||
        (modified && savedGradient) ||
        (!whole &&
          matchesQuery(
            query,
            ...labels(t, "gradient"),
            ...gradientStops.flatMap((stop) => labels(t, stop)),
          )))
    ) {
      visible.push(...gradientStops);
    }
  }
  if (visible.length && parent && !visible.includes(parent)) visible.unshift(parent);
  return visible;
}

export function matchesSavedLook(query: string, t: Translate, look: SavedLook) {
  return matchesQuery(query, ...labels(t, "presets"), ...labels(t, "saveLook"), look.name);
}

export function matchesPresets(query: string, t: Translate, looks: LookList = []) {
  if (!query) return true;
  return (
    matchesQuery(
      query,
      ...labels(t, "presets"),
      ...labels(t, "saveLook"),
      ...presetNames.flatMap((name) => [...labels(t, name), presets[name].accentColor]),
    ) || looks.some((look) => matchesSavedLook(query, t, look))
  );
}

export function matchesTokens(query: string, t: Translate, models: readonly string[] = []) {
  const keys = [
    "tokenStats",
    "turnStatsToggle",
    "modelHistory",
    "displayMode",
    "modeThreadDetails",
    "modeModelInline",
    "sessionContext",
    "sessionCache",
  ] as const;
  return matchesQuery(
    query,
    "TPS tok/s TTFT Token",
    ...keys.flatMap((key) => labels(t, key)),
    ...models,
  );
}

export function matchesGeneral(
  key: "enabled" | "language" | "animationFps" | "settingsImport" | "settingsExport",
  query: string,
  t: Translate,
) {
  return matchesQuery(
    query,
    ...(key === "animationFps" ? settingLabels(key, t) : labels(t, key)),
    key === "settingsImport" || key === "settingsExport" ? "JSON" : "",
  );
}

export function matchesModule(id: AppearanceModule, query: string, t: Translate) {
  const features: MessageKey[] =
    id === "modelPicker"
      ? ["locateModel", "fastMode"]
      : id === "chatModule"
        ? ["foldCode", "pinColumn"]
        : [];
  return matchesQuery(
    query,
    ...labels(t, id),
    ...labels(t, moduleHints[id]),
    ...features.flatMap((key) => labels(t, key)),
    ...labels(t, "modules"),
  );
}

// Only controls with an effect in this window appear during normal browsing.
// Search and Modified can still reach saved preferences for another layout.
export function settingsPage(
  pane: Pane,
  options: Appearance,
  t: Translate,
  query: string,
  modified: boolean,
  folders: boolean,
) {
  const filtering = !!query || modified;
  const advanced: Setting[] = [];
  const sections: { group: Group; visible: Setting[] }[] = [];
  const disabledParents = new Set<AppearanceModule>();
  for (const group of groups) {
    if (!filtering && group.pane !== pane) continue;
    if (group.title === "projects" && !folders && !modified) continue;
    const visible = visibleControls(group, options, t, query, modified);
    if (!visible.length) continue;
    if (filtering && group.pane !== "overview" && !options[group.pane])
      disabledParents.add(group.pane);
    if (filtering) sections.push({ group, visible });
    else {
      const primary = visible.filter((key) => !fineAdjustments.has(key));
      advanced.push(...visible.filter((key) => fineAdjustments.has(key)));
      if (primary.length) sections.push({ group, visible: primary });
    }
  }
  const modules = moduleKeys.filter((id) => {
    if (!filtering) return pane === "overview";
    return disabledParents.has(id) || ((!modified || !options[id]) && matchesModule(id, query, t));
  });
  return { sections, modules, advanced };
}

export function settingsMatch(
  query: string,
  t: Translate,
  options: Appearance,
  looks: LookList = [],
  folders = true,
) {
  if (!query.trim()) return null;
  for (const group of groups) {
    if (group.title === "projects" && !folders) continue;
    const keys = visibleControls(group, options, t, query);
    if (keys.length) {
      const direct = keys.find((key) => matchesQuery(query, ...labels(t, key)));
      return t(direct ?? group.title);
    }
  }
  const matchingModule = moduleKeys.find((id) => matchesModule(id, query, t));
  if (matchingModule) return t(matchingModule);
  if (matchesTokens(query, t)) return t("tokenStats");
  if (matchesPresets(query, t, looks)) return t("presets");
  for (const key of [
    "enabled",
    "language",
    "animationFps",
    "settingsImport",
    "settingsExport",
  ] as const) {
    if (matchesGeneral(key, query, t)) return t(key);
  }
  return null;
}

export function resetChanges({ keys }: { keys: readonly Setting[] }) {
  return Object.fromEntries(keys.map((key) => [key, defaults[key]])) as Partial<Appearance>;
}

export const presetNames = Object.keys(presets) as PresetName[];

export function rangeValue(key: RangeKey, value: number) {
  const range = ranges[key];
  if ("native" in range && value === 0) return "T3";
  const amount = key === "intensity" ? value * 100 : value;
  return Number(amount.toFixed(2)) + range.unit;
}

export function readRangeInput(key: RangeKey, text: string): number | null {
  const range = ranges[key];
  const raw = text.trim().toLowerCase().replace(",", ".");
  const unit = range.unit === "×" && raw.endsWith("x") ? "x" : range.unit;
  const input = raw.endsWith(unit) ? raw.slice(0, -unit.length).trimEnd() : raw;
  if ("native" in range && /^(T3|0)$/i.test(input)) return 0;
  if (!/^(?:\d*\.)?\d+$/.test(input)) return null;
  const n = Number(input) / (key === "intensity" ? 100 : 1);
  if (n < range.min || n > range.max) return null;
  const precise = Number((Math.round(n / range.step) * range.step).toFixed(2));
  return precise === n ? n : null;
}

export function readColorInput(text: string) {
  const hex = text.trim().replace(/^#/, "");
  if (!/^(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(hex)) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return "#" + full.toLowerCase();
}
