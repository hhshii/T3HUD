import { render } from "preact";
import type { PluginContext } from "../core/types.ts";
import { MESSAGES } from "./i18n.ts";
import { installSettingsNavigation, openSettings } from "./settings-navigation.ts";
import { Preferences } from "./Preferences.tsx";
import { installComposerGlow } from "./composer-glow.ts";
import { installSidebarEnhancer } from "./sidebar-enhancer.ts";
import { installLayoutEnhancer } from "./layout-enhancer.ts";
import { appearanceStyles } from "../core/appearance.ts";
import "./appearance.css";
import "./settings.css";

const CUSTOM_CSS_ID = "t3p-custom-css";

export function installAppearance(host: PluginContext) {
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.documentElement;
  const t = host.createTranslator(MESSAGES);
  const glow = installComposerGlow();
  const sidebar = installSidebarEnhancer(() => ({
    all: t("filterAll"),
    running: t("filterRunning"),
    pinned: t("filterPinned"),
    attention: t("filterAttention"),
    collapseFolders: t("collapseFolders"),
    expandFolders: t("expandFolders"),
    emptyFilter: t("filterEmpty"),
    showAll: t("filterShowAll"),
    filterAria: t("sidebarFilter"),
  }));
  const layout = installLayoutEnhancer(() => ({
    outlineTitle: t("outlineTitle"),
    turnLabel: (index) => t("outlineTurn", { index }),
  }));

  let customStyleEl: HTMLStyleElement | null = null;
  let settings: HTMLElement | undefined;

  const syncCustomCss = (enabled: boolean, css: string) => {
    const text = enabled ? css.trim() : "";
    if (!text) {
      customStyleEl?.remove();
      customStyleEl = null;
      return;
    }
    if (!customStyleEl) {
      customStyleEl = document.createElement("style");
      customStyleEl.id = CUSTOM_CSS_ID;
      document.head.append(customStyleEl);
    }
    if (customStyleEl.textContent !== text) customStyleEl.textContent = text;
  };

  const renderPage = () => {
    if (settings)
      render(<Preferences host={host} t={t} onPreviewGlow={() => glow.preview(4000)} />, settings);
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
    sidebar.configure({
      enabled: options.enabled,
      filter: options.sidebarFilter,
      dates: options.sidebarDates,
      expandFolders: options.sidebarExpandFolders,
      unreadBadge: options.titleUnreadBadge,
    });
    layout.configure({
      enabled: options.enabled,
      turnOutline: options.turnOutline,
      expandThinking: options.expandThinking,
      collapseTools: options.collapseTools,
    });
    syncCustomCss(options.enabled && options.customCssEnabled, options.customCss);
    renderPage();
  }
  host.subscribeHud(paint);
  host.onLocaleChange(() => {
    sidebar.refreshLabels();
    layout.refreshLabels();
    renderPage();
  });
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
    sidebar.dispose();
    layout.dispose();
    syncCustomCss(false, "");
    for (const name of applied.keys()) {
      if (name.startsWith("--")) root.style.removeProperty(name);
      else root.removeAttribute(name);
    }
  };
}
