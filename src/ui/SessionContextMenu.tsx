import { Check, Copy, Hash } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TpsStoreLike, TranslatorFn } from "../core/types.ts";
import type { MessageKey } from "./i18n.ts";

const TAIL_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIDEBAR_ITEM_SEL = "[data-thread-item]";
const CHAT_HEADER_SEL = "[data-chat-header]";
const TITLE_CHEVRON_SEL = "[data-thread-title-chevron]";
const DETAILS_SEL = "[data-thread-details-card], [data-thread-details-panel]";
const HUD_DETAILS_SEL = ".t3p-details-host";
const CHAT_SURFACE_SEL = "[data-chat-canvas], [data-chat-column], [data-side-chat-pane]";
const EDITABLE_TARGET_SEL =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [data-chat-composer-form], [data-chat-composer-surface]';
const NATIVE_MENU_SEL = '[data-context-menu="true"]';
const COPY_SUBMENU_LABEL_RE = /^(copy|复制|複製|コピー|복사)$/i;
const NATIVE_CTX_TTL_MS = 1800;
const TOAST_TTL_MS = 1800;

export function parseThreadIdAttr(raw: string | null | undefined): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return null;
  const tailUuid = s.match(TAIL_UUID_RE)?.[0];
  if (tailUuid) return tailUuid;
  const idx = s.lastIndexOf(":");
  if (idx >= 0) {
    const rest = s.slice(idx + 1).trim();
    if (rest) return rest;
  }
  return s;
}

export function formatShortId(id: string | null | undefined): string {
  const s = typeof id === "string" ? id.trim() : "";
  if (!s) return "";
  return s.length <= 12 ? s : `${s.slice(0, 8)}…`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  if (typeof document === "undefined" || !document.body) return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;";
  document.body.appendChild(ta);
  try {
    ta.focus();
    ta.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    ta.remove();
  }
}

export function isEditableContextTarget(el: Element | null): boolean {
  return Boolean(el?.closest(EDITABLE_TARGET_SEL));
}

export function resolveSurfaceThreadId(el: Element, fallbackTid: string | null): string | null {
  const pane = el.closest("[data-side-chat-pane]")?.getAttribute("data-side-chat-pane")?.trim();
  if (pane && pane !== "true") {
    const parsed = parseThreadIdAttr(pane);
    if (parsed) return parsed;
  }
  const focusKey = el
    .closest("[data-workspace-focus-key]")
    ?.getAttribute("data-workspace-focus-key");
  if (focusKey?.startsWith("details:")) {
    const parsed = parseThreadIdAttr(focusKey.slice(8));
    if (parsed) return parsed;
  }
  return fallbackTid;
}

function createCopySvgIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "size-4 shrink-0 text-muted-foreground");
  svg.style.cssText = "width:1rem;height:1rem;flex-shrink:0;opacity:0.8;";

  const rect = document.createElementNS(ns, "rect");
  rect.setAttribute("width", "14");
  rect.setAttribute("height", "14");
  rect.setAttribute("x", "8");
  rect.setAttribute("y", "8");
  rect.setAttribute("rx", "2");
  rect.setAttribute("ry", "2");

  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2");

  svg.append(rect, path);
  return svg;
}

function dismissNativeContextMenu(menu: HTMLElement, focusedBtn: HTMLButtonElement): void {
  try {
    focusedBtn.focus({ preventScroll: true });
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  } catch {
    // Ignore synthetic event failures
  }
  if (menu.isConnected) {
    try {
      document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    } catch {
      menu.remove();
    }
  }
}

export interface SidebarMenuInjectOptions {
  menu: HTMLElement;
  sessionId: string | null;
  label: string;
  unavailableHint: string;
  onCopy: (sessionId: string) => void;
}

export function injectSidebarSessionMenuItem({
  menu,
  sessionId,
  label,
  unavailableHint,
  onCopy,
}: SidebarMenuInjectOptions): boolean {
  if (menu.querySelector('[data-t3p-menu-item="copy-session-id"]')) return false;
  const list = menu.firstElementChild;
  if (!(list instanceof HTMLElement)) return false;
  const buttons = [...list.querySelectorAll<HTMLButtonElement>(':scope > button[role="menuitem"]')];
  if (!buttons.length) return false;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.t3pMenuItem = "copy-session-id";
  btn.tabIndex = -1;
  btn.setAttribute("role", "menuitem");

  const disabled = !sessionId;
  btn.disabled = disabled;
  btn.setAttribute("aria-disabled", String(disabled));
  if (sessionId) btn.title = sessionId;

  const baseCls =
    "flex w-full cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-left outline-none transition-colors sm:min-h-7 sm:text-sm min-h-8 text-base";
  btn.className = disabled
    ? `${baseCls} pointer-events-none cursor-not-allowed text-muted-foreground opacity-64`
    : `${baseCls} text-foreground hover:bg-accent hover:text-accent-foreground`;
  btn.style.cssText =
    "display:flex;width:100%;min-height:1.75rem;align-items:center;gap:0.5rem;border:0;border-radius:var(--radius-sm);background:transparent;padding:0.25rem 0.5rem;color:var(--contrast-foreground);font-family:var(--font-sans,system-ui,sans-serif);font-size:0.875rem;line-height:1.25rem;text-align:left;cursor:default;";
  if (disabled) {
    btn.style.color = "var(--contrast-muted-foreground)";
    btn.style.opacity = "0.64";
    btn.style.pointerEvents = "none";
  }

  btn.appendChild(createCopySvgIcon());

  const labelEl = document.createElement("span");
  labelEl.className = "min-w-0 flex-1 truncate";
  labelEl.textContent = label;
  btn.appendChild(labelEl);

  const detailText = sessionId ? formatShortId(sessionId) : unavailableHint;
  if (detailText) {
    btn.setAttribute("aria-label", `${label}, ${detailText}`);
    const detailEl = document.createElement("span");
    detailEl.className = "ms-auto shrink-0 ps-4 text-muted-foreground text-xs";
    detailEl.style.cssText =
      "margin-inline-start:auto;flex-shrink:0;padding-inline-start:1rem;color:var(--contrast-muted-foreground);font-size:0.75rem;font-family:var(--font-mono,ui-monospace,monospace);";
    detailEl.textContent = detailText;
    btn.appendChild(detailEl);
  }

  if (!disabled && sessionId) {
    let hovered = false;
    let focused = false;
    const syncHighlight = () => {
      const active = hovered || focused;
      btn.style.background = active ? "var(--accent)" : "transparent";
      btn.style.color = active ? "var(--contrast-accent-foreground)" : "var(--contrast-foreground)";
    };
    btn.addEventListener("mouseenter", () => {
      hovered = true;
      btn.focus({ preventScroll: true });
      syncHighlight();
    });
    btn.addEventListener("mouseleave", () => {
      hovered = false;
      syncHighlight();
    });
    btn.addEventListener("focus", () => {
      focused = true;
      syncHighlight();
    });
    btn.addEventListener("blur", () => {
      focused = false;
      syncHighlight();
    });
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onCopy(sessionId);
      dismissNativeContextMenu(menu, btn);
    });
  }

  const copySubmenuBtn = buttons.find((b) => {
    if (b.getAttribute("aria-haspopup") !== "menu") return false;
    const text = b.querySelector("span")?.textContent?.trim() ?? b.textContent?.trim() ?? "";
    return COPY_SUBMENU_LABEL_RE.test(text);
  });

  if (copySubmenuBtn) {
    copySubmenuBtn.insertAdjacentElement("afterend", btn);
  } else {
    const seps = [
      ...list.querySelectorAll<HTMLElement>(':scope > [data-context-menu-separator="true"]'),
    ];
    const lastSep = seps[seps.length - 1];
    if (lastSep) lastSep.insertAdjacentElement("beforebegin", btn);
    else list.appendChild(btn);
  }

  if (typeof window !== "undefined") {
    const rect = menu.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > window.innerHeight - 4) {
      const nextTop = Math.max(4, rect.top - (rect.bottom - (window.innerHeight - 4)));
      menu.style.top = `${Math.round(nextTop)}px`;
    }
  }
  return true;
}

interface DetailsMenuState {
  x: number;
  y: number;
  threadId: string;
  sessionId: string | null;
}

interface ToastState {
  id: number;
  message: string;
  detail: string;
  ok: boolean;
}

export interface SessionContextMenuProps {
  store: TpsStoreLike;
  fallbackThreadId: string | null;
  t: TranslatorFn<MessageKey>;
}

export function SessionContextMenu({ store, fallbackThreadId, t }: SessionContextMenuProps) {
  const [detailsMenu, setDetailsMenu] = useState<DetailsMenuState | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const detailsMenuRef = useRef<HTMLDivElement | null>(null);
  const sidebarCtxRef = useRef<{ threadId: string; atMs: number } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef(0);
  const fallbackTidRef = useRef(fallbackThreadId);
  const tRef = useRef(t);
  fallbackTidRef.current = fallbackThreadId;
  tRef.current = t;

  const showToast = useCallback((message: string, detail: string, ok: boolean) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: ++toastSeqRef.current, message, detail, ok });
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, TOAST_TTL_MS);
  }, []);

  const copyId = useCallback(
    async (value: string, kind: "session" | "thread") => {
      const ok = await copyTextToClipboard(value);
      const translate = tRef.current;
      const msg = ok
        ? translate(kind === "session" ? "copiedSessionId" : "copiedThreadId")
        : translate("copyFailed");
      showToast(msg, ok ? formatShortId(value) : "", ok);
    },
    [showToast],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Capture sidebar/header thread menu triggers & observe T3 native DOM menu to inject "Copy Session ID"
  useEffect(() => {
    const openCustomMenu = (e: MouseEvent, threadId: string) => {
      e.preventDefault();
      sidebarCtxRef.current = null;
      const identity = store.getSessionIdentity(threadId);
      setDetailsMenu({
        x: e.clientX,
        y: e.clientY,
        threadId,
        sessionId: identity?.sessionId ?? null,
      });
    };

    const tryInject = (node: Node) => {
      if (!(node instanceof HTMLElement)) return;
      const menu = node.matches(`${NATIVE_MENU_SEL}[data-level="0"]`)
        ? node
        : node.querySelector<HTMLElement>(`${NATIVE_MENU_SEL}[data-level="0"]`);
      if (!menu) return;
      const ctx = sidebarCtxRef.current;
      if (!ctx || Date.now() - ctx.atMs > NATIVE_CTX_TTL_MS) return;
      const identity = store.getSessionIdentity(ctx.threadId);
      const translate = tRef.current;
      injectSidebarSessionMenuItem({
        menu,
        sessionId: identity?.sessionId ?? null,
        label: translate("copySessionId"),
        unavailableHint: translate("sessionIdOpenFirst"),
        onCopy: (sid) => void copyId(sid, "session"),
      });
    };

    const onCaptureContextMenu = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const item = target.closest(SIDEBAR_ITEM_SEL);
      if (item) {
        const tid = parseThreadIdAttr(item.getAttribute("data-thread-item"));
        sidebarCtxRef.current = tid ? { threadId: tid, atMs: Date.now() } : null;
        return;
      }
      const header = target.closest(CHAT_HEADER_SEL);
      if (header) {
        const tid = resolveSurfaceThreadId(header, fallbackTidRef.current);
        sidebarCtxRef.current = tid ? { threadId: tid, atMs: Date.now() } : null;
        return;
      }
      const hudDetails = target.closest(HUD_DETAILS_SEL);
      if (hudDetails) {
        const selection = window.getSelection?.()?.toString().trim();
        if (!selection) {
          const tid = resolveSurfaceThreadId(hudDetails, fallbackTidRef.current);
          if (tid) {
            e.stopPropagation();
            openCustomMenu(e, tid);
            return;
          }
        }
      }
      if (!target.closest(NATIVE_MENU_SEL)) {
        sidebarCtxRef.current = null;
      }
    };

    const onCaptureClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const chevron = target.closest(TITLE_CHEVRON_SEL) ?? target.closest(CHAT_HEADER_SEL);
      if (!chevron || !target.closest(CHAT_HEADER_SEL)) return;
      const tid = resolveSurfaceThreadId(chevron, fallbackTidRef.current);
      if (tid) sidebarCtxRef.current = { threadId: tid, atMs: Date.now() };
    };

    const onBubbleContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest("[data-t3p-context-menu]")) {
        e.preventDefault();
        return;
      }
      if (isEditableContextTarget(target) || target.closest("a[href]")) return;
      const surfaceEl = target.closest(DETAILS_SEL) ?? target.closest(CHAT_SURFACE_SEL);
      if (!surfaceEl) return;
      const selection = window.getSelection?.()?.toString().trim();
      if (selection) return;
      const tid = resolveSurfaceThreadId(surfaceEl, fallbackTidRef.current);
      if (!tid) return;
      openCustomMenu(e, tid);
    };

    const mo =
      document.body && typeof MutationObserver === "function"
        ? new MutationObserver((records) => {
            for (const rec of records) {
              for (const node of rec.addedNodes) tryInject(node);
            }
          })
        : null;
    mo?.observe(document.body, { childList: true });
    document.addEventListener("contextmenu", onCaptureContextMenu, true);
    document.addEventListener("click", onCaptureClick, true);
    document.addEventListener("contextmenu", onBubbleContextMenu, false);
    return () => {
      mo?.disconnect();
      document.removeEventListener("contextmenu", onCaptureContextMenu, true);
      document.removeEventListener("click", onCaptureClick, true);
      document.removeEventListener("contextmenu", onBubbleContextMenu, false);
    };
  }, [copyId, store]);

  // Clamp details context menu inside viewport and handle outside click / keyboard
  useLayoutEffect(() => {
    if (!detailsMenu || !detailsMenuRef.current) {
      setMenuPos(null);
      return;
    }
    const rect = detailsMenuRef.current.getBoundingClientRect();
    const pad = 6;
    const left = Math.max(pad, Math.min(detailsMenu.x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(detailsMenu.y, window.innerHeight - rect.height - pad));
    setMenuPos({ left: Math.round(left), top: Math.round(top) });
    detailsMenuRef.current.focus({ preventScroll: true });
  }, [detailsMenu]);

  useEffect(() => {
    if (!detailsMenu) return;
    const close = () => setDetailsMenu(null);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Node ? e.target : null;
      if (target && detailsMenuRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const el = detailsMenuRef.current;
      if (!el) return;
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        close();
        return;
      }
      const items = [...el.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].filter(
        (b) => !b.disabled,
      );
      if (!items.length) return;
      const cur = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        items[(cur + 1) % items.length]?.focus({ preventScroll: true });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        items[cur <= 0 ? items.length - 1 : cur - 1]?.focus({ preventScroll: true });
      } else if (e.key === "Enter" || e.key === " ") {
        if (cur >= 0) {
          e.preventDefault();
          items[cur]?.click();
        }
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [detailsMenu]);

  if (typeof document === "undefined" || !document.body) return null;

  return createPortal(
    <>
      {detailsMenu && (
        <div
          ref={detailsMenuRef}
          data-t3p-context-menu="true"
          role="menu"
          tabIndex={-1}
          aria-label={t("sessionTitle")}
          className="t3p-ctx-menu dropdown-glass"
          style={{
            left: `${menuPos?.left ?? detailsMenu.x}px`,
            top: `${menuPos?.top ?? detailsMenu.y}px`,
            visibility: menuPos ? "visible" : "hidden",
          }}
        >
          <div className="t3p-ctx-menu-inner">
            <button
              type="button"
              role="menuitem"
              className="t3p-ctx-item"
              disabled={!detailsMenu.sessionId}
              aria-disabled={!detailsMenu.sessionId}
              title={detailsMenu.sessionId ?? undefined}
              onClick={() => {
                if (!detailsMenu.sessionId) return;
                void copyId(detailsMenu.sessionId, "session");
                setDetailsMenu(null);
              }}
            >
              <Copy className="t3p-ctx-icon" aria-hidden="true" />
              <span className="t3p-ctx-label">{t("copySessionId")}</span>
              <span className="t3p-ctx-detail t3p-mono">
                {detailsMenu.sessionId
                  ? formatShortId(detailsMenu.sessionId)
                  : t("sessionIdUnavailable")}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="t3p-ctx-item"
              title={detailsMenu.threadId}
              onClick={() => {
                void copyId(detailsMenu.threadId, "thread");
                setDetailsMenu(null);
              }}
            >
              <Hash className="t3p-ctx-icon" aria-hidden="true" />
              <span className="t3p-ctx-label">{t("copyThreadId")}</span>
              <span className="t3p-ctx-detail t3p-mono">{formatShortId(detailsMenu.threadId)}</span>
            </button>
          </div>
        </div>
      )}
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className={`t3p-toast${toast.ok ? "" : " is-error"}`}
        >
          {toast.ok && <Check className="t3p-toast-icon" aria-hidden="true" />}
          <span className="t3p-toast-msg">{toast.message}</span>
          {toast.detail && <span className="t3p-toast-detail t3p-mono">{toast.detail}</span>}
        </div>
      )}
    </>,
    document.body,
  );
}
