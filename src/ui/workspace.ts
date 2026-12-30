import { h, render } from "preact";
import type { DomObserverHub } from "./dom-observer.ts";
import type { Translate } from "./settings-model.ts";
import { SettingsIcon } from "./SettingsIcon.tsx";
import { scopedThreadKey } from "./thread-appearance.ts";
import "./workspace.css";

const headerSelector = "[data-chat-column] > [data-chat-header]";
const shellSelector = '[data-slot="sidebar-wrapper"]';
const drawerSelector =
  '[data-thread-terminal-drawer][data-terminal-owner="drawer"][data-workspace-area="terminal"]';

// Focus temporarily reflows mounted panels. Native navigation restores them.
export function installWorkspace(hub: DomObserverHub, t: Translate) {
  const desktop = window.matchMedia("(min-width: 48rem)");
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.dataset.t3pMount = "focus-toggle";
  let stop: (() => void) | undefined;
  let exit: (() => void) | undefined;
  let frame = 0;

  function label() {
    const text = t(exit ? "leaveFocus" : "enterFocus");
    toggle.title = text;
    toggle.setAttribute("aria-label", text);
    toggle.setAttribute("aria-pressed", String(!!exit));
    render(h(SettingsIcon, { name: exit ? "shrink" : "focus", size: 16 }), toggle);
  }

  function enter() {
    const shell = toggle.closest<HTMLElement>(shellSelector);
    const column = toggle.closest<HTMLElement>("[data-chat-column]");
    if (!shell || !column || !desktop.matches) return;
    const controller = new AbortController();
    const { signal } = controller;
    const drawer = shell.querySelector<HTMLElement>(drawerSelector);
    const panel = shell.querySelector("[data-preview-panel-mode]");
    const tab = panel?.querySelector('[data-active-tab="true"]');
    const sidebar = shell.dataset.sidebarState;
    const current = scopedThreadKey(column);
    // Keep a hidden terminal's measured width stable during focus.
    if (drawer) shell.style.setProperty("--t3p-drawer-width", drawer.clientWidth + "px");
    shell.setAttribute("data-t3p-focus-view", "");

    const observer = new MutationObserver((records) => {
      if (
        records.some(
          (r) => r.attributeName === "aria-pressed" || r.attributeName === "aria-expanded",
        )
      ) {
        exit?.();
        return;
      }
      if (
        !toggle.isConnected ||
        column.inert ||
        shell.dataset.sidebarState !== sidebar ||
        shell.querySelector(drawerSelector) !== drawer ||
        shell.querySelector("[data-preview-panel-mode]") !== panel ||
        panel?.querySelector('[data-active-tab="true"]') !== tab ||
        scopedThreadKey(column) !== current
      )
        exit?.();
    });
    // Only watch the workspace shell and panel selection, never transcript text.
    observer.observe(shell, {
      subtree: true,
      attributeFilter: [
        "data-sidebar-state",
        "data-chat-column-maximized-away",
        "data-active-tab",
        "data-workspace-area",
        "data-thread-find-key",
      ],
    });
    if (column.parentElement) observer.observe(column.parentElement, { childList: true });
    observer.observe(column, { childList: true });
    const tabs = panel?.querySelector("[data-right-panel-tab-list]");
    if (tabs) observer.observe(tabs, { subtree: true, childList: true });
    const details = shell.querySelector("[data-thread-panel-toggle] button");
    if (details) observer.observe(details, { attributeFilter: ["aria-pressed", "aria-expanded"] });
    document.addEventListener(
      "click",
      (event) => {
        if (
          event.target instanceof Element &&
          event.target.closest(
            "a[href],.chat-markdown-file-link,[data-slot=context-chip],[data-command-palette] [role=option]",
          )
        )
          exit?.();
      },
      { capture: true, signal },
    );
    desktop.addEventListener("change", () => exit?.(), { signal });
    // Let T3's own Escape handlers for a running turn, find, menus and text
    // editing take precedence. Listen only while the view is active.
    window.addEventListener(
      "keydown",
      (event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.isComposing ||
          event.repeat ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          !(event.target instanceof Element) ||
          (event.target !== document.body && !column.contains(event.target)) ||
          event.target.closest("input,textarea,select,[data-side-chat-pane]") ||
          document.querySelector(
            '[data-thread-find-bar],[data-composer-command-drawer],[data-slot$="-popup"]:is([data-open],[data-ending-style]),:popover-open',
          )
        )
          return;
        event.preventDefault();
        exit?.();
      },
      { signal },
    );
    exit = () => {
      observer.disconnect();
      controller.abort();
      shell.removeAttribute("data-t3p-focus-view");
      shell.style.removeProperty("--t3p-drawer-width");
      exit = undefined;
      label();
    };
    label();
  }
  toggle.onclick = () => {
    if (exit) exit();
    else enter();
  };
  toggle.onkeydown = (event) => {
    if (exit && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      exit();
    }
  };

  function sync() {
    frame = 0;
    if (toggle.isConnected) return;
    exit?.();
    const header = document.querySelector(headerSelector);
    const controls = header?.querySelector("nav")?.parentElement;
    if (controls && header?.closest(shellSelector)) {
      label();
      controls.append(toggle);
    }
  }
  function dispose() {
    stop?.();
    stop = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    exit?.();
    toggle.remove();
    render(null, toggle);
  }
  return {
    setEnabled(enabled: boolean) {
      if (enabled === !!stop) return;
      if (!enabled) {
        dispose();
        return;
      }
      stop = hub.subscribe("composer", () => {
        if (!toggle.isConnected && !frame) frame = requestAnimationFrame(sync);
      });
      sync();
    },
    refreshLabels() {
      if (stop) label();
    },
    dispose,
  };
}
