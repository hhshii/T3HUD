import { render } from "preact";
import type { PluginContext } from "../core/types.ts";
import { MESSAGES } from "./i18n.ts";
import { installSettingsNavigation, openSettings } from "./settings-navigation.ts";
import { Preferences } from "./Preferences.tsx";
import { installComposerGlow } from "./composer-glow.ts";
import { installSidebarEnhancer } from "./sidebar-enhancer.ts";
import { installLayoutEnhancer } from "./layout-enhancer.ts";
import { installProgressOrb } from "./progress-orb.ts";
import { createCompactionTracker } from "./compaction-state.ts";
import { appearanceStyles, resolveAnimationFps, resolveOrbColors } from "../core/appearance.ts";
import "./appearance.css";
import "./settings.css";

const CUSTOM_CSS_ID = "t3p-custom-css";

export function installAppearance(host: PluginContext) {
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.documentElement;
  const t = host.createTranslator(MESSAGES);
  const compaction = createCompactionTracker(host);
  const glow = installComposerGlow(compaction);
  const sidebar = installSidebarEnhancer(
    () => ({
      all: t("filterAll"),
      running: t("filterRunning"),
      pinned: t("filterPinned"),
      attention: t("filterAttention"),
      collapseFolders: t("collapseFolders"),
      expandFolders: t("expandFolders"),
      emptyFilter: t("filterEmpty"),
      showAll: t("filterShowAll"),
      filterAria: t("sidebarFilter"),
      monitorTitle: t("monitorTitle"),
      monitorRunning: t("monitorRunning"),
      monitorWaiting: t("monitorWaiting"),
      monitorCompacting: t("monitorCompacting"),
      monitorDone: t("monitorDone"),
      monitorClearDone: t("monitorClearDone"),
      folderShowMore: (count) => t("folderShowMore", { count }),
      folderShowLess: t("folderShowLess"),
      confirmArchiveTitle: t("confirmArchiveTitle"),
      confirmArchiveBody: (name) => t("confirmArchiveBody", { name }),
      confirmArchiveCancel: t("confirmArchiveCancel"),
      confirmArchiveOk: t("confirmArchiveOk"),
    }),
    compaction,
  );
  const layout = installLayoutEnhancer(() => ({
    outlineTitle: t("outlineTitle"),
    turnLabel: (index) => t("outlineTurn", { index }),
  }));
  const orb = installProgressOrb(
    () => ({
      title: t("progressOrbTitle"),
      stages: {
        solving: t("orbSolving"),
        searching: t("orbSearching"),
        working: t("orbWorking"),
        composing: t("orbComposing"),
        compacting: t("orbCompacting"),
        connecting: t("orbConnecting"),
      },
      waiting: t("orbWaiting"),
      idle: t("orbIdle"),
      steps: (completed, total) => t("orbSteps", { completed, total }),
    }),
    compaction,
  );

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
        if (root.style.getPropertyValue(name).trim() === previous) root.style.removeProperty(name);
      } else if (root.getAttribute(name) === previous) root.removeAttribute(name);
      applied.delete(name);
    }
    for (const [name, value] of styles) {
      if (name.startsWith("--")) {
        if (applied.get(name) !== value || root.style.getPropertyValue(name).trim() !== value) {
          root.style.setProperty(name, value);
        }
      } else if (applied.get(name) !== value || root.getAttribute(name) !== value) {
        root.setAttribute(name, value);
      }
      applied.set(name, value);
    }
    glow.setEnabled(options.enabled && options.glow);
    sidebar.configure({
      enabled: options.enabled,
      filter: options.sidebarFilter,
      dates: options.sidebarDates,
      projectColors: options.projectColors,
      monitor: options.sidebarMonitor,
      monitorKeepDone: options.sidebarMonitorKeepDone,
      projectThreadLimit: options.projectThreadLimit,
      confirmArchive: options.confirmArchive,
      hideLocalBadge: options.hideLocalBadge,
      unreadBadge: options.titleUnreadBadge,
    });
    layout.configure({
      enabled: options.enabled,
      turnOutline: options.turnOutline,
      expandThinking: options.expandThinking,
      collapseTools: options.collapseTools,
    });
    orb.configure({
      enabled: options.enabled && options.progressOrb,
      colors: resolveOrbColors(options),
      fps: resolveAnimationFps(options.animationFps),
    });
    syncCustomCss(options.enabled && options.customCssEnabled, options.customCss);
    renderPage();
  }
  host.subscribeHud(paint);
  host.onLocaleChange(() => {
    sidebar.refreshLabels();
    layout.refreshLabels();
    orb.refreshLabels();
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
    orb.dispose();
    compaction.dispose();
    syncCustomCss(false, "");
    for (const name of applied.keys()) {
      if (name.startsWith("--")) root.style.removeProperty(name);
      else root.removeAttribute(name);
    }
  };
}
