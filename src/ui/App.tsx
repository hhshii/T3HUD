import { h, render } from "preact";
import type * as T from "../core/types.ts";
import { installSnapshots } from "../core/token-source.ts";
import { MESSAGES, type MessageKey } from "./i18n.ts";
import { ThreadDetailsCard } from "./ThreadDetailsCard.tsx";
import {
  conversationScope,
  scopedThreadKey,
  detailsContentContainer,
  detailsKey,
} from "./thread-appearance.ts";
import { throttle } from "./throttle.ts";
import { TurnStatsBar } from "./TurnStatsBar.tsx";

export interface Hud {
  host: T.PluginContext;
  store: T.TpsStoreLike;
  engine: T.TpsEngineApi;
  t: T.TranslatorFn<MessageKey>;
}
type Mount = {
  node: HTMLElement;
  id: string | null;
  message: string | null;
  data?: T.TurnMetrics | T.ThreadSummary | null;
};

const card = "[data-thread-details-card]";
const picker = "[data-chat-provider-model-picker]";
const inline = `:is(${picker},[data-chat-provider-unavailable="true"])`;
const row =
  ':is([data-timeline-row-kind="assistant-meta"],[data-timeline-row-kind="message"][data-message-role="assistant"])[data-message-id]';
const meta = ":scope > div > div.flex.items-center.text-xs.tabular-nums";
const own = "[data-t3p-mount],.t3p-popover,.t3p-settings-page";
const targets = `${card},${inline},${row}`;
const inlineCls = "t3p-inline-host shrink-0 mr-1";
const cardCls = "t3p-details-host shrink-0 w-full border-t border-border";
const attrs =
  "hidden aria-hidden style class data-state data-thread-find-key data-workspace-focus-key data-side-chat-pane data-message-id data-timeline-row-kind data-message-role data-thread-details-card data-chat-provider-model-picker data-chat-provider-unavailable";
function visible(el: Element) {
  if (!el.isConnected || el.closest('[hidden],[data-chat-column-maximized-away="true"]'))
    return false;
  const hidden = el.closest('[aria-hidden="true"]');
  // T3's modal masks the visible timeline and composer from assistive
  // technology. Keep their HUD in the workspace preview, but not measuring copies.
  if (
    hidden &&
    !(
      hidden.matches("[data-thread-find-key],[data-chat-composer-overlay]") &&
      document.documentElement.hasAttribute("data-t3p-preview")
    )
  )
    return false;
  return el.checkVisibility({ visibilityProperty: true });
}

// The desktop client scopes keys by environment. Its thread IDs can themselves
// contain colons, so keep everything after the first separator.
function resolveSurfaceThreadId(el: Element, fallback: string | null) {
  const side = el.closest<HTMLElement>("[data-side-chat-pane]");
  const key =
    detailsKey(el) ??
    el.closest<HTMLElement>("[data-thread-find-key]")?.dataset.threadFindKey ??
    scopedThreadKey(conversationScope(el));
  if (key) return key.startsWith("thread:") ? key : key.slice(key.indexOf(":") + 1);
  const pane = side?.dataset.sideChatPane;
  return pane && pane !== "true" ? pane : fallback;
}

export function installHud(host: T.PluginContext, store: T.TpsStoreLike, engine: T.TpsEngineApi) {
  const hud: Hud = { host, store, engine, t: host.createTranslator(MESSAGES) };
  const controller = new AbortController();
  const mounts = new Map<Element, Mount>();
  const active = new Set<Mount>();
  const dirty = new Set<Element>();
  const { signal } = controller;
  const syncSnapshots = installSnapshots(store, signal);
  let surfacesChanged = true;
  let revision = -1;
  let frame = 0;

  function paint(mount: Mount) {
    const { id, message, node } = mount;
    const turn = message ? store.getTurnByMessageId(message, id, true) : null;
    const summary = message ? null : store.getThreadSummary(id);
    if (turn && !turn.isRunning) active.delete(mount);
    else active.add(mount);
    if (mount.data !== (summary ?? turn)) {
      mount.data = summary ?? turn;
      if (summary) render(h(ThreadDetailsCard, { ...hud, key: id, summary }), node);
      else render(turn ? h(TurnStatsBar, { ...hud, key: message, turn }) : null, node);
    }
    if (store.hasActiveTurn(id) && (!message || turn?.isRunning)) update();
  }
  function refresh() {
    if (document.hidden) return;
    const next = store.getReplyVersion();
    (next === revision ? active : mounts).forEach(paint);
    revision = next;
  }
  const update = throttle(refresh, 250, { signal });

  function detach({ node }: Mount) {
    render(null, node);
    node.remove();
  }

  function placement(target: Element) {
    if (!visible(target)) return;
    if (target.matches(row)) return host.getShowTurnStats() && target.querySelector(meta);
    if (host.getHudMode() === "thread-details")
      return target.matches(card) && detailsContentContainer(target);
    if (!target.matches(inline) || !target.closest("[data-chat-composer-form]")) return;
    const other = target.parentElement?.querySelector(picker);
    return (!other || other === target || !visible(other)) && target.parentElement;
  }

  function sync() {
    frame = 0;
    if (surfacesChanged) {
      surfacesChanged = false;
      syncSnapshots();
    }
    const list = Array.from(dirty, (target) => ({ target, parent: placement(target) }));
    dirty.clear();
    for (const { target, parent } of list) {
      let mount = mounts.get(target);
      const id = resolveSurfaceThreadId(target, host.getActiveThreadId() || store.activeThreadId);
      const message = target.matches(row) ? target.getAttribute("data-message-id") : null;
      if (mount && (!parent || mount.id !== id || mount.message !== message)) {
        active.delete(mount);
        mounts.delete(target);
        detach(mount);
        mount = undefined;
      }
      if (!parent) continue;
      const before = target.matches(inline) ? target : null;
      if (!mount) {
        const node = document.createElement(message || before ? "span" : "div");
        node.dataset.t3pMount = message ? "turn-stats" : host.getHudMode();
        const rowClass = "t3p-turn-stats-host empty:hidden";
        node.className = message ? rowClass : before ? inlineCls : cardCls;
        if (message) node.dataset.scrollAnchorIgnore = node.dataset.threadFindIgnore = "true";
        mount = { node, id, message };
        mounts.set(target, mount);
      }
      const { node } = mount;
      if (node.parentElement !== parent || (before && node.nextElementSibling !== before))
        parent.insertBefore(node, before);
      paint(mount);
    }
  }

  const queue = (el: Element) => {
    dirty.add(el);
    frame ||= requestAnimationFrame(sync);
  };
  const scan = (node: Element) => {
    if (node.matches(own)) return;
    if (node.matches(targets) || mounts.has(node)) queue(node);
    if (node.childElementCount) node.querySelectorAll(targets).forEach(queue);
  };
  const surface = "[data-thread-find-key]";
  const observer = new MutationObserver((records) => {
    for (const { target, type, addedNodes, removedNodes, attributeName } of records) {
      if (!(target instanceof Element)) continue;
      // Neither a syntax highlighter nor a composer edit can introduce a HUD
      // target. The reply metadata lives beside the markdown, outside it.
      if (target.closest(".chat-markdown,.composer-tiptap")) continue;
      if (type === "childList") {
        const changed = [...addedNodes, ...removedNodes].filter((n) => n instanceof Element);
        if (!changed.length || target.closest(own)) continue;
        if (
          !surfacesChanged &&
          changed.some((node) => node.matches(surface) || node.querySelector(surface))
        )
          surfacesChanged = true;
        changed.forEach(scan);
      } else if (target.closest(own)) continue;
      else {
        if (attributeName === "data-thread-find-key") surfacesChanged = true;
        scan(target);
      }
      const owner = target.closest(`${card},${row}`);
      const metadata =
        target.matches(".tabular-nums") || owner === target || owner === target.parentElement;
      if (owner && (metadata || owner.matches(card))) queue(owner);
      if (host.getHudMode() === "model-inline") {
        const box = target.matches(inline) ? target.parentElement : target;
        box?.querySelectorAll(`:scope > ${inline}`).forEach(queue);
      }
    }
    if (surfacesChanged) frame ||= requestAnimationFrame(sync);
  });
  const attributeFilter = attrs.split(" ");
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter });
  const reset = () => document.querySelectorAll(targets).forEach(queue);
  const unsub = store.subscribe(() => {
    if (revision !== store.getReplyVersion()) update.cancel();
    update();
  });
  host.subscribeHud((r) => {
    if (r === "options") return;
    const sel = r === "mode" ? `${card},${inline}` : r === "turn-stats" ? row : targets;
    document.querySelectorAll(sel).forEach(queue);
  });
  host.onThreadChange(reset);
  host.onLocaleChange(() => {
    hud.t = host.createTranslator(MESSAGES);
    mounts.forEach((m) => (m.data = undefined));
    reset();
  });
  window.addEventListener("resize", reset, { signal });
  document.addEventListener("visibilitychange", update, { signal });
  reset();
  return () => {
    controller.abort();
    unsub();
    cancelAnimationFrame(frame);
    observer.disconnect();
    mounts.forEach(detach);
  };
}
