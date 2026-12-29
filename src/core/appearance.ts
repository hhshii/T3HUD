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

// Only set overrides that the user selected, while always keeping T3HUD's
// theme accent and motion colors independent of T3's own theme color.
export function appearanceStyles(options: Appearance) {
  const styles = new Map<string, string>();
  if (!options.enabled) return styles;

  // Independent plugin theme color (never coupled to T3's --app-theme-accent/--primary).
  styles.set("--t3p-theme", options.accentColor);
  styles.set("--t3p-bubble-color", resolveBubbleColor(options));
  if (options.progressOrb) styles.set("--t3p-orb-color", resolveOrbColors(options)[0]);

  const [beam1, beam2, beam3] = resolveBeamColors(options);
  styles.set("--t3p-beam-c1", beam1);
  styles.set("--t3p-beam-c2", beam2);
  styles.set("--t3p-beam-c3", beam3);

  const [side1, side2] = resolveSidebarColors(options);
  styles.set("--t3p-sidebar-c1", side1);
  styles.set("--t3p-sidebar-c2", side2);

  const fps = resolveAnimationFps(options.animationFps);
  if (fps > 0) {
    styles.set("data-t3p-fps", String(fps));
    styles.set("--t3p-fps-steps", String(Math.max(12, Math.round(fps * (3 / options.beamSpeed)))));
  }

  if (options.glow) {
    if (options.beamReverse) styles.set("data-t3p-reverse-beam", "");
    styles.set("--t3p-lap-duration", `${3 / options.beamSpeed}s`);
    styles.set("data-t3p-lap-duration", "");
    styles.set("--t3p-beam-intensity", String(options.intensity));
    styles.set("data-t3p-beam-intensity", "");
    styles.set("--t3p-beam-width", `${options.thickness}px`);
    styles.set("data-t3p-beam-width", "");
    styles.set("--t3p-halo", String(options.halo / 100));
    styles.set("data-t3p-halo", "");
    if (options.halo === 0) styles.set("data-t3p-no-halo", "");
  }

  if (options.focusRing) styles.set("data-t3p-focus", "");
  if (options.composerStyle !== "native")
    styles.set("data-t3p-composer-style", options.composerStyle);
  if (options.hideVoiceButton) styles.set("data-t3p-hide-voice", "");
  if (options.replyRule) styles.set("data-t3p-reply-rule", "");
  if (options.messageLayout !== "native")
    styles.set("data-t3p-message-layout", options.messageLayout);
  if (options.compactLayout !== "native")
    styles.set("data-t3p-compact-layout", options.compactLayout);
  if (options.headerStyle !== "native") styles.set("data-t3p-header-style", options.headerStyle);
  if (options.inlineCode) styles.set("data-t3p-inline-code", "");
  if (options.lineNumbers) styles.set("data-t3p-numbers", "");
  if (options.selection !== "native") styles.set("data-t3p-selection", options.selection);
  if (options.sidebar !== "off") styles.set("data-t3p-sidebar", options.sidebar);
  if (options.sidebarDensity !== "native")
    styles.set("data-t3p-sidebar-density", options.sidebarDensity);
  if (options.sidebarFolders !== "native")
    styles.set("data-t3p-sidebar-folders", options.sidebarFolders);
  if (options.projectColors) styles.set("data-t3p-project-colors", "");
  if (options.sidebarDividers) styles.set("data-t3p-sidebar-dividers", "");

  if (options.weight !== "auto") {
    styles.set("--t3p-weight", options.weight);
    styles.set("data-t3p-weight", "");
  }
  if (options.lineHeight) {
    styles.set("--t3p-leading", String(options.lineHeight));
    styles.set("data-t3p-leading", "");
  }
  if (options.tint) {
    styles.set("--t3p-tint", `${options.tint}%`);
    styles.set("data-t3p-tint", "");
  }
  if (options.bubbleWidth) {
    styles.set("--t3p-bubble-width", `${options.bubbleWidth}%`);
    styles.set("data-t3p-bubble-width", "");
  }
  if (options.bubbleRadius) {
    styles.set("--t3p-bubble-radius", `${options.bubbleRadius}px`);
    styles.set("data-t3p-bubble-radius", "");
  }
  if (options.composerRadius) {
    styles.set("--t3p-composer-radius", `${options.composerRadius}px`);
    styles.set("data-t3p-composer-radius", "");
  }
  if (options.rowRadius) {
    styles.set("--t3p-row-radius", `${options.rowRadius}px`);
    styles.set("data-t3p-row-radius", "");
  }
  if (options.sidebarFontSize) {
    styles.set("--t3p-sidebar-font-size", `${options.sidebarFontSize}px`);
    styles.set("data-t3p-sidebar-font-size", "");
  }
  if (options.codeRadius) {
    styles.set("--t3p-code-radius", `${options.codeRadius}px`);
    styles.set("data-t3p-code-radius", "");
  }
  if (options.codeMaxHeight) {
    styles.set("--t3p-code-max-height", `${options.codeMaxHeight}px`);
    styles.set("data-t3p-code-max-height", "");
  }
  return styles;
}
