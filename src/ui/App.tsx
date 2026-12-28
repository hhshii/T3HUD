import { render } from "preact";
import type { PluginContext } from "../core/types.ts";
import { MESSAGES } from "./i18n.ts";
import { installSettingsNavigation, openSettings } from "./settings-navigation.ts";
import { Preferences } from "./Preferences.tsx";
import { installComposerGlow } from "./composer-glow.ts";
import { installTokenStats } from "./token-mounts.tsx";
import { appearanceStyles } from "../core/appearance.ts";
import "./styles.css";
import "./settings.css";

export function installAppearance(host: PluginContext) {
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.documentElement;
  const t = host.createTranslator(MESSAGES);
  const glow = installComposerGlow();
  installTokenStats(host, signal);
  let settings: HTMLElement | undefined;
  const renderPage = () => {
    if (settings) render(<Preferences host={host} t={t} />, settings);
  };
  installSettingsNavigation(
    (node) => {
      settings = node;
      renderPage();
    },
    (node) => {
      render(null, node);
      settings = undefined;
    },
    signal,
  );
  const applied = new Map<string, string>();
  function paint() {
    const options = host.getOptions();
    const styles = appearanceStyles(options);
    for (const [name, previous] of applied) {
      if (styles.has(name)) continue;
      if (name.startsWith("--")) {
        if (root.style.getPropertyValue(name) === previous) root.style.removeProperty(name);
      } else if (root.getAttribute(name) === previous) root.removeAttribute(name);
      applied.delete(name);
    }
    for (const [name, value] of styles) {
      if (applied.get(name) === value) continue;
      if (name.startsWith("--")) root.style.setProperty(name, value);
      else root.setAttribute(name, value);
      applied.set(name, value);
    }
    glow.setEnabled(options.enabled && options.glow);
    renderPage();
  }
  host.subscribeHud(paint);
  host.onLocaleChange(renderPage);
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        !event.altKey ||
        event.code !== "KeyT" ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      event.preventDefault();
      openSettings();
    },
    { signal },
  );
  paint();
  return () => {
    controller.abort();
    glow.dispose();
    for (const name of applied.keys()) {
      if (name.startsWith("--")) root.style.removeProperty(name);
      else root.removeAttribute(name);
    }
  };
}
