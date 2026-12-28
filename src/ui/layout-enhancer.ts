export interface LayoutEnhancerOptions {
  enabled: boolean;
  turnOutline: boolean;
  expandThinking: boolean;
  collapseTools: boolean;
}

export interface LayoutLabels {
  outlineTitle: string;
  turnLabel: (index: number) => string;
}

const CANVAS_SELECTOR = "[data-chat-column] [data-chat-canvas]";
const SIDE_PANE_SELECTOR = "[data-side-chat-pane]";
const USER_MESSAGE_SELECTOR = '[data-timeline-row-kind="message"][data-message-role="user"]';
const SCROLL_SELECTOR = ".messages-timeline-scroll";
const WORK_ENTRY_SELECTOR = "[data-work-entry-id][data-v2-item-type]";
const COLLAPSIBLE_TOOL_TYPES = new Set([
  "dynamic_tool",
  "command_execution",
  "file_search",
  "web_search",
]);
const ACTIVE_OR_ERROR_SELECTOR =
  '.lucide-circle-dashed,.lucide-circle-dot-dashed,[aria-busy="true"],.text-error-foreground,.text-warning-foreground,[data-pending-user-input-options]';

export function extractTurnSnippet(row: Element, maxLen = 60): string {
  const source =
    row.querySelector("[data-user-message-body]") ??
    row.querySelector("[data-user-message-bubble]") ??
    row;
  const raw = (source.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.length > maxLen ? raw.slice(0, maxLen - 1).trimEnd() + "…" : raw;
}

export function shouldAutoExpandThinking(entry: Element, seen: ReadonlySet<string>): string | null {
  if (entry.getAttribute("data-v2-item-type") !== "reasoning") return null;
  const id = entry.getAttribute("data-work-entry-id");
  if (!id || seen.has(id)) return null;
  const toggle = entry.querySelector<HTMLElement>('[role="button"][aria-expanded="false"]');
  return toggle ? id : null;
}

export function shouldAutoCollapseTool(entry: Element, seen: ReadonlySet<string>): string | null {
  const type = entry.getAttribute("data-v2-item-type");
  if (!type || !COLLAPSIBLE_TOOL_TYPES.has(type)) return null;
  const id = entry.getAttribute("data-work-entry-id");
  if (!id || seen.has(id)) return null;
  if (entry.querySelector(ACTIVE_OR_ERROR_SELECTOR)) return null;
  const toggle = entry.querySelector<HTMLElement>('[role="button"][aria-expanded="true"]');
  return toggle ? id : null;
}

export function installLayoutEnhancer(getLabels: () => LayoutLabels) {
  let opts: LayoutEnhancerOptions = {
    enabled: false,
    turnOutline: false,
    expandThinking: false,
    collapseTools: false,
  };
  let frame = 0;
  let scrollFrame = 0;
  let disposed = false;
  let rail: HTMLElement | null = null;
  let railCanvas: Element | null = null;
  let scrollHost: Element | null = null;
  let currentTurns: Array<{ id: string; row: Element; snippet: string }> = [];
  let signature = "";
  let activeIndex = -1;
  const expandedReasoningIds = new Set<string>();
  const collapsedToolIds = new Set<string>();

  function detachScroll() {
    if (scrollHost) {
      scrollHost.removeEventListener("scroll", onScroll);
      scrollHost = null;
    }
  }

  function removeRail() {
    detachScroll();
    rail?.remove();
    rail = null;
    railCanvas = null;
    currentTurns = [];
    signature = "";
    activeIndex = -1;
  }

  function highlightActiveTurn() {
    scrollFrame = 0;
    if (!rail || !currentTurns.length) return;
    const containerRect = scrollHost?.getBoundingClientRect();
    const anchorY = containerRect ? containerRect.top + containerRect.height * 0.28 : 160;
    let best = 0;
    for (let i = 0; i < currentTurns.length; i++) {
      const rect = currentTurns[i].row.getBoundingClientRect();
      if (rect.top <= anchorY) best = i;
      else break;
    }
    if (best === activeIndex) return;
    activeIndex = best;
    rail.querySelectorAll<HTMLElement>("[data-turn-index]").forEach((el) => {
      el.toggleAttribute("data-active", Number(el.dataset.turnIndex) === best);
    });
  }

  function onScroll() {
    if (!disposed) scrollFrame ||= requestAnimationFrame(highlightActiveTurn);
  }

  function renderOutline(canvas: Element, rows: Element[]) {
    const labels = getLabels();
    const turns = rows.map((row, idx) => ({
      id:
        row.getAttribute("data-message-id") ??
        row.getAttribute("data-timeline-row-id") ??
        String(idx),
      row,
      snippet: extractTurnSnippet(row) || labels.turnLabel(idx + 1),
    }));
    const nextSig = labels.outlineTitle + "|" + turns.map((t) => `${t.id}:${t.snippet}`).join("\n");

    const nextScroll = canvas.querySelector(SCROLL_SELECTOR);
    if (nextScroll !== scrollHost) {
      detachScroll();
      scrollHost = nextScroll;
      scrollHost?.addEventListener("scroll", onScroll, { passive: true });
    }

    if (rail && railCanvas === canvas && nextSig === signature) {
      currentTurns = turns;
      highlightActiveTurn();
      return;
    }

    currentTurns = turns;
    signature = nextSig;
    activeIndex = -1;

    if (!rail) {
      rail = document.createElement("aside");
      rail.className = "t3p-turn-outline";
      rail.dataset.t3pMount = "turn-outline";
    }
    rail.setAttribute("aria-label", labels.outlineTitle);

    const ticks = document.createElement("div");
    ticks.className = "t3p-outline-ticks";
    ticks.setAttribute("aria-hidden", "true");

    const panel = document.createElement("nav");
    panel.className = "t3p-outline-panel";
    panel.setAttribute("aria-label", labels.outlineTitle);

    const heading = document.createElement("div");
    heading.className = "t3p-outline-heading";
    heading.textContent = `${labels.outlineTitle} · ${turns.length}`;
    panel.append(heading);

    const list = document.createElement("div");
    list.className = "t3p-outline-list";

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    turns.forEach((turn, idx) => {
      const tick = document.createElement("span");
      tick.className = "t3p-outline-tick";
      tick.dataset.turnIndex = String(idx);
      ticks.append(tick);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "t3p-outline-item";
      btn.dataset.turnIndex = String(idx);
      const num = document.createElement("span");
      num.className = "t3p-outline-num";
      num.textContent = String(idx + 1).padStart(2, "0");
      const text = document.createElement("span");
      text.className = "t3p-outline-text";
      text.textContent = turn.snippet;
      btn.append(num, text);
      btn.onclick = () => {
        const target = currentTurns[idx]?.row;
        if (!target?.isConnected) return;
        target.scrollIntoView({
          behavior: reducedMotion ? "auto" : "smooth",
          block: "start",
        });
        target.setAttribute("data-t3p-jump-flash", "");
        window.setTimeout(() => target.removeAttribute("data-t3p-jump-flash"), 900);
      };
      list.append(btn);
    });
    panel.append(list);

    rail.replaceChildren(ticks, panel);
    if (rail.parentElement !== canvas) {
      canvas.append(rail);
      railCanvas = canvas;
    }
    highlightActiveTurn();
  }

  function syncWorkEntries() {
    if (!opts.expandThinking && !opts.collapseTools) return;
    const entries = document.querySelectorAll(WORK_ENTRY_SELECTOR);
    for (const entry of entries) {
      if (opts.expandThinking) {
        const id = shouldAutoExpandThinking(entry, expandedReasoningIds);
        if (id) {
          expandedReasoningIds.add(id);
          entry.querySelector<HTMLElement>('[role="button"][aria-expanded="false"]')?.click();
          continue;
        }
      }
      if (opts.collapseTools) {
        const id = shouldAutoCollapseTool(entry, collapsedToolIds);
        if (id) {
          collapsedToolIds.add(id);
          entry.querySelector<HTMLElement>('[role="button"][aria-expanded="true"]')?.click();
        }
      }
    }
  }

  function sync() {
    frame = 0;
    if (disposed) return;
    if (!opts.enabled) {
      removeRail();
      return;
    }

    if (opts.turnOutline) {
      const canvas = Array.from(document.querySelectorAll(CANVAS_SELECTOR)).find(
        (el) => !el.closest(SIDE_PANE_SELECTOR),
      );
      if (!canvas) {
        removeRail();
      } else {
        const rows = Array.from(canvas.querySelectorAll(USER_MESSAGE_SELECTOR)).filter(
          (row) => !row.closest(SIDE_PANE_SELECTOR),
        );
        if (rows.length >= 2) renderOutline(canvas, rows);
        else removeRail();
      }
    } else {
      removeRail();
    }

    syncWorkEntries();
  }

  function schedule() {
    if (!disposed) frame ||= requestAnimationFrame(sync);
  }

  const observer = new MutationObserver((records) => {
    if (frame || disposed) return;
    for (const { target } of records) {
      if (!(target instanceof Element)) continue;
      if (target.closest("[data-t3p-mount]")) continue;
      if (
        target.closest("[data-chat-canvas]") ||
        target.matches("[data-chat-canvas]") ||
        target.querySelector?.("[data-chat-canvas]")
      )
        return schedule();
    }
  });

  return {
    configure(next: LayoutEnhancerOptions) {
      const wasActive =
        opts.enabled && (opts.turnOutline || opts.expandThinking || opts.collapseTools);
      if (!next.expandThinking) expandedReasoningIds.clear();
      if (!next.collapseTools) collapsedToolIds.clear();
      opts = { ...next };
      const isActive =
        opts.enabled && (opts.turnOutline || opts.expandThinking || opts.collapseTools);
      if (isActive && !wasActive) {
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["aria-expanded", "aria-busy", "data-v2-item-type"],
        });
      } else if (!isActive && wasActive) {
        observer.disconnect();
      }
      schedule();
    },
    refreshLabels() {
      if (opts.enabled && opts.turnOutline) {
        signature = "";
        schedule();
      }
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(scrollFrame);
      removeRail();
    },
  };
}
