import { PROJECT_PALETTES, projectPaletteFor, type Appearance } from "../core/preferences.ts";
import { isPlainObject, safeCall, type PlainObject } from "../core/rpc.ts";
import { isCompactingInDom, type CompactionTracker } from "./compaction-state.ts";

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

export function classifySidebarThread(item: Element) {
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
    for (const entry of list) {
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

  const expandedFolders = new Set<string>();
  const userExpandedTrimmed = new Set<string>();
  const trimToggles = new Map<string, HTMLElement>();
  const trimmedItems = new Set<HTMLElement>();
  const datedNodes = new Set<HTMLElement>();
  const matchedNodes = new Set<HTMLElement>();
  const coloredNodes = new Set<HTMLElement>();
  const compactingNodes = new Set<HTMLElement>();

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
    }
    datedNodes.clear();
  }

  function clearProjectColors() {
    for (const el of coloredNodes) {
      el.style.removeProperty("--t3p-proj-c1");
      el.style.removeProperty("--t3p-proj-c2");
      el.removeAttribute("data-t3p-proj");
    }
    coloredNodes.clear();
  }

  function clearCompactingMarks() {
    for (const el of compactingNodes) {
      el.removeAttribute("data-t3p-compacting");
    }
    compactingNodes.clear();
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
      const folders = Array.from(
        sidebar.querySelectorAll<HTMLButtonElement>(FOLDER_BUTTON_SELECTOR),
      );
      if (!folders.length) return;
      const anyExpanded = folders.some((f) => f.getAttribute("aria-expanded") === "true");
      for (const folder of folders) {
        const expanded = folder.getAttribute("aria-expanded") === "true";
        if (anyExpanded ? expanded : !expanded) folder.click();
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
    if (toolbar.parentElement !== content) content.prepend(toolbar);
    toolbar.setAttribute("aria-label", labels.filterAria);

    const pills = toolbar.querySelectorAll<HTMLButtonElement>(".t3p-sidebar-pill");
    for (const pill of pills) {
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
      const folders = Array.from(
        sidebar.querySelectorAll<HTMLButtonElement>(FOLDER_BUTTON_SELECTOR),
      );
      foldBtn.hidden = folders.length === 0;
      if (folders.length > 0) {
        const anyExpanded = folders.some((f) => f.getAttribute("aria-expanded") === "true");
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

  function isItemCompacting(key: string | null, isCurrent: boolean): boolean {
    if (key && compaction?.isThreadCompacting(key)) return true;
    if (isCurrent) {
      const col = document.querySelector("[data-chat-column]");
      if (col && (compaction?.isScopeCompacting(col) || isCompactingInDom(col))) return true;
    }
    return false;
  }

  function syncProjectColors(sidebar: Element) {
    if (!opts.projectColors) {
      clearProjectColors();
      return;
    }
    const seen = new Set<HTMLElement>();
    const folderColorMap = new Map<string, readonly [string, string]>();
    const usedSlots = new Set<number>();

    for (const folderLi of sidebar.querySelectorAll<HTMLElement>(FOLDER_ITEM_SELECTOR)) {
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
      folderLi.style.setProperty("--t3p-proj-c1", palette[0]);
      folderLi.style.setProperty("--t3p-proj-c2", palette[1]);
      folderLi.setAttribute("data-t3p-proj", key);
      coloredNodes.add(folderLi);
      seen.add(folderLi);
    }

    for (const item of sidebar.querySelectorAll<HTMLElement>(ITEM_SELECTOR)) {
      const row = item.querySelector<HTMLElement>("[data-sidebar-parent]");
      const parent = row?.dataset.sidebarParent;
      const palette = parent ? folderColorMap.get(parent) : undefined;
      if (!palette) continue;
      item.style.setProperty("--t3p-proj-c1", palette[0]);
      item.style.setProperty("--t3p-proj-c2", palette[1]);
      item.setAttribute("data-t3p-proj", parent ?? "");
      coloredNodes.add(item);
      seen.add(item);
    }

    for (const el of coloredNodes) {
      if (!el.isConnected || !seen.has(el)) {
        el.style.removeProperty("--t3p-proj-c1");
        el.style.removeProperty("--t3p-proj-c2");
        el.removeAttribute("data-t3p-proj");
        coloredNodes.delete(el);
      }
    }
  }

  function syncDates(items: Element[]) {
    if (!opts.dates) {
      clearDates();
      return;
    }
    ensureReader();
    const seen = new Set<HTMLElement>();
    const now = Date.now();
    for (const item of items) {
      const key = item.getAttribute("data-thread-item");
      if (!key) continue;
      const tail = key.includes(":") ? key.slice(key.indexOf(":") + 1) : key;
      const ms = dateMap.get(key) ?? dateMap.get(tail);
      if (!ms) continue;
      const row = item.querySelector("[data-sidebar-row]");
      const titleEl = row?.querySelector<HTMLElement>(".truncate");
      if (!titleEl) continue;
      const formatted = formatShortDate(ms, now);
      if (!formatted) continue;
      if (titleEl.getAttribute("data-t3p-date") !== formatted) {
        titleEl.setAttribute("data-t3p-date", formatted);
      }
      titleEl.classList.add("t3p-date-host");
      datedNodes.add(titleEl);
      seen.add(titleEl);
    }
    for (const el of datedNodes) {
      if (!el.isConnected || !seen.has(el)) {
        el.removeAttribute("data-t3p-date");
        el.classList.remove("t3p-date-host");
        datedNodes.delete(el);
      }
    }
  }

  function syncProjectThreadLimit(sidebar: Element) {
    const mode = opts.projectThreadLimit;
    if (mode === "native") {
      clearTrimmed();
      return;
    }

    if (mode === "all") {
      clearTrimmed();
      for (const btn of sidebar.querySelectorAll<HTMLButtonElement>(MORE_BUTTON_SELECTOR)) {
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

    // Group folder child items by data-sidebar-parent="folder:<key>"
    const groups = new Map<string, HTMLElement[]>();
    for (const item of sidebar.querySelectorAll<HTMLElement>(ITEM_SELECTOR)) {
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

    // If a folder shows fewer than `limit` items and T3 has a ":more" button, expand it once.
    for (const btn of sidebar.querySelectorAll<HTMLButtonElement>(MORE_BUTTON_SELECTOR)) {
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
        const info = classifySidebarThread(item);
        if (isExpanded || info.isCurrent || info.isRunning) {
          item.removeAttribute("data-t3p-folder-trimmed");
          anchor = item;
        } else {
          item.setAttribute("data-t3p-folder-trimmed", "");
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
          btn.textContent = isExpanded ? labels.folderShowLess : labels.folderShowMore(hiddenCount);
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
      clearCompactingMarks();
      clearTrimmed();
      clearTitleBadge();
      return;
    }
    const sidebar = document.querySelector(SIDEBAR_SELECTOR);
    if (!sidebar) {
      clearTitleBadge();
      return;
    }

    const items = Array.from(sidebar.querySelectorAll(ITEM_SELECTOR));
    const counts: Record<SidebarFilterMode, number> = {
      all: items.length,
      running: 0,
      pinned: 0,
      attention: 0,
    };
    let unreadOthers = 0;
    let matchedCount = 0;
    const nextMatched = new Set<HTMLElement>();
    const nextCompacting = new Set<HTMLElement>();

    for (const item of items) {
      const key = item.getAttribute("data-thread-item");
      const info = classifySidebarThread(item);
      const compacting = isItemCompacting(key, info.isCurrent);
      if (compacting && item instanceof HTMLElement) {
        item.setAttribute("data-t3p-compacting", "");
        nextCompacting.add(item);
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
        if (hit && item instanceof HTMLElement) {
          item.setAttribute("data-t3p-filter-hit", "");
          nextMatched.add(item);
          matchedCount++;
        }
      }
    }

    for (const prev of compactingNodes) {
      if (!nextCompacting.has(prev)) prev.removeAttribute("data-t3p-compacting");
    }
    compactingNodes.clear();
    nextCompacting.forEach((el) => compactingNodes.add(el));

    if (opts.filter) {
      for (const prev of matchedNodes) {
        if (!nextMatched.has(prev)) prev.removeAttribute("data-t3p-filter-hit");
      }
      matchedNodes.clear();
      nextMatched.forEach((el) => matchedNodes.add(el));
      if (activeFilter === "all") sidebar.removeAttribute("data-t3p-sidebar-filter");
      else sidebar.setAttribute("data-t3p-sidebar-filter", activeFilter);
      syncToolbar(sidebar, counts, matchedCount);
    } else {
      removeToolbar();
    }

    syncProjectColors(sidebar);
    syncDates(items);
    syncProjectThreadLimit(sidebar);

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

  const observer = new MutationObserver((records) => {
    if (frame || disposed) return;
    for (const { target, addedNodes, removedNodes } of records) {
      if (!(target instanceof Element)) continue;
      if (target.closest("[data-t3p-mount]")) continue;
      if (
        target.closest(SIDEBAR_SELECTOR) ||
        target.closest(
          '[data-timeline-row-kind="context-compaction"],[data-timeline-row-kind="working"]',
        )
      )
        return schedule();
      for (const node of [...addedNodes, ...removedNodes]) {
        if (
          node instanceof Element &&
          (node.matches(SIDEBAR_SELECTOR) ||
            node.matches(
              '[data-timeline-row-kind="context-compaction"],[data-timeline-row-kind="working"]',
            ) ||
            node.querySelector(SIDEBAR_SELECTOR))
        )
          return schedule();
      }
    }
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
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["aria-current", "aria-busy", "aria-expanded", "data-sidebar-section"],
        });
      } else if (!isActive && wasActive) {
        observer.disconnect();
      }
      schedule();
    },
    refreshLabels() {
      if (opts.enabled) schedule();
    },
    dispose() {
      disposed = true;
      unsubCompaction?.();
      observer.disconnect();
      cancelAnimationFrame(frame);
      readerUnsub?.();
      removeToolbar();
      clearDates();
      clearProjectColors();
      clearCompactingMarks();
      clearTrimmed();
      clearTitleBadge();
    },
  };
}
