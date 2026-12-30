import { render } from "preact";
import type { PluginContext } from "../core/types.ts";
import type { Appearance } from "../core/preferences.ts";
import { MESSAGES } from "./i18n.ts";
import { installSettingsNavigation, openSettings } from "./settings-navigation.ts";
import { Preferences } from "./Preferences.tsx";
import { settingsMatch, type Pane } from "./settings-model.ts";
import { safeCall } from "../core/rpc.ts";
import { createLookLibrary, looksStorage } from "../core/saved-looks.ts";
import { installComposerGlow, type GlowPreviewState } from "./composer-glow.ts";
import { installModelPicker } from "./model-picker.ts";
import { installSidebarEnhancer } from "./sidebar-enhancer.ts";
import { installLayoutEnhancer } from "./layout-enhancer.ts";
import { installReading } from "./reading.ts";
import { installWorkspace } from "./workspace.ts";
import { installProgressOrb } from "./progress-orb.ts";
import { createCompactionTracker } from "./compaction-state.ts";
import { createDomObserverHub } from "./dom-observer.ts";
import { createThreadAppearanceSource } from "./thread-appearance.ts";
import { appearanceStyles, resolveAnimationFps, resolveOrbColors } from "../core/appearance.ts";
import "./appearance.css";
import "./composer.css";
import "./sidebar.css";
import "./progress-orb.css";
import "./settings.css";

export function installAppearance(host: PluginContext) {
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.documentElement;
  const t = host.createTranslator(MESSAGES);
  const domHub = createDomObserverHub();
  const compaction = createCompactionTracker(host);
  const threads = createThreadAppearanceSource();
  const glow = installComposerGlow(compaction, domHub, threads);
  const picker = installModelPicker(t);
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
      folderShowAll: t("projectLimitAll"),
    }),
    compaction,
    domHub,
    threads,
  );
  const layout = installLayoutEnhancer(domHub);
  const reading = installReading(domHub, t);
  const workspace = installWorkspace(domHub, t);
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
      input: t("orbInput"),
      idle: t("orbIdle"),
      steps: (completed, total) => t("orbSteps", { completed, total }),
    }),
    compaction,
    domHub,
    threads,
  );

  // Pause all CSS decorative animations whenever the document is hidden/minimized.
  const syncPaused = () => root.toggleAttribute("data-t3p-paused", document.hidden);
  document.addEventListener("visibilitychange", syncPaused, { signal });
  syncPaused();

  let settings: HTMLElement | undefined;
  let destination: { pane: Pane; query?: string } = { pane: "overview" };
  const preview = (duration: number, state?: GlowPreviewState) => glow.preview(duration, state);
  let trial: Partial<Appearance> | undefined;
  function previewLook(values?: Partial<Appearance>) {
    if (trial === values || signal.aborted) return;
    trial = values;
    paint();
  }
  let setPaneTitle: ((label: string) => void) | undefined;
  let title = "";
  const updateTitle = (label: string) => {
    title = label;
    setPaneTitle?.(label);
  };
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
          destination={destination}
          onTitle={updateTitle}
          onPreviewGlow={preview}
          onPreviewLook={previewLook}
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
      destination = { pane: tokens && query === undefined ? "tokens" : "overview", query };
      settings = node;
      renderPage();
    },
    (node) => {
      render(null, node);
      settings = undefined;
    },
    signal,
    (query) =>
      settingsMatch(
        query,
        t,
        host.getOptions(),
        library.looks,
        !!document.querySelector("[data-app-sidebar] [data-project-folder]"),
      ),
  );
  setPaneTitle(title);

  const applied = new Map<string, string>();
  let last: ReturnType<typeof host.getOptions> | undefined;
  function paint() {
    const saved = host.getOptions();
    const options = trial ? { ...saved, ...trial } : saved;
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
    threads.setEnabled(
      options.enabled &&
        (options.sidebarModule ||
          (options.composerModule && options.glow) ||
          (options.workspaceModule && options.progressOrb)),
    );
    picker.setEnabled(options.enabled && options.modelPicker);
    workspace.setEnabled(options.enabled && options.workspaceModule);
    reading.configure(options.enabled && options.chatModule, options.codeMaxHeight);
    glow.setEnabled(options.enabled && options.composerModule && options.glow);
    if (
      !prev ||
      prev.enabled !== options.enabled ||
      prev.sidebarModule !== options.sidebarModule ||
      prev.sidebarFilter !== options.sidebarFilter ||
      prev.sidebarDates !== options.sidebarDates ||
      prev.projectColors !== options.projectColors ||
      prev.projectThreadLimit !== options.projectThreadLimit ||
      prev.titleUnreadBadge !== options.titleUnreadBadge
    )
      sidebar.configure({
        enabled: options.enabled && options.sidebarModule,
        filter: options.sidebarFilter,
        dates: options.sidebarDates,
        projectColors: options.projectColors,
        projectThreadLimit: options.projectThreadLimit,
        unreadBadge: options.titleUnreadBadge,
      });
    if (
      !prev ||
      prev.enabled !== options.enabled ||
      prev.chatModule !== options.chatModule ||
      prev.expandThinking !== options.expandThinking
    )
      layout.configure({
        enabled: options.enabled && options.chatModule,
        expandThinking: options.expandThinking,
      });
    if (
      !prev ||
      prev.enabled !== options.enabled ||
      prev.workspaceModule !== options.workspaceModule ||
      prev.progressOrb !== options.progressOrb ||
      prev.orbPalette !== options.orbPalette ||
      prev.orbColor !== options.orbColor ||
      prev.accentColor !== options.accentColor ||
      prev.animationFps !== options.animationFps
    )
      orb.configure({
        enabled: options.enabled && options.workspaceModule && options.progressOrb,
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
    reading.refreshLabels();
    workspace.refreshLabels();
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
    picker.dispose();
    glow.dispose();
    sidebar.dispose();
    layout.dispose();
    reading.dispose();
    workspace.dispose();
    orb.dispose();
    compaction.dispose();
    threads.dispose();
    domHub.dispose();
    root.removeAttribute("data-t3p-paused");
    for (const name of applied.keys()) {
      if (name.startsWith("--")) root.style.removeProperty(name);
      else root.removeAttribute(name);
    }
  };
}
