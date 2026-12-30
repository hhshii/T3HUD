import { h, render } from "preact";
import { SidebarFilters } from "./SidebarFilters.tsx";
import { PROJECT_PALETTES, projectPaletteFor, type Appearance } from "../core/preferences.ts";
import type { ThreadAppearance, ThreadAppearanceSource } from "./thread-appearance.ts";
export { extractEpochMs } from "./thread-appearance.ts";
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
  folderShowAll: string;
}

const SIDEBAR_SELECTOR = "[data-app-sidebar]";
const CONTENT_SELECTOR = '[data-slot="sidebar-content"]';
const ITEM_SELECTOR = "[data-thread-item]:not([inert], li[inert] *)";
const FOLDER_ITEM_SELECTOR = '[data-testid="sidebar-project-folder"]:not([inert])';
const FOLDER_BUTTON_SELECTOR = "button[data-project-folder]:not(li[inert] *)";
const MORE_BUTTON_SELECTOR =
  'button[data-sidebar-parent^="folder:"][data-sidebar-row$=":more"]:not(li[inert] *)';
const RUNNING_SELECTOR = ".lucide-circle-dashed,.lucide-circle-dot-dashed";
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

export interface ThreadClassification {
  isRunning: boolean;
  isWaiting: boolean;
  isPinned: boolean;
  isAttention: boolean;
  isCurrent: boolean;
}

export function classifySidebarThread(
  item: Element,
  thread?: ThreadAppearance,
): ThreadClassification {
  const section = item.getAttribute("data-sidebar-section") ?? "";
  // aria-busy on the native row denotes a title being regenerated.
  const isRunning =
    thread?.running ?? (section === "working" || item.querySelector(RUNNING_SELECTOR) !== null);
  const isWaiting = thread?.waiting ?? item.querySelector(WAITING_SELECTOR) !== null;
  const isPinned = section === "pinned" || !!thread?.pinned;
  const isAttention =
    isWaiting || !!thread?.guest || item.querySelector(ATTENTION_SELECTOR) !== null;
  const isCurrent = item.querySelector('[data-sidebar-row][aria-current="page"]') !== null;
  return { isRunning, isWaiting, isPinned, isAttention, isCurrent };
}

export function stripTitleBadge(title: string) {
  return title.replace(TITLE_PREFIX_RE, "");
}

export function applyTitleBadge(title: string, count: number, existingPrefix = true) {
  const clean = existingPrefix ? stripTitleBadge(title) : title;
  return count > 0 ? `(${count}) ${clean}` : clean;
}

export function installSidebarEnhancer(
  getLabels: () => SidebarLabels,
  compaction?: CompactionTracker,
  domHub?: DomObserverHub,
  threads?: ThreadAppearanceSource,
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
  let badge: { base: string; applied: string } | undefined;
  let unsubDom: (() => void) | null = null;
  let lastToolbarSig = "";

  // T3 remounts folder buttons when moving between a sidebar and a sheet.
  // Remember the concrete trigger, not just the project it represented.
  const expandedFolders = new Map<string, HTMLButtonElement>();
  const userExpandedTrimmed = new Set<string>();
  const trimToggles = new Map<string, HTMLElement>();
  const hiddenRows = new Set<HTMLElement>();
  const datedNodes = new Set<HTMLElement>();
  const coloredNodes = new Set<HTMLElement>();
  const stateNodes = new Map<HTMLElement, string>();
  const inFolderNodes = new Set<HTMLElement>();

  // Dirty-check caches to avoid redundant CSS property/attribute writes & style recalcs.
  const appliedColorSig = new WeakMap<HTMLElement, string>();
  const appliedDateMs = new WeakMap<HTMLElement, number>();

  function clearDates() {
    for (const el of datedNodes) {
      el.removeAttribute("data-t3p-date");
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

  function restoreNativeExpansion() {
    if (!expandedFolders.size) return;
    const sidebar = document.querySelector(SIDEBAR_SELECTOR);
    for (const btn of sidebar?.querySelectorAll<HTMLButtonElement>(MORE_BUTTON_SELECTOR) ?? []) {
      if (expandedFolders.has(btn.dataset.sidebarParent ?? "") && btn.querySelector(".rotate-180"))
        btn.click();
    }
    expandedFolders.clear();
  }

  function clearTrimmed() {
    for (const btn of trimToggles.values()) btn.remove();
    trimToggles.clear();
  }

  // T3's arrow-key navigation checks the native hidden attribute. Only undo
  // attributes we added, so exiting clones and app-hidden rows stay excluded.
  function showRowsExcept(excluded: ReadonlySet<HTMLElement> = new Set()) {
    for (const row of hiddenRows) {
      if (excluded.has(row)) continue;
      if (row.getAttribute("hidden") === "") row.removeAttribute("hidden");
      hiddenRows.delete(row);
    }
    for (const row of excluded) {
      if (row.hasAttribute("hidden")) continue;
      row.hidden = true;
      hiddenRows.add(row);
    }
  }

  function clearTitleBadge() {
    if (badge && document.title === badge.applied) document.title = badge.base;
    badge = undefined;
  }

  function removeToolbar() {
    if (toolbar) {
      render(null, toolbar);
      toolbar.remove();
      toolbar = null;
    }
    lastToolbarSig = "";
    activeFilter = "all";
  }

  function syncToolbar(
    sidebar: Element,
    counts: Record<Exclude<SidebarFilterMode, "all">, number>,
    matchedCount: number,
  ) {
    const content = sidebar.querySelector(CONTENT_SELECTOR);
    if (!content) return;
    if (!toolbar) {
      toolbar = document.createElement("div");
      toolbar.className = "t3p-sidebar-toolbar";
      toolbar.dataset.t3pMount = "sidebar-filter";
    }
    if (toolbar.parentElement !== content) {
      content.prepend(toolbar);
      lastToolbarSig = "";
    }
    const folders = sidebar.querySelectorAll<HTMLButtonElement>(FOLDER_BUTTON_SELECTOR);
    const expanded = folders.length
      ? Array.from(folders).some((btn) => btn.ariaExpanded === "true")
      : undefined;
    const empty = activeFilter !== "all" && matchedCount === 0;
    const sig = [
      activeFilter,
      counts.running,
      counts.pinned,
      counts.attention,
      empty,
      expanded,
    ].join("|");
    if (sig === lastToolbarSig) return;
    lastToolbarSig = sig;
    render(
      h(SidebarFilters, {
        active: activeFilter,
        counts,
        labels: getLabels(),
        empty,
        expanded,
        onChange(mode) {
          activeFilter = mode;
          schedule();
        },
        onFold() {
          for (const btn of sidebar.querySelectorAll<HTMLButtonElement>(FOLDER_BUTTON_SELECTOR)) {
            if ((btn.ariaExpanded === "true") === expanded) btn.click();
          }
          schedule();
        },
      }),
      toolbar,
    );
  }

  // A native status dot can represent matches inside a collapsed folder.
  // Leave its disclosure reachable without changing the saved expansion state.
  function filterHeadings(sidebar: Element, parents: Set<string>, hidden: Set<HTMLElement>) {
    const pending = new Set<string>();
    const headings = sidebar.querySelectorAll<HTMLElement>(
      'button:is([data-project-folder],[data-sidebar-row^="shelf:"],[data-sidebar-row^="group:"]):not(li[inert] *)',
    );
    for (const button of headings) {
      const key = button.dataset.sidebarRow;
      const row = button.closest("li");
      if (!row || !key) continue;
      const collapsed = button.ariaExpanded === "false";
      const matches =
        (activeFilter === "running" &&
          (key === "shelf:working" || button.querySelector(".bg-info," + RUNNING_SELECTOR))) ||
        (activeFilter === "attention" &&
          button.querySelector(".bg-warning,.bg-error,.bg-success," + ATTENTION_SELECTOR)) ||
        (activeFilter === "pinned" && collapsed && key.startsWith("group:pinned:"));
      if (matches) pending.add(key);
      if (!matches && !parents.has(key)) hidden.add(row);
    }
    for (const button of sidebar.querySelectorAll<HTMLElement>(
      'button[data-sidebar-row$=":more"]:not(li[inert] *)',
    )) {
      const row = button.closest("li");
      if (row && !pending.has(button.dataset.sidebarParent ?? "")) hidden.add(row);
    }
    for (const row of trimToggles.values()) hidden.add(row);
    return pending.size;
  }

  function applyPalette(el: HTMLElement, key: string, palette: readonly [string, string]) {
    const sig = `${key}|${palette[0]}|${palette[1]}`;
    if (appliedColorSig.get(el) === sig) return;
    appliedColorSig.set(el, sig);
    el.style.setProperty("--t3p-proj-c1", palette[0]);
    el.style.setProperty("--t3p-proj-c2", palette[1]);
    el.setAttribute("data-t3p-proj", "");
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
      const project = threads?.get(item.dataset.threadItem)?.project;
      const group = parent && folderColorMap.has(parent) ? parent : undefined;
      const key = group ?? project;
      if (!key) continue;
      const palette = folderColorMap.get(key) ?? projectPaletteFor(key);
      applyPalette(item, key, palette);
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
    const seen = new Set<HTMLElement>();
    const now = Date.now();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const key = item.getAttribute("data-thread-item");
      if (!key) continue;
      const ms = threads?.get(key)?.createdAt;
      if (!ms) continue;
      const row = item.querySelector("[data-sidebar-row]");
      const titleEl = row?.querySelector<HTMLElement>("span[dir].text-start");
      if (!titleEl) continue;
      seen.add(titleEl);
      if (appliedDateMs.get(titleEl) === ms) continue;
      const formatted = formatShortDate(ms, now);
      if (!formatted) continue;
      appliedDateMs.set(titleEl, ms);
      titleEl.setAttribute("data-t3p-date", formatted);
      datedNodes.add(titleEl);
    }
    for (const el of datedNodes) {
      if (!el.isConnected || !seen.has(el)) {
        el.removeAttribute("data-t3p-date");
        appliedDateMs.delete(el);
        datedNodes.delete(el);
      }
    }
  }

  function syncProjectThreadLimit(
    sidebar: Element,
    items: NodeListOf<HTMLElement>,
    protectedRows: ReadonlySet<HTMLElement>,
    hidden: Set<HTMLElement>,
  ) {
    const mode = opts.projectThreadLimit;
    if (mode === "native") {
      clearTrimmed();
      return;
    }

    const more = new Map<string, HTMLButtonElement>();
    for (const btn of sidebar.querySelectorAll<HTMLButtonElement>(MORE_BUTTON_SELECTOR)) {
      if (btn.dataset.sidebarParent) more.set(btn.dataset.sidebarParent, btn);
    }
    function reveal(parent: string, button: HTMLButtonElement) {
      if (expandedFolders.get(parent) === button || button.querySelector(".rotate-180")) return;
      expandedFolders.set(parent, button);
      button.click();
    }

    if (mode === "all") {
      clearTrimmed();
      for (const [parent, button] of more) reveal(parent, button);
      return;
    }
    const limit = Number(mode);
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

    const labels = getLabels();
    const activeToggleKeys = new Set<string>();

    for (const [parent, list] of groups) {
      const native = more.get(parent);
      const mayHaveMore = native && !native.querySelector(".rotate-180");
      const isExpanded = userExpandedTrimmed.has(parent);
      // Match T3's preview lazily: a smaller limit should not force hundreds
      // of additional rows to mount before the user chooses Show all.
      if (native && mayHaveMore && (list.length < limit || isExpanded)) reveal(parent, native);
      const nativeRow = native?.closest("li");
      if (nativeRow) hidden.add(nativeRow);
      let hiddenCount = 0;
      for (let i = limit; i < list.length; i++) {
        const item = list[i];
        if (isExpanded || protectedRows.has(item)) continue;
        hidden.add(item);
        hiddenCount++;
      }
      if (hiddenCount > 0 || (isExpanded && list.length > limit) || mayHaveMore) {
        activeToggleKeys.add(parent);
        let li = trimToggles.get(parent);
        if (!li) {
          li = document.createElement("li");
          li.className = "t3p-folder-trim-row";
          li.dataset.t3pMount = "folder-trim-toggle";
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "t3p-folder-trim-btn";
          btn.dataset.sidebarRow = "t3hud:limit:" + parent;
          btn.dataset.sidebarParent = parent;
          btn.onclick = () => {
            if (userExpandedTrimmed.has(parent)) userExpandedTrimmed.delete(parent);
            else {
              const current = expandedFolders.get(parent);
              if (current && !current.querySelector(".rotate-180")) expandedFolders.delete(parent);
              userExpandedTrimmed.add(parent);
            }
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
          const text = isExpanded
            ? labels.folderShowLess
            : mayHaveMore
              ? labels.folderShowAll
              : labels.folderShowMore(hiddenCount);
          if (btn.textContent !== text) btn.textContent = text;
        }
        const last = list[list.length - 1];
        if (li.previousElementSibling !== last) {
          const focused = document.activeElement === btn;
          last.after(li);
          if (focused) btn?.focus({ preventScroll: true });
        }
      }
    }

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
      showRowsExcept();
      clearTitleBadge();
      return;
    }
    const sidebar = document.querySelector(SIDEBAR_SELECTOR);
    if (!sidebar) {
      showRowsExcept();
      clearTitleBadge();
      return;
    }

    const search = sidebar.querySelector<HTMLInputElement>('input[role="combobox"]');
    if (search?.value.trim() || sidebar.querySelector(CONTENT_SELECTOR + ' [role="listbox"]')) {
      if (toolbar) toolbar.hidden = true;
      showRowsExcept();
      lastToolbarSig = "";
      return;
    }
    if (toolbar?.hidden) toolbar.hidden = false;

    const items = sidebar.querySelectorAll<HTMLElement>(ITEM_SELECTOR);
    const counts = {
      running: 0,
      pinned: 0,
      attention: 0,
    };
    let unreadOthers = 0;
    let matchedCount = 0;
    const filtering = opts.filter && activeFilter !== "all";
    const hidden = new Set<HTMLElement>();
    const protectedRows = new Set<HTMLElement>();
    const parents = new Set<string>();
    const nextStates = new Map<HTMLElement, string>();
    const nextInFolder = new Set<HTMLElement>();

    // Check active column compaction once per sync instead of inside the item loop.
    const activeCol = document.querySelector("[data-chat-column]");
    const activeColCompacting = activeCol
      ? (compaction?.isScopeCompacting(activeCol) ?? isCompactingInDom(activeCol))
      : false;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const key = item.getAttribute("data-thread-item");
      const info = classifySidebarThread(item, threads?.get(key));

      const compacting =
        Boolean(key && compaction?.isThreadCompacting(key)) ||
        (info.isCurrent && activeColCompacting);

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
      if (info.isCurrent || state) protectedRows.add(item);
      if (filtering) {
        const hit =
          (activeFilter === "running" && (info.isRunning || compacting)) ||
          (activeFilter === "pinned" && info.isPinned) ||
          (activeFilter === "attention" && info.isAttention);
        if (hit) {
          const parent =
            item.querySelector<HTMLElement>("[data-sidebar-parent]")?.dataset.sidebarParent;
          if (parent) parents.add(parent);
          parents.add("shelf:" + item.dataset.sidebarSection);
          matchedCount++;
        } else hidden.add(item);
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

    if (filtering) matchedCount += filterHeadings(sidebar, parents, hidden);
    else syncProjectThreadLimit(sidebar, items, protectedRows, hidden);
    showRowsExcept(hidden);
    if (opts.filter) syncToolbar(sidebar, counts, matchedCount);
    else removeToolbar();
    syncProjectColors(sidebar, items);
    syncDates(items);

    if (opts.unreadBadge && unreadOthers) {
      const base = badge && document.title === badge.applied ? badge.base : document.title;
      const applied = applyTitleBadge(base, unreadOthers, false);
      if (document.title !== applied) document.title = applied;
      badge = { base, applied };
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

  const onActivity = () => {
    if (opts.enabled) schedule();
  };
  const unsubCompaction = compaction?.subscribe(onActivity);
  const unsubThreads = threads?.subscribe(onActivity);

  return {
    configure(next: SidebarEnhancerOptions) {
      const wasActive = opts.enabled;
      if (next.projectThreadLimit !== opts.projectThreadLimit || !next.enabled) {
        restoreNativeExpansion();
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
      unsubThreads?.();
      removeToolbar();
      clearDates();
      clearProjectColors();
      clearStateMarks();
      restoreNativeExpansion();
      clearTrimmed();
      showRowsExcept();
      clearTitleBadge();
    },
  };
}
