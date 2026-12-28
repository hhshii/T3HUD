import type { Appearance } from "./preferences.ts";

// Only set overrides that the user selected. T3 can continue changing its own
// theme, font and width variables underneath the extension.
export function appearanceStyles(options: Appearance) {
  const styles = new Map<string, string>();
  if (!options.enabled) return styles;
  const add = (name: string, value: string | number, unit = "") => {
    styles.set("--t3p-" + name, value + unit);
    styles.set("data-t3p-" + name, "");
  };
  const flag = (name: string, value: string | boolean) => {
    if (value && value !== "native" && value !== "off")
      styles.set("data-t3p-" + name, value === true ? "" : value);
  };
  if (options.glow) {
    add("lap-duration", 3 / options.beamSpeed, "s");
    add("beam-intensity", options.intensity);
    add("beam-width", options.thickness, "px");
    add("halo", options.halo / 100);
  }
  flag("focus", options.focusRing);
  flag("reply-rule", options.replyRule);
  flag("inline-code", options.inlineCode);
  flag("numbers", options.lineNumbers);
  flag("code-wrap", options.codeWrap);
  flag("selection", options.selection);
  flag("sidebar", options.sidebar);
  flag("width", options.width);
  flag("typeface", options.typeface);
  if (options.weight !== "auto") add("weight", options.weight);
  if (options.lineHeight) add("leading", options.lineHeight);
  if (options.tint) add("tint", options.tint, "%");
  if (options.bubbleWidth) add("bubble-width", options.bubbleWidth, "%");
  if (options.bubbleRadius) add("bubble-radius", options.bubbleRadius, "px");
  if (options.composerRadius) add("composer-radius", options.composerRadius, "px");
  if (options.rowRadius) add("row-radius", options.rowRadius, "px");
  if (options.textSize) add("text-size", options.textSize, "px");
  if (options.codeSize) add("code-size", options.codeSize, "px");
  if (options.codeRadius) add("code-radius", options.codeRadius, "px");
  return styles;
}
