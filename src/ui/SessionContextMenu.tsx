import { debounce } from "es-toolkit/function/debounce";
import { safeCall } from "../core/rpc.ts";
import { readSessionId } from "../core/native.ts";
import { h, render } from "preact";
import type { Hud } from "./App.tsx";
import { Icon } from "./EcgIcon.tsx";
import { surface } from "./SettingsPopover.tsx";

const EDITABLE =
  'input,textarea,select,[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"],[data-chat-composer-form],[data-chat-composer-surface]';
const SURFACE =
  "[data-thread-details-card],[data-thread-details-panel],[data-chat-canvas],[data-chat-column],[data-side-chat-pane]";
const MENU = '[data-context-menu="true"][data-level="0"]';
const COPY = /^(copy|复制|複製|コピー|복사)$/i;
const tailId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const attr = (el: Element, name: string) => el.closest(`[${name}]`)?.getAttribute(name)?.trim();
export const isEditableContextTarget = (target: Element | null) => !!target?.closest(EDITABLE);

export function parseThreadIdAttr(raw?: string | null) {
  const v = raw?.trim();
  const full = v?.match(/(?:^|:)(thread:.+)$/)?.[1];
  if (full) return full;
  return v?.match(tailId)?.[0] || v?.split(":").at(-1)?.trim() || v || null;
}
export function resolveSurfaceThreadId(el: Element, fallback: string | null) {
  const pane = attr(el, "data-side-chat-pane");
  if (pane && pane !== "true") return pane;
  const key = attr(el, "data-workspace-focus-key");
  return (key?.startsWith("details:") && parseThreadIdAttr(key.slice(8))) || fallback;
}
export const formatShortId = (id?: string | null) => {
  const v = id?.trim() ?? "";
  return v.length > 12 ? `${v.slice(0, 8)}…` : v;
};

export async function copyTextToClipboard(text: string) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (typeof document === "undefined" || !document.body) return false;
  }
  const focused = document.activeElement;
  const el = document.createElement("textarea");
  Object.assign(el, { value: text, readOnly: true, className: "sr-only" });
  document.body.append(el);
  const copied = safeCall(() => {
    el.select();
    return document.execCommand("copy");
  });
  el.remove();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  return copied ?? false;
}

export function installMenus({ store, host, t, native: data }: Hud) {
  const ctrl = new AbortController();
  const { signal } = ctrl;
  const menu = document.createElement("div");
  menu.className = `${surface} t3p-ctx-menu dropdown-glass fixed m-0 p-1`;
  Object.assign(menu, { role: "menu", popover: "auto", tabIndex: -1 });
  document.body.append(menu);
  const toast = document.createElement("div");
  toast.role = "status";
  toast.style.zIndex = "2147483002";
  const clearToast = debounce(() => toast.remove(), 1800, { signal });
  const hide = () => menu.hidePopover();
  let injected: HTMLButtonElement | undefined;
  let pending: string | null = null;

  async function copy(
    value: string,
    session: boolean,
    lookup?: { environmentId: string; id: string },
  ) {
    let failed = false;
    if (lookup) {
      try {
        value = (await readSessionId(data, lookup.environmentId, lookup.id, signal)) ?? "";
      } catch {
        failed = true;
      }
    }
    if (signal.aborted) return;
    const ok = !!value && (await copyTextToClipboard(value));
    if (signal.aborted) return;
    const label = t(
      ok
        ? session
          ? "copiedSessionId"
          : "copiedThreadId"
        : !value && !failed
          ? "sessionIdUnavailable"
          : "copyFailed",
    );
    const cls = `${surface} t3p-toast fixed bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1.5 pointer-events-none`;
    toast.className = ok ? cls : `${cls} text-destructive`;
    const check = ok && h(Icon, { name: "check", size: 13 });
    render([check, ok ? `${label} ${formatShortId(value)}` : label], toast);
    document.body.append(toast);
    clearToast();
  }

  function choice(thread: string, session: boolean, native = false) {
    const candidates = session ? data.threads.filter((row) => row.id === thread) : [];
    const value = session
      ? candidates.length > 1
        ? null
        : store.getSessionIdentity(thread)?.sessionId
      : thread;
    const lookup =
      !value &&
      candidates.length === 1 &&
      data.environments.some((env) => env.id === candidates[0].environmentId && env.connected)
        ? candidates[0]
        : undefined;
    const label = t(session ? "copySessionId" : "copyThreadId");
    const hintKey = native ? "sessionIdOpenFirst" : "sessionIdUnavailable";
    const detail = value ? formatShortId(value) : lookup ? "" : t(hintKey);
    const className =
      "t3p-ctx-item flex items-center rounded-md w-full gap-2 px-2 py-1 font-sans text-sm text-foreground disabled:opacity-60";
    const btn = document.createElement("button");
    const attrs = {
      type: "button",
      role: "menuitem",
      tabIndex: -1,
      className,
      disabled: !value && !lookup,
    };
    Object.assign(btn, attrs, { title: value ?? "", ariaLabel: `${label}, ${detail}` });
    btn.onmouseenter = () => btn.focus({ preventScroll: true });
    btn.onclick = (e) => {
      e.stopPropagation();
      if (!value && !lookup) return;
      const escape = { key: "Escape", bubbles: true, cancelable: true };
      if (native) btn.dispatchEvent(new KeyboardEvent("keydown", escape));
      else hide();
      void copy(value ?? "", session, lookup);
    };
    const hint = h("small", { class: "ml-auto ps-4 text-muted-foreground font-mono" }, detail);
    render([h(Icon, { name: session ? "copy" : "hash", size: 16 }), label, hint], btn);
    return btn;
  }

  const stop = () => {
    observer.disconnect();
    pending = null;
  };
  const expire = debounce(stop, 1800, { signal });
  const observer = new MutationObserver(() => {
    const root = document.querySelector<HTMLElement>(MENU);
    const list = root?.firstElementChild;
    if (!root || !list || !pending) return;
    injected?.remove();
    injected = choice(pending, true, true);
    stop();
    injected.dataset.t3pMenuItem = "copy-session-id";
    const submenus = list.querySelectorAll('[aria-haspopup="menu"]');
    const sub = [...submenus].find((el) =>
      COPY.test((el.querySelector("span") ?? el).textContent.trim()),
    );
    const sep = [...list.querySelectorAll("[data-context-menu-separator]")].at(-1);
    list.insertBefore(injected, sub ? sub.nextSibling : (sep ?? null));
    const rect = root.getBoundingClientRect();
    if (rect.bottom > innerHeight - 4)
      root.style.top = `${Math.max(4, innerHeight - rect.height - 4)}px`;
  });

  function onMenu(e: MouseEvent) {
    const el = e.target;
    if (!(el instanceof Element) || e.defaultPrevented) return;
    const header = el.closest("[data-chat-header]");
    if (e.type === "click" && !header) return;
    if (el.closest(".t3p-ctx-menu,[data-context-menu],[data-t3p-workspace],a[href]")) return;
    if (isEditableContextTarget(el) || window.getSelection()?.toString().trim()) return;
    const thread = resolveSurfaceThreadId(el, host.getActiveThreadId() || store.activeThreadId);
    if (e.eventPhase === Event.CAPTURING_PHASE) {
      stop();
      pending = parseThreadIdAttr(attr(el, "data-thread-item")) || (header ? thread : null);
      if (pending) {
        observer.observe(document.body, { childList: true });
        expire();
        return;
      }
      if (!el.closest(".t3p-details-host")) return;
      e.stopPropagation();
    }
    if (pending || !thread || !el.closest(SURFACE)) return;
    e.preventDefault();
    menu.setAttribute("aria-label", t("sessionTitle"));
    menu.replaceChildren(choice(thread, true), choice(thread, false));
    menu.showPopover();
    menu.style.left = `${Math.max(6, Math.min(e.clientX, innerWidth - menu.offsetWidth - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(e.clientY, innerHeight - menu.offsetHeight - 6))}px`;
    menu.focus({ preventScroll: true });
  }

  menu.oncontextmenu = (e) => e.preventDefault();
  menu.onkeydown = (e) => {
    if (e.key === "Tab" || e.key === "Escape") hide();
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const btns = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")];
      const pos = btns.findIndex((b) => b === document.activeElement);
      const next = e.key === "ArrowDown" ? pos + 1 : Math.max(0, pos) - 1;
      btns.at(next % btns.length)?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const capture = { signal, capture: true };
  document.addEventListener("contextmenu", onMenu, capture);
  document.addEventListener("contextmenu", onMenu, { signal });
  document.addEventListener("click", onMenu, capture);
  for (const ev of ["blur", "resize", "scroll"])
    window.addEventListener(ev, hide, { signal, capture: ev === "scroll" });
  signal.onabort = () => {
    stop();
    injected?.remove();
    menu.remove();
    toast.remove();
  };
  return ctrl;
}
