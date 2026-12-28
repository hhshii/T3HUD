import { h, render } from "preact";
import { isSessionRunning } from "../core/activity.ts";
import { formatCount } from "../core/preferences.ts";
import type * as T from "../core/types.ts";
import type { NativeData } from "../core/native-types.ts";
import { MESSAGES, type MessageKey } from "./i18n.ts";
import { installMenus, resolveSurfaceThreadId } from "./SessionContextMenu.tsx";
import { SettingsPage } from "./SettingsPage.tsx";
import { installSettingsNavigation, openSettings, type ToolTab } from "./settings-navigation.ts";
import { ThreadDetailsCard } from "./ThreadDetailsCard.tsx";
import { throttle } from "./throttle.ts";
import { TurnStatsBar } from "./TurnStatsBar.tsx";
import { installWorkspaceTools } from "./WorkspaceTools.tsx";
import { installReview } from "./ThreadReview.tsx";

export interface Hud {
  native: NativeData;
  focusThreadId?: string | null;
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
const composer = '[data-chat-composer-main-surface="true"]';
const picker = "[data-chat-provider-model-picker]";
const inline = `:is(${picker},[data-chat-provider-unavailable="true"])`;
const row =
  ':is([data-timeline-row-kind="assistant-meta"],[data-timeline-row-kind="message"][data-message-role="assistant"])[data-message-id]';
const meta = ":scope > div > div.flex.items-center.text-xs.tabular-nums";
const own =
  "[data-t3p-mount],[data-t3p-workspace],.t3p-popover,.t3p-ctx-menu,.t3p-toast,.t3p-settings-page,.t3p-composer-glow,.t3p-review";
const targets = `${card},${inline},${row},${composer}`;
const inlineCls = "t3p-inline-host shrink-0 mr-1";
const cardCls = "t3p-details-host shrink-0 w-full border-t border-border";
const attrs =
  "hidden aria-hidden style class data-state data-workspace-focus-key data-side-chat-pane data-message-id data-timeline-row-kind data-message-role data-thread-details-card data-chat-provider-model-picker data-chat-provider-unavailable data-chat-composer-main-surface data-thread-item data-sidebar-row data-chat-composer-form data-chat-header";
const visible = (el: Element) =>
  el.isConnected &&
  !el.closest('[hidden],[aria-hidden="true"]') &&
  el.checkVisibility({ visibilityProperty: true });

function createComposerGlow() {
  const glow = document.createElement("span");
  glow.className = "t3p-composer-glow";
  glow.setAttribute("aria-hidden", "true");
  const beam = document.createElement("span");
  beam.className = "t3p-beam";
  for (let edge = 0; edge < 4; edge++) beam.append(document.createElement("span"));
  const halo = document.createElement("span");
  halo.className = "t3p-beam-halo";
  halo.append(beam.cloneNode(true));
  glow.append(halo, beam);
  return glow;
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

export function installHud(
  host: T.PluginContext,
  store: T.TpsStoreLike,
  engine: T.TpsEngineApi,
  native: NativeData,
  setSideThreads: (ids: string[]) => void,
) {
  const displayEngine = () => ({
    ...engine,
    formatTokens: (n: number) => formatCount(n, host.getOptions().units, engine.formatTokens),
  });
  const hud: Hud = {
    host,
    store,
    engine: displayEngine(),
    native,
    t: host.createTranslator(MESSAGES),
  };
  const review = installReview(hud);
  const menus = installMenus(hud, review.show);
  const mounts = new Map<Element, Mount>();
  const composers = new Map<Element, HTMLElement>();
  const active = new Set<Mount>();
  const dirty = new Set<Element>();
  const sidePanes = "[data-side-chat-pane]";
  const syncSideThreads = () =>
    setSideThreads(
      Array.from(
        document.querySelectorAll<HTMLElement>(sidePanes),
        (el) => el.dataset.sideChatPane ?? "",
      ).filter((id) => id && id !== "true"),
    );
  const { signal } = menus;
  const workspace = installWorkspaceTools(hud, signal, review.show);
  let settingsRoot: HTMLElement | undefined;
  let tab: ToolTab = "preferences";
  function renderSettings() {
    if (settingsRoot) render(h(SettingsPage, { ...hud, tab }), settingsRoot);
  }
  installSettingsNavigation(
    (root, selected, threadId) => {
      tab = selected;
      hud.focusThreadId = threadId;
      settingsRoot = root;
      renderSettings();
    },
    (root) => {
      render(null, root);
      settingsRoot = undefined;
      hud.focusThreadId = null;
    },
    signal,
  );
  const root = document.documentElement;
  function paintComposer(glow: HTMLElement, target: Element) {
    const main = host.isDraft() ? null : host.getActiveThreadId() || store.activeThreadId;
    const id = resolveSurfaceThreadId(target, main);
    const running = host.getGlow() && !!id && isSessionRunning(native, store, id);
    if (running && glow.parentElement !== target) target.append(glow);
    if (glow.hasAttribute("data-running") === running) return;
    glow.toggleAttribute("data-running", running);
    if (running) return;

    // Keep moving through the fade. A new run reverses the same transition.
    const fade = glow.getAnimations?.()[0];
    if (!fade) glow.remove();
    else
      fade.onfinish = () => {
        if (!glow.hasAttribute("data-running")) glow.remove();
      };
  }
  function appearance() {
    root.toggleAttribute("data-t3p-compact", host.getCompact());
    const { beamSpeed, intensity, tint, weight, sidebar } = host.getOptions();
    root.style.setProperty("--t3p-accent", host.getAccent());
    root.style.setProperty("--t3p-lap-duration", 3 / beamSpeed + "s");
    root.style.setProperty("--t3p-beam-intensity", String(intensity));
    root.style.setProperty("--t3p-message-tint", tint + "%");
    root.style.setProperty("--t3p-text-weight", weight === "auto" ? "" : weight);
    root.toggleAttribute("data-t3p-tint", tint > 0);
    root.toggleAttribute("data-t3p-weight", weight !== "auto");
    root.dataset.t3pSidebar = sidebar;
    composers.forEach(paintComposer);
  }
  appearance();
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
      if (summary)
        render(
          h(ThreadDetailsCard, {
            ...hud,
            key: id,
            summary,
            inline: node.dataset.t3pMount === "model-inline",
          }),
          node,
        );
      else render(turn ? h(TurnStatsBar, { ...hud, key: message, turn }) : null, node);
    }
    if (store.hasActiveTurn(id) && (!message || turn?.isRunning)) update();
  }
  function refresh() {
    if (document.hidden) return;
    if (host.getGlow()) composers.forEach(paintComposer);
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
    if (target.matches(composer)) return target;
    if (target.matches(row)) return host.getShowTurnStats() && target.querySelector(meta);
    if (target.matches(card)) return host.getHudMode() !== "model-inline" && content(target);
    if (host.getHudMode() === "thread-details" || !target.matches(inline)) return;
    const other = target.parentElement?.querySelector(picker);
    return (!other || other === target || !visible(other)) && target.parentElement;
  }

  function sync() {
    frame = 0;
    const list = Array.from(dirty, (target) => ({ target, parent: placement(target) }));
    dirty.clear();
    for (const { target, parent } of list) {
      const isComposer = target.matches(composer);
      if (isComposer || composers.has(target)) {
        let glow = composers.get(target);
        if (!parent || !isComposer) {
          glow?.remove();
          composers.delete(target);
          continue;
        }
        if (!glow) {
          glow = createComposerGlow();
          composers.set(target, glow);
        }
        paintComposer(glow, target);
        continue;
      }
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
        node.dataset.t3pMount = message ? "turn-stats" : before ? "model-inline" : "thread-details";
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
    workspace.scan(node);
    if (node.matches(targets) || mounts.has(node) || composers.has(node)) queue(node);
    if (node.childElementCount) node.querySelectorAll(targets).forEach(queue);
  };
  const observer = new MutationObserver((records) => {
    let panesChanged = false;
    for (const { target, type, addedNodes, removedNodes, attributeName } of records) {
      if (!(target instanceof Element)) continue;
      if (type === "childList") {
        const changed = [...addedNodes, ...removedNodes].filter((n) => n instanceof Element);
        if (!changed.length || target.closest(own)) continue;
        if (removedNodes.length && composers.has(target)) queue(target);
        panesChanged ||= changed.some(
          (el) =>
            el.matches(sidePanes) || (el.childElementCount > 0 && !!el.querySelector(sidePanes)),
        );
        changed.forEach(scan);
      } else if (target.closest(own)) continue;
      else {
        panesChanged ||= attributeName === "data-side-chat-pane";
        scan(target);
      }
      const owner = target.closest(`${card},${row}`);
      const metadata =
        target.matches(".tabular-nums") || owner === target || owner === target.parentElement;
      if (owner && (metadata || owner.matches(card))) queue(owner);
      if (host.getHudMode() !== "thread-details") {
        const box = target.matches(inline) ? target.parentElement : target;
        box?.querySelectorAll(`:scope > ${inline}`).forEach(queue);
      }
    }
    if (panesChanged) syncSideThreads();
  });
  const attributeFilter = attrs.split(" ");
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter });
  syncSideThreads();
  const reset = () => {
    document.querySelectorAll(targets).forEach(queue);
  };
  const shortcut = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || !e.altKey || e.ctrlKey || e.metaKey || e.repeat)
      return;
    if (e.code === "KeyJ" && host.getOptions().navigator) {
      const target = e.target instanceof Element ? e.target : document.body;
      if (
        target.closest('[data-terminal],.xterm,[role="dialog"],dialog') ||
        document.querySelector("dialog[open]")
      )
        return;
      const id = resolveSurfaceThreadId(target, host.isDraft() ? null : host.getActiveThreadId());
      const rows = native.threads.filter((row) => row.id === id && !row.archived);
      e.preventDefault();
      review.show(
        e.shiftKey ? { tab: "threads" } : { thread: rows.length === 1 ? rows[0] : undefined },
      );
      return;
    }
    if (e.shiftKey || e.code !== "KeyT") return;
    e.preventDefault();
    openSettings();
  };
  document.addEventListener("keydown", shortcut, { signal });
  const unsub = store.subscribe(() => {
    if (revision !== store.getReplyVersion()) update.cancel();
    update();
  });
  const offNative = native.subscribe(() => {
    if (host.getGlow()) composers.forEach(paintComposer);
  });
  host.subscribeHud((r) => {
    if (r === "options") {
      hud.engine = displayEngine();
      appearance();
      workspace.update();
      mounts.forEach((m) => (m.data = undefined));
    }
    renderSettings();
    if (r === "appearance") return appearance();
    if (r === "content") {
      workspace.update();
      mounts.forEach((m) => {
        if (!m.message) m.data = undefined;
      });
    }
    const sel = r === "mode" ? `${card},${inline}` : r === "turn-stats" ? row : targets;
    document.querySelectorAll(sel).forEach(queue);
  });
  host.onThreadChange(reset);
  host.onLocaleChange(() => {
    hud.t = host.createTranslator(MESSAGES);
    workspace.update();
    renderSettings();
    mounts.forEach((m) => (m.data = undefined));
    reset();
  });
  window.addEventListener("resize", reset, { signal });
  document.addEventListener("visibilitychange", update, { signal });
  reset();
  return () => {
    review.dispose();
    menus.abort();
    unsub();
    offNative();
    cancelAnimationFrame(frame);
    observer.disconnect();
    mounts.forEach(detach);
    composers.forEach((glow) => glow.remove());
    for (const key of ["compact", "tint", "weight", "sidebar"])
      root.removeAttribute("data-t3p-" + key);
    for (const key of ["accent", "lap-duration", "beam-intensity", "message-tint", "text-weight"])
      root.style.removeProperty("--t3p-" + key);
  };
}
