import {
  BEAM_PALETTES,
  BUBBLE_PALETTES,
  SIDEBAR_PALETTES,
  type Appearance,
} from "./preferences.ts";

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.replace("#", "").trim();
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
  return `#${ch(ar, br)}${ch(ag, bg)}${ch(ab, bb)}`;
}

export function resolveBeamColors(options: Appearance): [string, string, string] {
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

// Only set overrides that the user selected, while always keeping T3HUD's
// theme accent and motion colors independent of T3's own theme color.
export function appearanceStyles(options: Appearance) {
  const styles = new Map<string, string>();
  if (!options.enabled) return styles;
  const setVar = (name: string, value: string | number, unit = "") => {
    styles.set("--t3p-" + name, value + unit);
  };
  const add = (name: string, value: string | number, unit = "") => {
    setVar(name, value, unit);
    styles.set("data-t3p-" + name, "");
  };
  const flag = (name: string, value: string | boolean) => {
    if (value && value !== "native" && value !== "off")
      styles.set("data-t3p-" + name, value === true ? "" : value);
  };

  // Independent plugin theme color (never coupled to T3's --app-theme-accent/--primary).
  setVar("theme", options.accentColor);
  setVar("bubble-color", resolveBubbleColor(options));

  const [beam1, beam2, beam3] = resolveBeamColors(options);
  setVar("beam-c1", beam1);
  setVar("beam-c2", beam2);
  setVar("beam-c3", beam3);

  const [side1, side2] = resolveSidebarColors(options);
  setVar("sidebar-c1", side1);
  setVar("sidebar-c2", side2);

  const fps = resolveAnimationFps(options.animationFps);
  if (fps > 0) {
    styles.set("data-t3p-fps", String(fps));
    setVar("fps-steps", Math.max(12, Math.round(fps * (3 / options.beamSpeed))));
  }

  if (options.glow) {
    add("lap-duration", 3 / options.beamSpeed, "s");
    add("beam-intensity", options.intensity);
    add("beam-width", options.thickness, "px");
    add("halo", options.halo / 100);
  }

  flag("focus", options.focusRing);
  flag("composer-style", options.composerStyle);
  flag("hide-voice", options.hideVoiceButton);
  flag("reply-rule", options.replyRule);
  flag("message-layout", options.messageLayout);
  flag("compact-layout", options.compactLayout);
  flag("header-style", options.headerStyle);
  flag("details-width", options.detailsWidth);
  flag("inline-code", options.inlineCode);
  flag("numbers", options.lineNumbers);
  flag("code-wrap", options.codeWrap);
  flag("selection", options.selection);
  flag("sidebar", options.sidebar);
  flag("sidebar-density", options.sidebarDensity);
  flag("sidebar-folders", options.sidebarFolders);
  flag("project-colors", options.projectColors);
  flag("sidebar-dividers", options.sidebarDividers);
  flag("width", options.width);
  flag("typeface", options.typeface);

  if (options.weight !== "auto") add("weight", options.weight);
  if (options.lineHeight) add("leading", options.lineHeight);
  if (options.tint) add("tint", options.tint, "%");
  if (options.bubbleWidth) add("bubble-width", options.bubbleWidth, "%");
  if (options.bubbleRadius) add("bubble-radius", options.bubbleRadius, "px");
  if (options.composerRadius) add("composer-radius", options.composerRadius, "px");
  if (options.rowRadius) add("row-radius", options.rowRadius, "px");
  if (options.sidebarFontSize) add("sidebar-font-size", options.sidebarFontSize, "px");
  if (options.sidebarWidth) add("sidebar-width", options.sidebarWidth, "px");
  if (options.textSize) add("text-size", options.textSize, "px");
  if (options.codeSize) add("code-size", options.codeSize, "px");
  if (options.codeRadius) add("code-radius", options.codeRadius, "px");
  if (options.codeMaxHeight) add("code-max-height", options.codeMaxHeight, "px");
  return styles;
}
