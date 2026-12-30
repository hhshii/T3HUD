import {
  BEAM_PALETTES,
  BUBBLE_PALETTES,
  SIDEBAR_PALETTES,
  type Appearance,
} from "./preferences.ts";

const hexMixCache = new Map<string, string>();

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const key = `${hexA}|${hexB}|${ratioB}`;
  const cached = hexMixCache.get(key);
  if (cached !== undefined) return cached;
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
    const n = Number.parseInt(clean, 16);
    if (clean.length !== 6 || !Number.isFinite(n)) return [99, 102, 241];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [ar, ag, ab] = parse(hexA);
  const [br, bg, bb] = parse(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  const ch = (a: number, b: number) =>
    Math.round(a + (b - a) * t)
      .toString(16)
      .padStart(2, "0");
  const out = `#${ch(ar, br)}${ch(ag, bg)}${ch(ab, bb)}`;
  if (hexMixCache.size > 256) hexMixCache.clear();
  hexMixCache.set(key, out);
  return out;
}

export function resolveBeamColors(options: Appearance): [string, string, string] {
  if (options.beamPalette === "gradient") {
    return [options.beamStartColor, options.beamMiddleColor, options.beamEndColor];
  }
  if (options.beamPalette === "theme") {
    const c = options.accentColor;
    return [c, mixHex(c, "#ffffff", 0.34), c];
  }
  if (options.beamPalette === "custom") {
    const c = options.beamColor;
    return [c, mixHex(c, "#ffffff", 0.34), c];
  }
  const stops = BEAM_PALETTES[options.beamPalette];
  return [stops[0], stops[1], stops[2]];
}

export function resolveOrbColors(options: Appearance): [string, string, string] {
  if (options.orbPalette === "theme") {
    const c = options.accentColor;
    return [c, c, c];
  }
  if (options.orbPalette === "custom") {
    const c = options.orbColor;
    return [c, c, c];
  }
  const stops = BEAM_PALETTES[options.orbPalette];
  return [stops[0], stops[1], stops[2]];
}

export function resolveSidebarColors(options: Appearance): [string, string] {
  if (options.sidebarPalette === "theme") {
    const c = options.accentColor;
    return [c, mixHex(c, "#ffffff", 0.32)];
  }
  if (options.sidebarPalette === "custom") {
    const c = options.sidebarColor;
    return [c, mixHex(c, "#ffffff", 0.32)];
  }
  const stops = SIDEBAR_PALETTES[options.sidebarPalette];
  return [stops[0], stops[1]];
}

export function resolveBubbleColor(options: Appearance): string {
  if (options.bubblePalette === "theme") return options.accentColor;
  if (options.bubblePalette === "custom") return options.bubbleColor;
  return BUBBLE_PALETTES[options.bubblePalette];
}

export function resolveAnimationFps(fps: Appearance["animationFps"]): number {
  if (fps === "auto") return 0;
  const parsed = Number(fps);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

type StyleMap = Map<string, string>;

function setMeasurement(styles: StyleMap, key: string, value: number, unit = "px") {
  if (!value) return;
  styles.set("--t3p-" + key, value + unit);
  styles.set("data-t3p-" + key, "");
}

function composerStyles(styles: StyleMap, options: Appearance) {
  styles.set("data-t3p-composer", "");
  if (options.focusRing) styles.set("data-t3p-focus", "");
  if (options.composerStyle !== "native")
    styles.set("data-t3p-composer-style", options.composerStyle);
  if (options.hideVoiceButton) styles.set("data-t3p-hide-voice", "");
  setMeasurement(styles, "composer-radius", options.composerRadius);
  if (!options.glow) return;

  const [start, middle, end] = resolveBeamColors(options);
  styles.set("--t3p-beam-c1", start);
  styles.set("--t3p-beam-c2", middle);
  styles.set("--t3p-beam-c3", end);
  if (options.beamReverse) styles.set("data-t3p-reverse-beam", "");
  styles.set("--t3p-lap-duration", 3 / options.beamSpeed + "s");
  styles.set("--t3p-beam-intensity", String(options.intensity));
  styles.set("--t3p-beam-width", options.thickness + "px");
  styles.set("--t3p-halo", String(options.halo / 100));
  if (options.halo === 0) styles.set("data-t3p-no-halo", "");
}

function sidebarStyles(styles: StyleMap, options: Appearance) {
  styles.set("data-t3p-navigation", "");
  const [first, second] = resolveSidebarColors(options);
  styles.set("--t3p-sidebar-c1", first);
  styles.set("--t3p-sidebar-c2", second);
  if (options.selection !== "native") styles.set("data-t3p-selection", options.selection);
  if (options.sidebar !== "off") styles.set("data-t3p-sidebar", options.sidebar);
  if (options.sidebarDensity !== "native")
    styles.set("data-t3p-sidebar-density", options.sidebarDensity);
  if (options.sidebarFolders !== "native")
    styles.set("data-t3p-sidebar-folders", options.sidebarFolders);
  if (options.projectColors) styles.set("data-t3p-project-colors", "");
  if (options.sidebarDividers) styles.set("data-t3p-sidebar-dividers", "");
  setMeasurement(styles, "row-radius", options.rowRadius);
  setMeasurement(styles, "sidebar-font-size", options.sidebarFontSize);
}

function chatStyles(styles: StyleMap, options: Appearance) {
  styles.set("data-t3p-chat", "");
  styles.set("--t3p-bubble-color", resolveBubbleColor(options));
  if (options.replyRule) styles.set("data-t3p-reply-rule", "");
  if (options.messageLayout !== "native")
    styles.set("data-t3p-message-layout", options.messageLayout);
  if (options.compactLayout !== "native")
    styles.set("data-t3p-compact-layout", options.compactLayout);
  if (options.inlineCode) styles.set("data-t3p-inline-code", "");
  if (options.lineNumbers) styles.set("data-t3p-numbers", "");
  if (options.weight !== "auto") {
    styles.set("--t3p-weight", options.weight);
    styles.set("data-t3p-weight", "");
  }
  setMeasurement(styles, "leading", options.lineHeight, "");
  setMeasurement(styles, "tint", options.tint, "%");
  setMeasurement(styles, "bubble-width", options.bubbleWidth, "%");
  setMeasurement(styles, "bubble-radius", options.bubbleRadius);
  setMeasurement(styles, "code-radius", options.codeRadius);
  setMeasurement(styles, "code-max-height", options.codeMaxHeight);
}

export function appearanceStyles(options: Appearance) {
  const styles: StyleMap = new Map();
  if (!options.enabled) return styles;
  styles.set("data-t3p-active", "");
  styles.set("--t3p-theme", options.accentColor);
  if (options.modelPicker) styles.set("data-t3p-picker", "");
  if (options.composerModule) composerStyles(styles, options);
  if (options.sidebarModule) sidebarStyles(styles, options);
  if (options.chatModule) chatStyles(styles, options);
  if (options.workspaceModule) {
    styles.set("data-t3p-workspace", "");
    if (options.headerStyle !== "native") styles.set("data-t3p-header-style", options.headerStyle);
    if (options.progressOrb) styles.set("--t3p-orb-color", resolveOrbColors(options)[0]);
  }
  const fps = resolveAnimationFps(options.animationFps);
  if (fps > 0 && (options.composerModule || options.sidebarModule)) {
    styles.set("data-t3p-fps", String(fps));
    styles.set("--t3p-fps-steps", String(Math.max(12, Math.round(fps * (3 / options.beamSpeed)))));
  }
  return styles;
}
