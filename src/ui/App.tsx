import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HudMode, LocaleMeta, LocalePreference } from "../core/types.ts";
import type { PluginHost, TpsEngineApi, TpsStoreLike } from "../core/types.ts";
import { MESSAGES } from "./i18n.ts";
import { ModelInlineBadge } from "./ModelInlineBadge.tsx";
import { SessionContextMenu } from "./SessionContextMenu.tsx";
import { SettingsPopover } from "./SettingsPopover.tsx";
import { ThreadDetailsCard } from "./ThreadDetailsCard.tsx";
import { throttle } from "./throttle.ts";
import { TurnStatsBar } from "./TurnStatsBar.tsx";

const TAIL_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAIN_SEL = '[data-thread-details-panel="inline"][data-workspace-focus-key^="details:"]';
const TURN_ROW_SEL =
  '[data-timeline-row-kind="assistant-meta"][data-message-id], ' +
  '[data-timeline-row-kind="message"][data-message-role="assistant"][data-message-id]';
const TURN_META_BAR_SEL = ":scope > div > div.flex.items-center.text-xs.tabular-nums";
const ATTRS =
  "hidden aria-hidden data-state style class data-workspace-focus-key data-side-chat-pane data-message-id data-timeline-row-kind data-message-role";
const MO = { childList: true, subtree: true, attributes: true, attributeFilter: ATTRS.split(" ") };
const STORE_RENDER_MS = 100;
/** True when a mutation happened inside HUD-owned DOM and so cannot affect where the HUD mounts. */
const isOwnMutation = ({ target }: MutationRecord) =>
  target instanceof Element && target.closest("[data-t3p-mount], .t3p-popover") !== null;
const q = (s: string) => [...document.querySelectorAll(s)];
const closestAttr = (el: Element | null, a: string) => el?.closest(`[${a}]`)?.getAttribute(a);
const getLoc = (host: PluginHost, locale = host.getLocale(), m?: LocaleMeta) => ({
  locale,
  pref: m?.preference ?? host.getLocalePreference(),
  detected: m?.detected ?? host.getDetectedLocale(),
});
type Mount = { key: string; mode: HudMode; hostEl: HTMLElement; tid: string | null };
type TurnMount = {
  key: string;
  messageId: string;
  hostEl: HTMLElement;
  tid: string | null;
  isSideChat: boolean;
};
export interface AppProps {
  host: PluginHost;
  engine: TpsEngineApi;
  store: TpsStoreLike;
}
function isVisible(el: Element | null): el is Element {
  if (!el?.isConnected || el.getAttribute("aria-hidden") === "true" || el.hasAttribute("hidden"))
    return false;
  const { display, visibility } = window.getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return display !== "none" && visibility !== "hidden" && r.width > 0 && r.height > 0;
}
function extractThreadId(el: Element, isDetails: boolean): string | null {
  const pane = (n: Element) => closestAttr(n, "data-side-chat-pane")?.trim() || null;
  const target = isDetails ? el : pane(el) ? null : document.querySelector(MAIN_SEL);
  if (!target) return pane(el);
  const key = closestAttr(target, "data-workspace-focus-key");
  const rest = key?.startsWith("details:") ? key.slice(8) : "";
  if (rest) return rest.match(TAIL_UUID_RE)?.[0] ?? (rest.slice(rest.lastIndexOf(":") + 1) || rest);
  return pane(target);
}
function extractRowThread(row: Element): { tid: string | null; isSideChat: boolean } {
  const paneEl = row.closest("[data-side-chat-pane]");
  if (paneEl) {
    const val = paneEl.getAttribute("data-side-chat-pane")?.trim() || null;
    return { tid: val && val !== "true" ? val : null, isSideChat: true };
  }
  return { tid: extractThreadId(row, false), isSideChat: false };
}
function resolveDetailsContainer(card: Element): Element {
  const vp =
    card.querySelector('[data-slot="scroll-area-viewport"]') ??
    card.querySelector("[data-base-ui-scroll-area-viewport]") ??
    card.querySelector("[data-scroll-area-viewport]");
  const box = vp?.firstElementChild ?? card;
  if (!vp || !(box instanceof HTMLElement)) return box;
  if (box.style.minWidth !== "0px" && box.dataset.slot !== "scroll-area-content") return box;
  const kids = [...box.children].filter((c) => c instanceof HTMLElement && !c.dataset.t3pMount);
  return kids.length === 1 && kids[0].tagName === "DIV" ? kids[0] : box;
}
function collectVisiblePickers(): Element[] {
  const list = q("[data-chat-provider-model-picker]").filter(isVisible);
  const seen = new Set(list.map((e) => e.parentElement));
  for (const el of q('[data-chat-provider-unavailable="true"]')) {
    if (isVisible(el) && el.parentElement && !seen.has(el.parentElement)) {
      list.push(el);
      seen.add(el.parentElement);
    }
  }
  return list;
}

export function App({ host, engine, store }: AppProps) {
  const [, bump] = useReducer((v: number) => v + 1, 0);
  const [hudMode, setHudMode] = useState<HudMode>(() => host.getHudMode());
  const [showTurnStats, setShowTurnStats] = useState<boolean>(() => host.getShowTurnStats());
  const [loc, setLoc] = useState(() => getLoc(host));
  const [mainTid, setMainTid] = useState<string | null>(() => host.getActiveThreadId());
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [mounts, setMounts] = useState<Mount[]>([]);
  const [turnMounts, setTurnMounts] = useState<TurnMount[]>([]);
  const mapRef = useRef(new Map<Element, Mount>());
  const turnMapRef = useRef(new Map<Element, TurnMount>());
  const reconcileHudRef = useRef<() => void>(() => {});
  const reconcileTurnRef = useRef<() => void>(() => {});
  const scheduleRef = useRef<() => void>(() => {});
  const seqRef = useRef(0);
  const activeRef = useRef<Mount[]>([]);
  const t = useMemo(() => host.createTranslator(MESSAGES), [host, loc.locale]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === "KeyT") {
        e.preventDefault();
        setOpenKey((p) => (p ? null : (activeRef.current[0]?.key ?? "fallback")));
      }
    };
    document.addEventListener("keydown", onKey);
    // Token streams emit once per WebSocket frame; coalesce them into at most 10 renders a second.
    const onStore = throttle(bump, STORE_RENDER_MS);
    const unsubs = [
      () => document.removeEventListener("keydown", onKey),
      store.subscribe(onStore),
      onStore.cancel,
      host.onHudModeChange((next) => {
        setHudMode(next);
        setOpenKey(null);
      }),
      host.onShowTurnStatsChange(setShowTurnStats),
      host.onLocaleChange((next, meta) => setLoc(getLoc(host, next, meta))),
      typeof host.onThreadChange === "function" ? host.onThreadChange(setMainTid) : () => {},
    ];
    return () => unsubs.forEach((fn) => fn());
  }, [host, store]);

  useEffect(() => {
    let ro: ResizeObserver | null = null;
    let observed = new Set<Element>();
    const map = mapRef.current;
    const isDetails = hudMode === "thread-details";
    const syncObserved = (cards: Element[]) => {
      if (typeof ResizeObserver !== "function") return;
      ro ??= new ResizeObserver(() => scheduleRef.current());
      const next = new Set(cards);
      for (const el of observed) if (!next.has(el)) ro.unobserve(el);
      for (const el of next) if (!observed.has(el)) ro.observe(el);
      observed = next;
    };
    const attach = (target: Element, hostEl: HTMLElement): boolean => {
      if (isDetails) {
        const box = resolveDetailsContainer(target);
        if (hostEl.parentElement === box) return false;
        box.appendChild(hostEl);
        return true;
      }
      if (hostEl.parentElement === target.parentElement && hostEl.nextElementSibling === target)
        return false;
      target.insertAdjacentElement("beforebegin", hostEl);
      return true;
    };
    const reconcile = () => {
      const cards = isDetails ? q("[data-thread-details-card]").filter((e) => e.isConnected) : [];
      if (isDetails) syncObserved(cards);
      const targets = isDetails
        ? cards.filter(isVisible)
        : collectVisiblePickers().filter((e) => e.parentElement);
      const visible = new Set(targets);
      let changed = false;
      for (const [el, entry] of map) {
        if (visible.has(el)) continue;
        entry.hostEl.remove();
        map.delete(el);
        changed = true;
      }
      for (const el of visible) {
        const tid = extractThreadId(el, isDetails);
        let entry = map.get(el);
        if (!entry) {
          const hostEl = document.createElement(isDetails ? "div" : "span");
          hostEl.dataset.t3pMount = hudMode;
          hostEl.className = isDetails ? "t3p-details-host" : "t3p-inline-host";
          const key = `${isDetails ? "details" : "inline"}-${++seqRef.current}`;
          entry = { key, mode: hudMode, hostEl, tid };
          map.set(el, entry);
          changed = true;
        }
        changed = attach(el, entry.hostEl) || changed;
        if (entry.tid !== tid) {
          entry.tid = tid;
          changed = true;
        }
      }
      if (!changed) return;
      const next = Array.from(map.values(), (e) => ({ ...e }));
      setMounts(next);
      setOpenKey((p) => (p && p !== "fallback" && !next.some((m) => m.key === p) ? null : p));
    };

    reconcileHudRef.current = reconcile;
    reconcile();
    return () => {
      reconcileHudRef.current = () => {};
      ro?.disconnect();
      observed.clear();
      if (!map.size) return;
      for (const e of map.values()) e.hostEl.remove();
      map.clear();
      setMounts([]);
    };
  }, [hudMode]);

  useEffect(() => {
    const map = turnMapRef.current;
    if (!showTurnStats) {
      reconcileTurnRef.current = () => {};
      if (map.size) {
        for (const e of map.values()) e.hostEl.remove();
        map.clear();
        setTurnMounts([]);
      }
      return;
    }
    const reconcile = () => {
      const activeBars = new Map<
        Element,
        { messageId: string; tid: string | null; isSideChat: boolean }
      >();
      for (const row of q(TURN_ROW_SEL)) {
        const messageId = row.getAttribute("data-message-id")?.trim();
        if (!messageId) continue;
        const metaBar = row.querySelector(TURN_META_BAR_SEL);
        if (!metaBar?.isConnected || !isVisible(row)) continue;
        const { tid, isSideChat } = extractRowThread(row);
        activeBars.set(metaBar, { messageId, tid, isSideChat });
      }
      let changed = false;
      for (const [bar, entry] of map) {
        if (activeBars.has(bar)) continue;
        entry.hostEl.remove();
        map.delete(bar);
        changed = true;
      }
      for (const [bar, info] of activeBars) {
        let entry = map.get(bar);
        if (!entry) {
          const hostEl = document.createElement("span");
          hostEl.dataset.t3pMount = "turn-stats";
          hostEl.dataset.scrollAnchorIgnore = "true";
          hostEl.dataset.threadFindIgnore = "true";
          hostEl.className = "t3p-turn-stats-host";
          const key = `turn-${++seqRef.current}`;
          entry = {
            key,
            messageId: info.messageId,
            hostEl,
            tid: info.tid,
            isSideChat: info.isSideChat,
          };
          map.set(bar, entry);
          changed = true;
        }
        if (entry.hostEl.parentElement !== bar || bar.lastElementChild !== entry.hostEl) {
          bar.appendChild(entry.hostEl);
        }
        if (
          entry.messageId !== info.messageId ||
          entry.tid !== info.tid ||
          entry.isSideChat !== info.isSideChat
        ) {
          entry.messageId = info.messageId;
          entry.tid = info.tid;
          entry.isSideChat = info.isSideChat;
          changed = true;
        }
      }
      if (!changed) return;
      setTurnMounts(Array.from(map.values(), (e) => ({ ...e })));
    };

    reconcileTurnRef.current = reconcile;
    reconcile();
    return () => {
      reconcileTurnRef.current = () => {};
      if (!map.size) return;
      for (const e of map.values()) e.hostEl.remove();
      map.clear();
      setTurnMounts([]);
    };
  }, [showTurnStats]);

  useEffect(() => {
    let rafId: number | null = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        reconcileHudRef.current();
        reconcileTurnRef.current();
      });
    };
    scheduleRef.current = schedule;
    const b = document.body;
    const mo =
      b && typeof MutationObserver === "function"
        ? new MutationObserver((recs) => {
            if (!recs.every(isOwnMutation)) schedule();
          })
        : null;
    mo?.observe(b, MO);
    return () => {
      scheduleRef.current = () => {};
      if (rafId !== null) cancelAnimationFrame(rafId);
      mo?.disconnect();
    };
  }, []);

  const activeMounts = mounts.filter((m) => m.mode === hudMode);
  activeRef.current = activeMounts;
  const fallbackTid = mainTid || store.activeThreadId || null;
  const resolved = activeMounts.map((mount) => {
    const threadId = mount.tid || fallbackTid;
    const { currentTurn: turn, session } = store.getThreadSummary(threadId);
    const needFb =
      hudMode === "thread-details" && (!turn || (!turn.isRunning && turn.displayTps <= 0));
    return {
      mount,
      item: {
        threadId,
        turn,
        fallbackTurn: needFb ? store.getLatestHistoryTurn(threadId) : null,
        session,
      },
    };
  });
  const turnResolved = showTurnStats
    ? turnMounts.map((mount) => {
        const threadId = mount.isSideChat ? mount.tid : mount.tid || fallbackTid;
        return {
          mount,
          turn: store.getTurnByMessageId(mount.messageId, threadId),
        };
      })
    : [];
  const anyRunning =
    resolved.some((r) => Boolean(r.item.turn?.isRunning)) ||
    turnResolved.some((r) => Boolean(r.turn?.isRunning));
  useEffect(() => {
    if (!anyRunning) return;
    const id = setInterval(bump, 180);
    return () => clearInterval(id);
  }, [anyRunning]);
  const sharedSettingsBase = {
    hudMode,
    onSelectHudMode: (next: HudMode) => void host.setHudMode(next),
    showTurnStats,
    onToggleShowTurnStats: (enabled: boolean) => void host.setShowTurnStats(enabled),
    localePref: loc.pref,
    detectedLocale: loc.detected,
    onSelectLocale: (pref: LocalePreference) => host.setLocalePreference(pref),
    leaderboard: store.getModelLeaderboard(),
    onClearHistory: () => store.clearHistory(),
    t,
  };
  const cardProps = { ...sharedSettingsBase, engine };
  const openProps = (k: string) => ({
    settingsOpen: openKey === k,
    onSettingsOpenChange: (o: boolean) => setOpenKey(o ? k : null),
  });
  const fb = {
    ...sharedSettingsBase,
    open: true,
    onOpenChange: openProps("fallback").onSettingsOpenChange,
    formatTps: engine.formatTps,
    formatTtft: engine.formatTtft,
    side: "top" as const,
    align: "end" as const,
  };
  return (
    <>
      {resolved.map(({ mount, item }) =>
        createPortal(
          hudMode === "thread-details" ? (
            <ThreadDetailsCard {...cardProps} {...openProps(mount.key)} {...item} />
          ) : (
            <ModelInlineBadge {...cardProps} {...openProps(mount.key)} turn={item.turn} />
          ),
          mount.hostEl,
          mount.key,
        ),
      )}
      {turnResolved.map(({ mount, turn }) =>
        createPortal(<TurnStatsBar turn={turn} engine={engine} t={t} />, mount.hostEl, mount.key),
      )}
      {openKey === "fallback" && (
        <div className="t3p-fallback-anchor">
          <SettingsPopover {...fb} trigger={<span className="t3p-fallback-trigger" />} />
        </div>
      )}
      <SessionContextMenu store={store} fallbackThreadId={fallbackTid} t={t} />
    </>
  );
}
