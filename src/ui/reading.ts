import { h, render } from "preact";
import type { DomObserverHub } from "./dom-observer.ts";
import type { Translate } from "./settings-model.ts";
import { SettingsIcon } from "./SettingsIcon.tsx";
import { conversationScope } from "./thread-appearance.ts";
import "./reading.css";

const blockSelector =
  "[data-message-role] :is(.chat-markdown-codeblock,.chat-markdown-table-container)";
const preSelector = ":scope > .chat-markdown-shiki > pre";
const languages: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  jsx: "JSX",
  py: "Python",
  sh: "Shell",
  bash: "Bash",
  rs: "Rust",
  go: "Go",
  swift: "Swift",
  css: "CSS",
  html: "HTML",
  json: "JSON",
  md: "Markdown",
  sql: "SQL",
  yaml: "YAML",
  yml: "YAML",
  cpp: "C++",
};

export function codeLineCount(code: Element) {
  // Highlighted code has one direct child per line, plus an optional
  // empty line after a trailing newline. Never re-read all token spans.
  if (code.firstElementChild?.classList.contains("line")) {
    return code.childElementCount - (code.lastElementChild?.textContent === "" ? 1 : 0);
  }
  const text = code.textContent ?? "";
  if (!text) return 0;
  return text.replace(/\n$/, "").split("\n").length;
}

function blockIdentity(block: HTMLElement) {
  const message = block.closest<HTMLElement>("[data-message-id]");
  if (!message?.dataset.messageId) return;
  const thread = message.closest<HTMLElement>("[data-thread-find-key]")?.dataset.threadFindKey;
  const ordinal = Array.from(message.querySelectorAll(".chat-markdown-codeblock")).indexOf(block);
  return JSON.stringify([thread, message.dataset.messageId, ordinal, block.dataset.language]);
}

type View = { folded: boolean; full: boolean };
type ReadingMount = {
  connected(): boolean;
  refresh(): void;
  dispose(): void;
};

export function installReading(hub: DomObserverHub, t: Translate) {
  let unsubscribe: (() => void) | undefined;
  let frame = 0;
  const findingScopes = new Set<Element | null>();
  let cap = 0;
  const mounted = new Map<HTMLElement, ReadingMount>();
  const dirty = new Set<HTMLElement>();
  let scan = false;
  const views = new Map<string, View>();
  const resize = new ResizeObserver((records) => {
    const changed = new Set<ReadingMount>();
    for (const { target } of records) {
      const block = target.closest<HTMLElement>(blockSelector);
      const entry = block && mounted.get(block);
      if (entry) changed.add(entry);
    }
    for (const entry of changed) entry.refresh();
  });

  function mountCode(
    block: HTMLElement,
    pre: HTMLElement,
    toolbar: HTMLElement,
    header: HTMLElement,
  ): ReadingMount {
    let code = pre.querySelector("code") ?? pre;
    const key = blockIdentity(block);
    const view = (key && views.get(key)) || { folded: false, full: false };
    const save = () => {
      if (!key) return;
      views.delete(key);
      if (view.folded || view.full) views.set(key, view);
      if (views.size > 120) views.delete(views.keys().next().value!);
    };
    const language = block.dataset.language?.trim() ?? "";
    const title = header.firstElementChild;
    if (title && !title.textContent?.trim() && language && language !== "text") {
      title.setAttribute(
        "data-t3p-language",
        Object.hasOwn(languages, language) ? languages[language] : language,
      );
    }
    const fold = document.createElement("button");
    fold.type = "button";
    fold.dataset.t3pMount = "code-fold";
    const count = document.createElement("span");
    render(h(SettingsIcon, { name: "back", size: 13 }), fold);
    fold.append(count);
    header.insertBefore(fold, toolbar);
    const fit = document.createElement("button");
    fit.type = "button";
    fit.dataset.t3pMount = "code-fit";
    toolbar.prepend(fit);
    let previousFull: boolean | undefined;
    let previousState = "";
    function detachCode() {
      resize.unobserve(pre);
      resize.unobserve(code);
      if (pre.getAttribute("hidden") === "until-found") pre.removeAttribute("hidden");
    }
    function observeCode() {
      resize.observe(pre);
      if (code !== pre) resize.observe(code);
    }
    function refresh() {
      // Syntax highlighting can replace the entire pre during a streamed
      // answer. Retain the toolbar and its focus across those replacements.
      if (!pre.isConnected || !code.isConnected) {
        const next = block.querySelector<HTMLElement>(preSelector);
        if (!next) {
          fold.hidden = fit.hidden = true;
          return;
        }
        detachCode();
        pre = next;
        code = pre.querySelector("code") ?? pre;
        observeCode();
        previousState = "";
      }
      // Native find scrolls the timeline vertically, but only scrolls a
      // nested pre horizontally. Expose its full height for the search.
      const finding = findingScopes.size > 0 && findingScopes.has(conversationScope(block));
      const lines = codeLineCount(code);
      const folded = view.folded && !finding && lines > 1;
      const full = (finding || view.full) && cap > 0;
      const label = t("codeLines", { count: lines });
      const title = t(folded ? "expandCode" : "foldCode");
      const fitTitle = t(full ? "limitCode" : "showFullCode");
      const signature = [label, title, fitTitle, full, folded, finding].join("|");
      // Geometry can change independently of the text (wrap and resize).
      // Only remeasure when a height cap actually applies.
      if (signature === previousState) {
        const hide = finding || folded || !cap || pre.scrollHeight <= cap + 1;
        if (fit.hidden !== hide) fit.hidden = hide;
        return;
      }
      previousState = signature;
      block.toggleAttribute("data-t3p-code-full", full);
      if (folded) pre.setAttribute("hidden", "until-found");
      else if (pre.getAttribute("hidden") === "until-found") pre.removeAttribute("hidden");
      block.toggleAttribute("data-t3p-folded", folded);
      fold.hidden = lines < 2;
      fold.disabled = finding;
      if (count.textContent !== label) count.textContent = label;
      fold.title = title;
      fold.setAttribute("aria-label", fold.title + " · " + label);
      fold.setAttribute("aria-expanded", String(!folded));
      fit.hidden = finding || folded || !cap || pre.scrollHeight <= cap + 1;
      fit.title = fitTitle;
      fit.setAttribute("aria-label", fit.title);
      fit.setAttribute("aria-pressed", String(full));
      if (previousFull !== full) {
        render(h(SettingsIcon, { name: full ? "shrink" : "grow", size: 14 }), fit);
        previousFull = full;
      }
    }
    const reveal = () => {
      view.folded = false;
      save();
      refresh();
    };
    block.addEventListener("beforematch", reveal);
    fold.onclick = () => {
      view.folded = !view.folded;
      save();
      refresh();
    };
    fit.onclick = () => {
      view.full = !view.full;
      save();
      refresh();
    };
    observeCode();
    refresh();
    return {
      connected: () => toolbar.isConnected && fold.isConnected && fit.isConnected,
      refresh,
      dispose() {
        detachCode();
        block.removeEventListener("beforematch", reveal);
        block.removeAttribute("data-t3p-folded");
        block.removeAttribute("data-t3p-code-full");
        title?.removeAttribute("data-t3p-language");
        fold.remove();
        fit.remove();
      },
    };
  }

  function mountTable(block: HTMLElement): ReadingMount | undefined {
    const viewport = block.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const table = viewport?.querySelector("table");
    const first = table?.rows[0]?.cells[0];
    const actions = block.querySelector(
      ':scope > div > button[data-slot="menu-trigger"]',
    )?.parentElement;
    if (!viewport || !table || !first || !actions) return;
    const pin = document.createElement("button");
    pin.type = "button";
    pin.dataset.t3pMount = "table-pin";
    render(h(SettingsIcon, { name: "pin", size: 13 }), pin);
    actions.prepend(pin);
    let pinned = true;
    const refresh = () => {
      // Keep the label column visible while comparing numbers. For long
      // labels and during find, give every column the full scroll area.
      const width = viewport.clientWidth;
      const available =
        width > 0 &&
        viewport.scrollWidth > width + 1 &&
        first.offsetWidth < width * 0.4 &&
        !findingScopes.has(conversationScope(block));
      block.toggleAttribute("data-t3p-frozen", available && pinned);
      pin.hidden = !available;
      pin.title = t("pinColumn");
      pin.setAttribute("aria-label", pin.title);
      pin.setAttribute("aria-pressed", String(pinned));
    };
    pin.onclick = () => {
      pinned = !pinned;
      refresh();
    };
    resize.observe(viewport);
    resize.observe(table);
    resize.observe(first);
    refresh();
    return {
      connected: () =>
        viewport.isConnected && table.isConnected && first.isConnected && pin.isConnected,
      refresh,
      dispose() {
        resize.unobserve(viewport);
        resize.unobserve(table);
        resize.unobserve(first);
        pin.remove();
        block.removeAttribute("data-t3p-frozen");
      },
    };
  }

  function sync() {
    frame = 0;
    if (!unsubscribe) return;
    if (scan) {
      scan = false;
      findingScopes.clear();
      for (const bar of document.querySelectorAll("[data-thread-find-bar]"))
        findingScopes.add(conversationScope(bar));
      for (const block of mounted.keys()) dirty.add(block);
      for (const block of document.querySelectorAll<HTMLElement>(blockSelector)) dirty.add(block);
    }
    for (const block of dirty) {
      const existing = mounted.get(block);
      if (existing && (!block.isConnected || !existing.connected())) {
        existing.dispose();
        mounted.delete(block);
      } else if (existing) {
        existing.refresh();
        continue;
      }
      if (!block.isConnected) continue;
      if (block.classList.contains("chat-markdown-table-container")) {
        const mountedTable = mountTable(block);
        if (mountedTable) mounted.set(block, mountedTable);
        continue;
      }
      const pre = block.querySelector<HTMLElement>(preSelector);
      const header = block.querySelector<HTMLElement>(":scope > .chat-markdown-codeblock-header");
      const toolbar = header?.querySelector<HTMLElement>(':scope > [role="toolbar"]');
      if (pre && header && toolbar) mounted.set(block, mountCode(block, pre, toolbar, header));
    }
    dirty.clear();
  }
  function schedule(target?: Element) {
    if (!unsubscribe) return;
    if (!target) scan = true;
    else if (!scan) {
      const block = target.closest<HTMLElement>(blockSelector);
      if (!block) return;
      dirty.add(block);
    }
    frame ||= requestAnimationFrame(sync);
  }
  function dispose() {
    unsubscribe?.();
    unsubscribe = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    resize.disconnect();
    for (const entry of mounted.values()) entry.dispose();
    mounted.clear();
    dirty.clear();
    scan = false;
    findingScopes.clear();
    views.clear();
  }
  return {
    configure(enabled: boolean, maxHeight: number) {
      if (!enabled) {
        if (unsubscribe) dispose();
        return;
      }
      if (unsubscribe && cap === maxHeight) return;
      cap = maxHeight;
      unsubscribe ??= hub.subscribe("reading", schedule);
      schedule();
    },
    refreshLabels: schedule,
    dispose,
  };
}
