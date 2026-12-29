import { render } from "preact";
import type { PluginContext } from "../core/types.ts";
import { MESSAGES } from "./i18n.ts";
import { installSettingsNavigation, openSettings } from "./settings-navigation.ts";
import { Preferences } from "./Preferences.tsx";
import { paneIds, panes, settingsMatch, type Pane } from "./settings-model.ts";
import { safeCall } from "../core/rpc.ts";
import { createLookLibrary, looksStorage } from "../core/saved-looks.ts";
import { installComposerGlow, type GlowPreviewState } from "./composer-glow.ts";
import { installSidebarEnhancer } from "./sidebar-enhancer.ts";
import { installLayoutEnhancer } from "./layout-enhancer.ts";
import { installProgressOrb } from "./progress-orb.ts";
import { createCompactionTracker } from "./compaction-state.ts";
import { createDomObserverHub } from "./dom-observer.ts";
import { appearanceStyles, resolveAnimationFps, resolveOrbColors } from "../core/appearance.ts";
import "./appearance.css";
import "./settings.css";

export function installAppearance(host: PluginContext) {
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.documentElement;
  const t = host.createTranslator(MESSAGES);
  const domHub = createDomObserverHub();
  const compaction = createCompactionTracker(host);
  const glow = installComposerGlow(compaction, domHub);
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
      folderShowMore: (count) => t("folderShowMore", { count }),
      folderShowLess: t("folderShowLess"),
    }),
    compaction,
    domHub,
  );
  const layout = installLayoutEnhancer(domHub);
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
    domHub,
  );

  // Pause all CSS decorative animations whenever the document is hidden/minimized.
  const syncPaused = () => root.toggleAttribute("data-t3p-paused", document.hidden);
  document.addEventListener("visibilitychange", syncPaused, { signal });
  syncPaused();

  let settings: HTMLElement | undefined;
  const savedPane = safeCall(() => host.storage?.getItem("t3hud:settings-pane"));
  let pane: Pane = paneIds.find((id) => id === savedPane) ?? "colors";
  let search: { query: string } | undefined;
  const selectPane = (value: Pane) => {
    pane = value;
    safeCall(() => host.storage?.setItem("t3hud:settings-pane", pane));
  };
  const preview = (duration: number, state?: GlowPreviewState) => glow.preview(duration, state);
  let setPaneTitle: ((label: string) => void) | undefined;
  const updateTitle = (label: string) => setPaneTitle?.(label);
  const library = createLookLibrary(host.storage, schedulePage);
  window.addEventListener(
    "storage",
    (event) => {
      if (event.key === looksStorage || event.key === null) safeCall(library.refresh);
    },
    { signal },
  );

  const renderPage = () => {
    if (settings) {
      render(
        <Preferences
          host={host}
          library={library}
          t={t}
          initialPane={pane}
          routeSearch={search}
          onPane={selectPane}
          onTitle={updateTitle}
          onPreviewGlow={preview}
        />,
        settings,
      );
    }
  };
  // An import or undo can update appearance, language and TPS together.
  // Reconcile the controls once, after the corresponding history entry exists.
  let renderQueued = false;
  function schedulePage() {
    if (!settings || renderQueued) return;
    renderQueued = true;
    queueMicrotask(() => {
      renderQueued = false;
      renderPage();
    });
  }
  setPaneTitle = installSettingsNavigation(
    (node, tokens, query) => {
      if (tokens && query === undefined) selectPane("tokens");
      search = query === undefined ? undefined : { query };
      settings = node;
      renderPage();
    },
    (node) => {
      render(null, node);
      settings = undefined;
    },
    signal,
    (query) => settingsMatch(query, t, host.getOptions(), library.looks),
  );
  setPaneTitle(t(panes[pane]));

  const applied = new Map<string, string>();
  let last: ReturnType<typeof host.getOptions> | undefined;
  function paint() {
    const options = host.getOptions();
    const prev = last;
    last = options;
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
    if (
      !prev ||
      prev.enabled !== options.enabled ||
      prev.sidebarFilter !== options.sidebarFilter ||
      prev.sidebarDates !== options.sidebarDates ||
      prev.projectColors !== options.projectColors ||
      prev.projectThreadLimit !== options.projectThreadLimit ||
      prev.titleUnreadBadge !== options.titleUnreadBadge
    )
      sidebar.configure({
        enabled: options.enabled,
        filter: options.sidebarFilter,
        dates: options.sidebarDates,
        projectColors: options.projectColors,
        projectThreadLimit: options.projectThreadLimit,
        unreadBadge: options.titleUnreadBadge,
      });
    if (!prev || prev.enabled !== options.enabled || prev.expandThinking !== options.expandThinking)
      layout.configure({
        enabled: options.enabled,
        expandThinking: options.expandThinking,
      });
    if (
      !prev ||
      prev.enabled !== options.enabled ||
      prev.progressOrb !== options.progressOrb ||
      prev.orbPalette !== options.orbPalette ||
      prev.orbColor !== options.orbColor ||
      prev.accentColor !== options.accentColor ||
      prev.animationFps !== options.animationFps
    )
      orb.configure({
        enabled: options.enabled && options.progressOrb,
        colors: resolveOrbColors(options),
        fps: resolveAnimationFps(options.animationFps),
      });
  }
  host.subscribeHud((reason) => {
    if (reason === "options") paint();
    schedulePage();
  });
  host.onLocaleChange(() => {
    sidebar.refreshLabels();
    orb.refreshLabels();
    schedulePage();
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
    domHub.dispose();
    root.removeAttribute("data-t3p-paused");
    for (const name of applied.keys()) {
      if (name.startsWith("--")) root.style.removeProperty(name);
      else root.removeAttribute(name);
    }
  };
}
