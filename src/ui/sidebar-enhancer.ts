import { PROJECT_PALETTES, projectPaletteFor, type Appearance } from "../core/preferences.ts";
import { isPlainObject, safeCall, type PlainObject } from "../core/rpc.ts";
import { isCompactingInDom, type CompactionTracker } from "./compaction-state.ts";
import type { DomObserverHub } from "./dom-observer.ts";

export type SidebarFilterMode = "all" | "running" | "pinned" | "attention";

export interface SidebarEnhancerOptions {
  enabled: boolean;
  filter: boolean;
  dates: boolean;
  projectColors: boolean;
  projectThreadLimit: Appearance["projectThreadLimit"];
  unreadBadge: boolean;
}

export interface SidebarLabels {
  all: string;
  running: string;
  pinned: string;
  attention: string;
  collapseFolders: string;
  expandFolders: string;
  emptyFilter: string;
  showAll: string;
  filterAria: string;
  folderShowMore: (count: number) => string;
  folderShowLess: string;
}

const SIDEBAR_SELECTOR = "[data-app-sidebar]";
const CONTENT_SELECTOR = '[data-slot="sidebar-content"]';
const ITEM_SELECTOR = "[data-thread-item]";
const FOLDER_ITEM_SELECTOR = '[data-testid="sidebar-project-folder"]';
const FOLDER_BUTTON_SELECTOR = "button[data-project-folder]";
const MORE_BUTTON_SELECTOR = 'button[data-sidebar-row$=":more"]';
const RUNNING_SELECTOR = ".lucide-circle-dashed,.lucide-circle-dot-dashed,[aria-busy='true']";
const WARNING_STATUS_SELECTOR =
  '.text-warning-foreground:not(.lucide-square-pen):not([data-testid^="sidebar-host-pressure-"])';
const WAITING_SELECTOR = `${WARNING_STATUS_SELECTOR},.text-indigo-600`;
const ATTENTION_SELECTOR = `${WARNING_STATUS_SELECTOR},.text-success-foreground,.text-error-foreground,.text-indigo-600`;
const TITLE_PREFIX_RE = /^\(\d+\)\s+/;

export function formatShortDate(ms: number, nowMs = Date.now()): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const date = new Date(ms);
  const now = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (date.getFullYear() === now.getFullYear()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  return `${String(date.getFullYear()).slice(-2)}-${pad(date.getMonth() + 1)}`;
}

export function extractEpochMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (isPlainObject(value)) {
    const ms = value.epochMilliseconds ?? value.epochMillis;
    if (typeof ms === "number" && Number.isFinite(ms)) return ms;
  }
  return null;
}

export interface ThreadClassification {
  isRunning: boolean;
  isWaiting: boolean;
  isPinned: boolean;
  isAttention: boolean;
  isCurrent: boolean;
}

export function classifySidebarThread(item: Element): ThreadClassification {
  const section = item.getAttribute("data-sidebar-section") ?? "";
  const isRunning = section === "working" || item.querySelector(RUNNING_SELECTOR) !== null;
  const isWaiting = item.querySelector(WAITING_SELECTOR) !== null;
  const isPinned = section === "pinned";
  const isAttention = item.querySelector(ATTENTION_SELECTOR) !== null;
  const isCurrent = item.querySelector('[data-sidebar-row][aria-current="page"]') !== null;
  return { isRunning, isWaiting, isPinned, isAttention, isCurrent };
}

export function stripTitleBadge(title: string) {
  return title.replace(TITLE_PREFIX_RE, "");
}

export function applyTitleBadge(title: string, count: number) {
  const clean = stripTitleBadge(title);
  return count > 0 ? `(${count}) ${clean}` : clean;
}

type Registry = {
  get(atom: unknown): unknown;
  subscribe(atom: unknown, listener: () => void): () => void;
};

type ThreadShellReader = {
  readDates(): Map<string, number>;
  subscribe(cb: () => void): () => void;
};

function findService<T>(module: PlainObject, ...keys: string[]): T | null {
  const matches = Object.values(module).filter(
    (value) => isPlainObject(value) && keys.every((key) => key in value),
  );
  return matches.length === 1 ? (matches[0] as T) : null;
}

async function loadThreadShellReader(): Promise<ThreadShellReader | null> {
  const raw =
    document.querySelector<HTMLScriptElement>("script[data-t3p-native]")?.dataset.t3pNative;
  if (!raw) return null;
  const bindings = safeCall(() => JSON.parse(raw) as { owner?: string });
  if (!bindings?.owner || !/^assets\/[\w.-]+\.js$/.test(bindings.owner)) return null;
  const owner = (await import(/* @vite-ignore */ "/" + bindings.owner)) as PlainObject;
  const registry = findService<Registry>(owner, "get", "subscribe", "mount", "refresh");
  if (!registry) return null;

  const shellsService = Object.values(owner).find(
    (value) =>
      isPlainObject(value) &&
      ("navigationThreadShellsAtom" in value || "threadShellsAtom" in value),
  ) as { navigationThreadShellsAtom?: unknown; threadShellsAtom?: unknown } | undefined;
  const atom = shellsService?.threadShellsAtom ?? shellsService?.navigationThreadShellsAtom;
  if (!atom) return null;

  const readDates = () => {
    const dates = new Map<string, number>();
    const rawList = safeCall(() => registry.get(atom));
    const list: unknown[] = Array.isArray(rawList)
      ? rawList
      : rawList instanceof Map
        ? Array.from(rawList.values())
        : [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!isPlainObject(entry) || typeof entry.id !== "string") continue;
      const ms = extractEpochMs(entry.createdAt) ?? extractEpochMs(entry.updatedAt);
      if (!ms) continue;
      dates.set(entry.id, ms);
      if (typeof entry.environmentId === "string" && entry.environmentId) {
        dates.set(`${entry.environmentId}:${entry.id}`, ms);
      }
    }
    return dates;
  };
  return {
    readDates,
    subscribe: (cb) => registry.subscribe(atom, cb),
  };
}

export function installSidebarEnhancer(
  getLabels: () => SidebarLabels,
  compaction?: CompactionTracker,
  domHub?: DomObserverHub,
) {
  let opts: SidebarEnhancerOptions = {
    enabled: false,
    filter: false,
    dates: false,
    projectColors: false,
    projectThreadLimit: "native",
    unreadBadge: false,
  };
  let activeFilter: SidebarFilterMode = "all";
  let frame = 0;
  let disposed = false;
  let toolbar: HTMLElement | null = null;
  let emptyBanner: HTMLElement | null = null;
  let dateMap = new Map<string, number>();
  let readerUnsub: (() => void) | null = null;
  let readerLoaded = false;
  let badgeApplied = false;
  let unsubDom: (() => void) | null = null;
  let lastToolbarSig = "";

  const expandedFolders = new Set<string>();
  const userExpandedTrimmed = new Set<string>();
  const trimToggles = new Map<string, HTMLElement>();
  const trimmedItems = new Set<HTMLElement>();
  const datedNodes = new Set<HTMLElement>();
  const matchedNodes = new Set<HTMLElement>();
  const coloredNodes = new Set<HTMLElement>();
  const stateNodes = new Map<HTMLElement, string>();
  const inFolderNodes = new Set<HTMLElement>();

  // Dirty-check caches to avoid redundant CSS property/attribute writes & style recalcs.
  const appliedColorSig = new WeakMap<HTMLElement, string>();
  const appliedDateMs = new WeakMap<HTMLElement, number>();

  function ensureReader() {
    if (readerLoaded || disposed) return;
    readerLoaded = true;
    void loadThreadShellReader()
      .then((reader) => {
        if (!reader || disposed) return;
        const refreshDates = () => {
          dateMap = reader.readDates();
          schedule();
        };
        readerUnsub = reader.subscribe(refreshDates);
        refreshDates();
      })
      .catch(() => {
        /* Fallback cleanly when native atoms are unavailable. */
      });
  }

  function clearDates() {
    for (const el of datedNodes) {
      el.removeAttribute("data-t3p-date");
      el.classList.remove("t3p-date-host");
      appliedDateMs.delete(el);
    }
    datedNodes.clear();
  }

  function clearProjectColors() {
    for (const el of coloredNodes) {
      el.style.removeProperty("--t3p-proj-c1");
      el.style.removeProperty("--t3p-proj-c2");
      el.removeAttribute("data-t3p-proj");
      appliedColorSig.delete(el);
    }
    coloredNodes.clear();
  }

  function clearStateMarks() {
    for (const el of stateNodes.keys()) {
      el.removeAttribute("data-t3p-state");
    }
    stateNodes.clear();
    for (const el of inFolderNodes) {
      el.removeAttribute("data-t3p-in-folder");
    }
    inFolderNodes.clear();
  }

  function clearTrimmed() {
    for (const el of trimmedItems) el.removeAttribute("data-t3p-folder-trimmed");
    trimmedItems.clear();
    for (const btn of trimToggles.values()) btn.remove();
    trimToggles.clear();
  }

  function clearFilterMarks(sidebar?: Element | null) {
    if (sidebar) sidebar.removeAttribute("data-t3p-sidebar-filter");
    else
      document
        .querySelectorAll("[data-t3p-sidebar-filter]")
        .forEach((el) => el.removeAttribute("data-t3p-sidebar-filter"));
    for (const el of matchedNodes) el.removeAttribute("data-t3p-filter-hit");
    matchedNodes.clear();
  }

  function clearTitleBadge() {
    if (!badgeApplied) return;
    const clean = stripTitleBadge(document.title);
    if (document.title !== clean) document.title = clean;
    badgeApplied = false;
  }

  function removeToolbar() {
    toolbar?.remove();
    toolbar = null;
    emptyBanner?.remove();
    emptyBanner = null;
    lastToolbarSig = "";
    activeFilter = "all";
    clearFilterMarks();
  }

  function buildToolbar(): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "t3p-sidebar-toolbar";
    bar.dataset.t3pMount = "sidebar-filter";
    bar.setAttribute("role", "toolbar");

    const pills = document.createElement("div");
    pills.className = "t3p-sidebar-pills";
    pills.onkeydown = (event) => {
      if (!(event.target instanceof HTMLButtonElement)) return;
      const buttons = Array.from(pills.querySelectorAll("button"));
      const current = buttons.indexOf(event.target);
      let index;
      switch (event.key) {
        case "ArrowRight":
          index = (current + 1) % buttons.length;
          break;
        case "ArrowLeft":
          index = (current + buttons.length - 1) % buttons.length;
          break;
        case "Home":
          index = 0;
          break;
        case "End":
          index = buttons.length - 1;
          break;
        default:
          return;
      }
      event.preventDefault();
      event.stopPropagation();
      buttons[index].focus();
    };
    for (const mode of ["all", "running", "pinned", "attention"] as const) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "t3p-sidebar-pill";
      btn.dataset.filter = mode;
      btn.onclick = () => {
        activeFilter = activeFilter === mode && mode !== "all" ? "all" : mode;
        schedule();
      };
      pills.append(btn);
    }

    const foldBtn = document.createElement("button");
    foldBtn.type = "button";
    foldBtn.className = "t3p-sidebar-fold-btn";
    foldBtn.dataset.t3pFoldToggle = "true";
    foldBtn.onclick = () => {
      const sidebar = document.querySelector(SIDEBAR_SELECTOR);
      if (!sidebar) return;
      const folders = sidebar.querySelectorAll<HTMLButtonElement>(FOLDER_BUTTON_SELECTOR);
      if (!folders.length) return;
      let anyExpanded = false;
      for (let i = 0; i < folders.length; i++) {
        if (folders[i].getAttribute("aria-expanded") === "true") {
          anyExpanded = true;
          break;
        }
      }
      for (let i = 0; i < folders.length; i++) {
        const expanded = folders[i].getAttribute("aria-expanded") === "true";
        if (anyExpanded ? expanded : !expanded) folders[i].click();
      }
      schedule();
    };
    bar.append(pills, foldBtn);
    return bar;
  }

  function buildEmptyBanner(): HTMLElement {
    const box = document.createElement("div");
    box.className = "t3p-sidebar-empty";
    box.dataset.t3pMount = "sidebar-filter-empty";
    const text = document.createElement("span");
    const reset = document.createElement("button");
    reset.type = "button";
    reset.onclick = () => {
      activeFilter = "all";
      schedule();
    };
    box.append(text, reset);
    return box;
  }

  function syncToolbar(
    sidebar: Element,
    counts: Record<SidebarFilterMode, number>,
    matchedCount: number,
  ) {
    const content = sidebar.querySelector(CONTENT_SELECTOR);
    if (!content) return;
    const labels = getLabels();
    if (!toolbar) toolbar = buildToolbar();
    if (toolbar.parentElement !== content) {
      content.prepend(toolbar);
      lastToolbarSig = "";
    }

    const folders = sidebar.querySelectorAll<HTMLButtonElement>(FOLDER_BUTTON_SELECTOR);
    let anyExpanded = false;
    for (let i = 0; i < folders.length; i++) {
      if (folders[i].getAttribute("aria-expanded") === "true") {
        anyExpanded = true;
        break;
      }
    }
    const sig = `${activeFilter}|${counts.all}|${counts.running}|${counts.pinned}|${counts.attention}|${matchedCount}|${folders.length > 0 ? (anyExpanded ? 2 : 1) : 0}|${labels.all}`;
    if (sig === lastToolbarSig) return;
    lastToolbarSig = sig;

    toolbar.setAttribute("aria-label", labels.filterAria);

    const pills = toolbar.querySelectorAll<HTMLButtonElement>(".t3p-sidebar-pill");
    for (let i = 0; i < pills.length; i++) {
      const pill = pills[i];
      const mode = pill.dataset.filter as SidebarFilterMode;
      const count = counts[mode];
      const active = activeFilter === mode;
      pill.setAttribute("aria-pressed", String(active));
      pill.toggleAttribute("data-has-count", count > 0);
      const labelText = labels[mode];
      const nextText = count > 0 ? `${labelText} ${count}` : labelText;
      if (pill.textContent !== nextText) pill.textContent = nextText;
    }

    const foldBtn = toolbar.querySelector<HTMLButtonElement>("[data-t3p-fold-toggle]");
    if (foldBtn) {
      foldBtn.hidden = folders.length === 0;
      if (folders.length > 0) {
        const title = anyExpanded ? labels.collapseFolders : labels.expandFolders;
        foldBtn.title = title;
        foldBtn.setAttribute("aria-label", title);
        foldBtn.textContent = anyExpanded ? "−" : "+";
      }
    }

    if (activeFilter !== "all" && matchedCount === 0) {
      if (!emptyBanner) emptyBanner = buildEmptyBanner();
      if (emptyBanner.previousElementSibling !== toolbar) toolbar.after(emptyBanner);
      const [textEl, btnEl] = emptyBanner.children;
      if (textEl) textEl.textContent = labels.emptyFilter;
      if (btnEl) btnEl.textContent = labels.showAll;
    } else {
      emptyBanner?.remove();
    }
  }

  function applyPalette(el: HTMLElement, key: string, palette: readonly [string, string]) {
    const sig = `${key}|${palette[0]}|${palette[1]}`;
    if (appliedColorSig.get(el) === sig) return;
    appliedColorSig.set(el, sig);
    el.style.setProperty("--t3p-proj-c1", palette[0]);
    el.style.setProperty("--t3p-proj-c2", palette[1]);
    el.setAttribute("data-t3p-proj", key);
  }

  function syncProjectColors(sidebar: Element, items: NodeListOf<HTMLElement>) {
    if (!opts.projectColors) {
      clearProjectColors();
      return;
    }
    const seen = new Set<HTMLElement>();
    const folderColorMap = new Map<string, readonly [string, string]>();
    const usedSlots = new Set<number>();

    const folders = sidebar.querySelectorAll<HTMLElement>(FOLDER_ITEM_SELECTOR);
    for (let i = 0; i < folders.length; i++) {
      const folderLi = folders[i];
      const btn = folderLi.querySelector<HTMLElement>(FOLDER_BUTTON_SELECTOR);
      const key = btn?.dataset.projectFolder;
      if (!key) continue;
      let slot = PROJECT_PALETTES.indexOf(projectPaletteFor(key));
      if (slot < 0) slot = 0;
      if (usedSlots.size < PROJECT_PALETTES.length) {
        while (usedSlots.has(slot)) slot = (slot + 1) % PROJECT_PALETTES.length;
        usedSlots.add(slot);
      }
      const palette = PROJECT_PALETTES[slot];
      folderColorMap.set(`folder:${key}`, palette);
      applyPalette(folderLi, key, palette);
      coloredNodes.add(folderLi);
      seen.add(folderLi);
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const row = item.querySelector<HTMLElement>("[data-sidebar-parent]");
      const parent = row?.dataset.sidebarParent;
      const palette = parent ? folderColorMap.get(parent) : undefined;
      if (!palette) continue;
      applyPalette(item, parent ?? "", palette);
      coloredNodes.add(item);
      seen.add(item);
    }

    for (const el of coloredNodes) {
      if (!el.isConnected || !seen.has(el)) {
        el.style.removeProperty("--t3p-proj-c1");
        el.style.removeProperty("--t3p-proj-c2");
        el.removeAttribute("data-t3p-proj");
        appliedColorSig.delete(el);
        coloredNodes.delete(el);
      }
    }
  }

  function syncDates(items: NodeListOf<HTMLElement>) {
    if (!opts.dates) {
      clearDates();
      return;
    }
    ensureReader();
    if (dateMap.size === 0) return;
    const seen = new Set<HTMLElement>();
    const now = Date.now();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const key = item.getAttribute("data-thread-item");
      if (!key) continue;
      const colon = key.indexOf(":");
      const tail = colon >= 0 ? key.slice(colon + 1) : key;
      const ms = dateMap.get(key) ?? dateMap.get(tail);
      if (!ms) continue;
      const row = item.querySelector("[data-sidebar-row]");
      const titleEl = row?.querySelector<HTMLElement>(".truncate");
      if (!titleEl) continue;
      seen.add(titleEl);
      if (appliedDateMs.get(titleEl) === ms) continue;
      const formatted = formatShortDate(ms, now);
      if (!formatted) continue;
      appliedDateMs.set(titleEl, ms);
      titleEl.setAttribute("data-t3p-date", formatted);
      titleEl.classList.add("t3p-date-host");
      datedNodes.add(titleEl);
    }
    for (const el of datedNodes) {
      if (!el.isConnected || !seen.has(el)) {
        el.removeAttribute("data-t3p-date");
        el.classList.remove("t3p-date-host");
        appliedDateMs.delete(el);
        datedNodes.delete(el);
      }
    }
  }

  function syncProjectThreadLimit(
    sidebar: Element,
    items: NodeListOf<HTMLElement>,
    classifications: Map<HTMLElement, ThreadClassification>,
  ) {
    const mode = opts.projectThreadLimit;
    if (mode === "native") {
      clearTrimmed();
      return;
    }

    if (mode === "all") {
      clearTrimmed();
      const moreButtons = sidebar.querySelectorAll<HTMLButtonElement>(MORE_BUTTON_SELECTOR);
      for (let i = 0; i < moreButtons.length; i++) {
        const btn = moreButtons[i];
        const key = btn.dataset.sidebarRow;
        if (!key || expandedFolders.has(key)) continue;
        if (btn.querySelector(".rotate-180")) continue;
        expandedFolders.add(key);
        btn.click();
      }
      return;
    }

    const limit = Number.parseInt(mode, 10);
    if (!Number.isFinite(limit) || limit < 1) {
      clearTrimmed();
      return;
    }

    const groups = new Map<string, HTMLElement[]>();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const parent =
        item.querySelector<HTMLElement>("[data-sidebar-parent]")?.dataset.sidebarParent;
      if (!parent?.startsWith("folder:")) continue;
      let list = groups.get(parent);
      if (!list) {
        list = [];
        groups.set(parent, list);
      }
      list.push(item);
    }

    const moreButtons = sidebar.querySelectorAll<HTMLButtonElement>(MORE_BUTTON_SELECTOR);
    for (let i = 0; i < moreButtons.length; i++) {
      const btn = moreButtons[i];
      const rowKey = btn.dataset.sidebarRow;
      const parent = btn.dataset.sidebarParent;
      if (!rowKey || !parent || expandedFolders.has(rowKey)) continue;
      if (btn.querySelector(".rotate-180")) continue;
      const visibleCount = groups.get(parent)?.length ?? 0;
      if (visibleCount < limit) {
        expandedFolders.add(rowKey);
        btn.click();
      }
    }

    const labels = getLabels();
    const nextTrimmed = new Set<HTMLElement>();
    const activeToggleKeys = new Set<string>();

    for (const [parent, list] of groups) {
      if (list.length <= limit) continue;
      const isExpanded = userExpandedTrimmed.has(parent);
      let hiddenCount = 0;
      let anchor: HTMLElement = list[limit - 1];
      for (let i = limit; i < list.length; i++) {
        const item = list[i];
        const info = classifications.get(item) ?? classifySidebarThread(item);
        if (
          isExpanded ||
          info.isCurrent ||
          info.isRunning ||
          item.hasAttribute("data-t3p-state") ||
          item.hasAttribute("data-t3p-filter-hit")
        ) {
          if (item.hasAttribute("data-t3p-folder-trimmed")) {
            item.removeAttribute("data-t3p-folder-trimmed");
          }
          anchor = item;
        } else {
          if (!item.hasAttribute("data-t3p-folder-trimmed")) {
            item.setAttribute("data-t3p-folder-trimmed", "");
          }
          nextTrimmed.add(item);
          hiddenCount++;
        }
      }
      if (hiddenCount > 0 || isExpanded) {
        activeToggleKeys.add(parent);
        let li = trimToggles.get(parent);
        if (!li) {
          li = document.createElement("li");
          li.className = "t3p-folder-trim-row";
          li.dataset.t3pMount = "folder-trim-toggle";
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "t3p-folder-trim-btn";
          btn.onclick = () => {
            if (userExpandedTrimmed.has(parent)) userExpandedTrimmed.delete(parent);
            else userExpandedTrimmed.add(parent);
            schedule();
          };
          li.append(btn);
          trimToggles.set(parent, li);
        }
        const btn = li.firstElementChild as HTMLButtonElement | null;
        if (btn) {
          if (btn.getAttribute("aria-expanded") !== String(isExpanded)) {
            btn.setAttribute("aria-expanded", String(isExpanded));
          }
          const text = isExpanded ? labels.folderShowLess : labels.folderShowMore(hiddenCount);
          if (btn.textContent !== text) btn.textContent = text;
        }
        const insertAfter = isExpanded ? list[list.length - 1] : anchor;
        if (li.previousElementSibling !== insertAfter) insertAfter.after(li);
      }
    }

    for (const el of trimmedItems) {
      if (!nextTrimmed.has(el)) el.removeAttribute("data-t3p-folder-trimmed");
    }
    trimmedItems.clear();
    nextTrimmed.forEach((el) => trimmedItems.add(el));

    for (const [key, el] of trimToggles) {
      if (!activeToggleKeys.has(key) || !el.isConnected) {
        el.remove();
        trimToggles.delete(key);
      }
    }
  }

  function sync() {
    frame = 0;
    if (disposed) return;
    if (!opts.enabled) {
      removeToolbar();
      clearDates();
      clearProjectColors();
      clearStateMarks();
      clearTrimmed();
      clearTitleBadge();
      return;
    }
    const sidebar = document.querySelector(SIDEBAR_SELECTOR);
    if (!sidebar) {
      clearTitleBadge();
      return;
    }

    const items = sidebar.querySelectorAll<HTMLElement>(ITEM_SELECTOR);
    const counts: Record<SidebarFilterMode, number> = {
      all: items.length,
      running: 0,
      pinned: 0,
      attention: 0,
    };
    let unreadOthers = 0;
    let matchedCount = 0;
    const nextMatched = new Set<HTMLElement>();
    const nextStates = new Map<HTMLElement, string>();
    const nextInFolder = new Set<HTMLElement>();
    const classifications = new Map<HTMLElement, ThreadClassification>();

    // Check active column compaction once per sync instead of inside the item loop.
    const activeCol = document.querySelector("[data-chat-column]");
    const activeColCompacting = activeCol
      ? Boolean(compaction?.isScopeCompacting(activeCol) || isCompactingInDom(activeCol))
      : false;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const key = item.getAttribute("data-thread-item");
      const info = classifySidebarThread(item);
      classifications.set(item, info);

      const compacting =
        Boolean(key && compaction?.isThreadCompacting(key)) ||
        (info.isCurrent && activeColCompacting);

      // Compute single O(1) CSS attribute state to replace expensive `:has(...)` selectors.
      const state = info.isWaiting
        ? "waiting"
        : compacting
          ? "compacting"
          : info.isRunning
            ? "running"
            : "";
      if (state) {
        nextStates.set(item, state);
        if (stateNodes.get(item) !== state) {
          item.setAttribute("data-t3p-state", state);
        }
      }

      if (item.querySelector('[data-testid="sidebar-row-folder"]') !== null) {
        nextInFolder.add(item);
        if (!inFolderNodes.has(item)) item.setAttribute("data-t3p-in-folder", "");
      }

      if (info.isRunning || compacting) counts.running++;
      if (info.isPinned) counts.pinned++;
      if (info.isAttention) {
        counts.attention++;
        if (!info.isCurrent) unreadOthers++;
      }
      if (opts.filter && activeFilter !== "all") {
        const hit =
          (activeFilter === "running" && (info.isRunning || compacting)) ||
          (activeFilter === "pinned" && info.isPinned) ||
          (activeFilter === "attention" && info.isAttention);
        if (hit) {
          nextMatched.add(item);
          if (!matchedNodes.has(item)) item.setAttribute("data-t3p-filter-hit", "");
          matchedCount++;
        }
      }
    }

    for (const prev of stateNodes.keys()) {
      if (!nextStates.has(prev)) prev.removeAttribute("data-t3p-state");
    }
    stateNodes.clear();
    for (const [el, state] of nextStates) stateNodes.set(el, state);

    for (const prev of inFolderNodes) {
      if (!nextInFolder.has(prev)) prev.removeAttribute("data-t3p-in-folder");
    }
    inFolderNodes.clear();
    for (const el of nextInFolder) inFolderNodes.add(el);

    if (opts.filter) {
      for (const prev of matchedNodes) {
        if (!nextMatched.has(prev)) prev.removeAttribute("data-t3p-filter-hit");
      }
      matchedNodes.clear();
      nextMatched.forEach((el) => matchedNodes.add(el));
      if (activeFilter === "all") {
        if (sidebar.hasAttribute("data-t3p-sidebar-filter"))
          sidebar.removeAttribute("data-t3p-sidebar-filter");
      } else if (sidebar.getAttribute("data-t3p-sidebar-filter") !== activeFilter) {
        sidebar.setAttribute("data-t3p-sidebar-filter", activeFilter);
      }
      syncToolbar(sidebar, counts, matchedCount);
    } else {
      removeToolbar();
    }

    syncProjectColors(sidebar, items);
    syncDates(items);
    syncProjectThreadLimit(sidebar, items, classifications);

    if (opts.unreadBadge) {
      const nextTitle = applyTitleBadge(document.title, unreadOthers);
      if (document.title !== nextTitle) document.title = nextTitle;
      badgeApplied = unreadOthers > 0;
    } else {
      clearTitleBadge();
    }
  }

  function schedule() {
    if (!disposed) frame ||= requestAnimationFrame(sync);
  }

  const fallbackObserver = domHub
    ? null
    : new MutationObserver(() => {
        if (!frame && !disposed) schedule();
      });

  const unsubCompaction = compaction?.subscribe(() => {
    if (opts.enabled) schedule();
  });

  return {
    configure(next: SidebarEnhancerOptions) {
      const wasActive = opts.enabled;
      if (next.projectThreadLimit !== opts.projectThreadLimit) {
        expandedFolders.clear();
        userExpandedTrimmed.clear();
      }
      opts = { ...next };
      const isActive = opts.enabled;
      if (isActive && !wasActive) {
        if (domHub) {
          unsubDom = domHub.subscribe("sidebar", schedule);
        } else {
          fallbackObserver?.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["aria-current", "aria-busy", "aria-expanded", "data-sidebar-section"],
          });
        }
      } else if (!isActive && wasActive) {
        unsubDom?.();
        unsubDom = null;
        fallbackObserver?.disconnect();
      }
      schedule();
    },
    refreshLabels() {
      lastToolbarSig = "";
      if (opts.enabled) schedule();
    },
    dispose() {
      disposed = true;
      unsubCompaction?.();
      unsubDom?.();
      unsubDom = null;
      fallbackObserver?.disconnect();
      cancelAnimationFrame(frame);
      readerUnsub?.();
      removeToolbar();
      clearDates();
      clearProjectColors();
      clearStateMarks();
      clearTrimmed();
      clearTitleBadge();
    },
  };
}
