import { render } from "preact";
import type { PluginContext } from "../core/types.ts";
import { loadTokenSource, observeTokens, type ThreadRef } from "../core/token-source.ts";
import type { TpsStore, TurnMetrics, ThreadSummary } from "../core/tps-engine.ts";
import { MESSAGES } from "./i18n.ts";
import { TokenStats, TurnStatsBar } from "./TokenStats.tsx";

const card = "[data-thread-details-card]";
const picker = "[data-chat-provider-model-picker]";
const inline = ':is([data-chat-provider-model-picker],[data-chat-provider-unavailable="true"])';
const row =
  ':is([data-timeline-row-kind="assistant-meta"],[data-timeline-row-kind="message"][data-message-role="assistant"])[data-message-id]';
const meta = ":scope > div > div.flex.items-center.text-xs.tabular-nums";
const pane = "[data-side-chat-pane]";
const timeline = "[data-thread-find-key]";
const own = "[data-t3p-mount]";
const relevant = [card, inline, row, pane, timeline].join(",");
type Kind = "model-inline" | "turn-stats" | "thread-details";
type Mount = {
  node: HTMLElement;
  message: string | null;
  key: string;
  value?: TurnMetrics | ThreadSummary | null;
};
type Chat = { store: TpsStore | null; dispose: () => void };

export function threadRef(key: string): ThreadRef | null {
  const split = key.indexOf(":");
  if (split <= 0 || split === key.length - 1) return null;
  return { environmentId: key.slice(0, split), threadId: key.slice(split + 1) };
}

function chatKey(el: Element) {
  const detail = el.closest<HTMLElement>("[data-workspace-focus-key]")?.dataset.workspaceFocusKey;
  if (detail?.startsWith("details:")) return detail.slice(8);
  const parent = el.closest<HTMLElement>(timeline);
  if (parent) return parent.dataset.threadFindKey;
  const side = el.closest(pane);
  const scope = side ?? el.closest("[data-chat-canvas],[data-chat-column]");
  const views = scope?.querySelectorAll<HTMLElement>(timeline) ?? [];
  for (const view of views) if (view.closest(pane) === side) return view.dataset.threadFindKey;
}

function content(el: Element) {
  const box = el.querySelector(
    '[data-slot="scroll-area-viewport"],[data-base-ui-scroll-area-viewport],[data-scroll-area-viewport]',
  )?.firstElementChild;
  if (!(box instanceof HTMLElement)) return el;
  if (box.style.minWidth !== "0px" && box.dataset.slot !== "scroll-area-content") return box;
  const kids = box.querySelectorAll(":scope > :not([data-t3p-mount])");
  return kids.length === 1 && kids[0].tagName === "DIV" ? kids[0] : box;
}

export function installTokenStats(host: PluginContext, signal: AbortSignal) {
  const t = host.createTranslator(MESSAGES);
  const mounts = new Map<Element, Mount>();
  const chats = new Map<string, Chat>();
  let options = host.getTokenOptions();
  const toggleChart = () => host.setTokenOptions({ chart: !options.chart });
  let frame = 0;
  let source: ReturnType<typeof loadTokenSource> | undefined;
  function paint(key: string, store: TpsStore | null) {
    if (signal.aborted) return;
    const units = options.units;
    const now = Date.now();
    const summary = store?.getThreadSummary(now);
    for (const mount of mounts.values()) {
      if (mount.key !== key) continue;
      const { node, message } = mount;
      const turn = message && store ? store.getTurnByMessageId(message, now) : null;
      const value = message ? turn : (summary ?? null);
      if (value === mount.value) continue;
      if (mount.value === undefined) node.style.setProperty("--t3p-tps-accent", options.accent);
      mount.value = value;
      if (message) render(turn ? <TurnStatsBar t={t} units={units} turn={turn} /> : null, node);
      else
        render(
          summary ? (
            <TokenStats
              t={t}
              options={options}
              toggleChart={toggleChart}
              summary={summary}
              inline={node.dataset.t3pMount === "model-inline"}
            />
          ) : null,
          node,
        );
    }
  }
  function connect(key: string) {
    const ref = threadRef(key);
    if (!ref) return;
    const chat: Chat = { store: null, dispose: () => {} };
    chats.set(key, chat);
    source ??= loadTokenSource();
    source
      .then((api) => {
        if (chats.get(key) !== chat) return;
        chat.dispose = observeTokens(
          api,
          ref,
          (store) => {
            chat.store = store;
            paint(key, store);
          },
          host.speedHistory,
        );
      })
      .catch(() => {
        if (chats.get(key) !== chat) return;
        chats.delete(key);
        source = undefined;
      });
  }
  function detach(mount: Mount) {
    render(null, mount.node);
    mount.node.remove();
  }
  function sync() {
    frame = 0;
    if (signal.aborted) return;
    const keep = new Set<Element>();
    const keys = new Set<string>();
    function mount(
      target: Element,
      kind: Kind,
      parent: Element | null,
      before: Element | null = null,
    ) {
      if (
        !parent ||
        target.closest('[hidden],[aria-hidden="true"]') ||
        !target.checkVisibility({ visibilityProperty: true })
      )
        return;
      const key = chatKey(target);
      if (!key) return;
      keep.add(target);
      keys.add(key);
      const message = kind === "turn-stats" ? target.getAttribute("data-message-id") : null;
      let m = mounts.get(target);
      if (m && (m.key !== key || m.message !== message)) {
        detach(m);
        m = undefined;
      }
      if (!m) {
        const node = document.createElement(kind === "thread-details" ? "div" : "span");
        node.dataset.t3pMount = kind;
        if (message) node.dataset.scrollAnchorIgnore = node.dataset.threadFindIgnore = "true";
        m = { key, node, message };
        mounts.set(target, m);
      }
      if (m.node.parentElement !== parent || (before && m.node.nextElementSibling !== before))
        parent.insertBefore(m.node, before);
    }
    if (!document.hidden) {
      if (options.mode === "thread-details" || options.mode === "both") {
        for (const el of document.querySelectorAll(card)) mount(el, "thread-details", content(el));
      }
      if (
        (options.mode === "model-inline" || options.mode === "both") &&
        (options.speed || options.context !== "off")
      ) {
        for (const el of document.querySelectorAll(inline)) {
          const other = el.parentElement?.querySelector(picker);
          if (other && other !== el && other.checkVisibility()) continue;
          mount(el, "model-inline", el.parentElement, el);
        }
      }
      if (options.stats) {
        for (const el of document.querySelectorAll(row))
          mount(el, "turn-stats", el.querySelector(meta));
      }
    }
    for (const [el, m] of mounts)
      if (!keep.has(el)) {
        detach(m);
        mounts.delete(el);
      }
    for (const [key, chat] of chats)
      if (!keys.has(key)) {
        chat.dispose();
        chats.delete(key);
      }
    for (const key of keys) {
      const chat = chats.get(key);
      if (chat) paint(key, chat.store);
      else connect(key);
    }
  }
  function schedule() {
    if (!signal.aborted) frame ||= requestAnimationFrame(sync);
  }
  const observer = new MutationObserver((records) => {
    if (frame) return;
    for (const { target, type, addedNodes, removedNodes } of records) {
      if (!(target instanceof Element) || target.closest(own)) continue;
      if (
        type === "attributes" ||
        target.matches(card) ||
        (target.closest(row) &&
          target.querySelector(".tabular-nums") &&
          !target.closest(".chat-markdown"))
      ) {
        if (
          type === "attributes" ||
          [...addedNodes, ...removedNodes].some((n) => n instanceof Element && !n.matches(own))
        )
          return schedule();
      }
      for (const node of [...addedNodes, ...removedNodes]) {
        if (
          node instanceof Element &&
          !node.matches(own) &&
          (node.matches(relevant) || (node.childElementCount && node.querySelector(relevant)))
        )
          return schedule();
      }
    }
  });
  function configure() {
    options = host.getTokenOptions();
    observer.disconnect();
    if (options.stats || options.mode !== "off")
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributeFilter: [
          "data-thread-find-key",
          "data-side-chat-pane",
          "data-message-id",
          "data-thread-details-card",
          "data-chat-provider-model-picker",
          "data-workspace-focus-key",
          "data-timeline-row-kind",
          "data-message-role",
          "hidden",
          "aria-hidden",
        ],
      });
    for (const mount of mounts.values()) mount.value = undefined;
    schedule();
  }
  host.subscribeHud((reason) => {
    if (reason === "tokens") configure();
  });
  host.onLocaleChange(configure);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) return schedule();
      cancelAnimationFrame(frame);
      sync();
    },
    { signal },
  );
  window.addEventListener("resize", schedule, { signal });
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    chats.forEach((chat) => chat.dispose());
    chats.clear();
    mounts.forEach(detach);
    mounts.clear();
  });
  configure();
}
