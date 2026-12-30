import { h, render } from "preact";
import { SettingsIcon } from "./SettingsIcon.tsx";
import { mountModelDetails } from "./model-details.ts";
import type { Translate } from "./settings-model.ts";
import "./model-picker.css";

const triggerSelector = "button[data-chat-provider-model-picker]";
const popupSelector = '[data-slot="popover-popup"]';
const suffix = "[data-chat-provider-model-picker-label] + span:not([data-slot])";
const matchName = "t3p-model-match";

// The native combobox encodes the provider length because both the provider
// and the model slug can contain colons. Ignore group headers and multi-selects.
export function selectedModelSlug(key: string) {
  const parts = /^model:(\d+):(.+)$/.exec(key);
  if (!parts) return "";
  const length = Number(parts[1]);
  return length > 0 && length < parts[2].length ? parts[2].slice(length) : "";
}

function searchFor(input: HTMLInputElement, text: string) {
  // Send the same input event as typing in T3's controlled search field.
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setValue) return;
  input.focus({ preventScroll: true });
  setValue.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.select();
}

function actionButton(kind: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "t3p-picker-action";
  button.dataset.t3pMount = kind;
  return button;
}

function targetsEffort(trigger: HTMLButtonElement, event: MouseEvent) {
  if (trigger.dataset.openToEffort === "true") return true;
  if (!trigger.matches('[data-composer-shortcut~="composer.effort"]')) return false;
  const segment = trigger.querySelector(suffix);
  if (!segment) return false;
  if (event.target instanceof Node && segment.contains(event.target)) return true;
  // T3's larger touch target is a pseudo-element on the outer button.
  if (!event.detail || event.target !== trigger) return false;
  const box = segment.getBoundingClientRect();
  return box.width > 0 && event.clientX >= box.left && event.clientX < box.right;
}

// Highlight literal matches without wrapping or replacing React's text nodes.
function highlightMatches(field: HTMLElement, query: string) {
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!terms.length) {
    CSS.highlights.delete(matchName);
    return;
  }
  const highlight = new Highlight();
  for (const provider of field.querySelectorAll(
    '[data-slot="combobox-item-content"] div > span.sr-only',
  )) {
    const name = provider.parentElement?.firstChild;
    if (!(name instanceof Text)) continue;
    const text = name.data.toLowerCase();
    if (text.length !== name.length) continue;
    for (const term of terms) {
      const index = text.indexOf(term);
      if (index < 0) continue;
      const range = new Range();
      range.setStart(name, index);
      range.setEnd(name, index + term.length);
      highlight.add(range);
    }
  }
  CSS.highlights.set(matchName, highlight);
}

function mountPicker(
  popup: HTMLElement,
  effortTrigger: HTMLButtonElement | undefined,
  t: Translate,
) {
  const content = popup.querySelector<HTMLElement>("[data-model-picker-content]");
  const column = popup.querySelector<HTMLElement>("[data-model-picker-effort]");
  const search = content?.querySelector<HTMLInputElement>('input[data-slot="combobox-input"]');
  const field = search?.closest("label")?.parentElement;
  if (!content || !search || !field) return;

  const controller = new AbortController();
  const { signal } = controller;
  const trigger = document.querySelector<HTMLButtonElement>(
    triggerSelector + '[aria-controls="' + CSS.escape(popup.id) + '"]',
  );
  const locate = actionButton("model-search");
  const back = actionButton("model-back");
  const current = () => {
    // A settings picker with a placeholder (None, Mixed) may carry the
    // default model in its internal form even though it has no selection.
    if (trigger && !trigger.querySelector("[data-chat-provider-model-picker-icon]")) return "";
    const values = content.querySelectorAll<HTMLInputElement>(':scope > input[aria-hidden="true"]');
    if (
      values.length !== 1 ||
      content.querySelector('[role="listbox"][aria-multiselectable="true"]')
    )
      return "";
    return selectedModelSlug(values[0].value);
  };
  const updateSearch = () => {
    const clearing = search.value.length > 0;
    const hidden = !clearing && !current();
    const title = clearing ? t("clearSearch") : t("locateModel");
    if (locate.hidden === hidden && locate.title === title) return;
    locate.hidden = hidden;
    locate.title = title;
    locate.setAttribute("aria-label", locate.title);
    render(h(SettingsIcon, { name: clearing ? "close" : "target", size: 15 }), locate);
  };
  locate.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
  locate.addEventListener("click", () => searchFor(search, search.value ? "" : current()), {
    signal,
  });
  field.append(locate);
  const updateDetails = column && trigger && mountModelDetails(trigger, field, t, signal);
  let frame = 0;
  let lastQuery = "";
  let rowsChanged = false;
  const sync = () => {
    frame = 0;
    updateSearch();
    updateDetails?.();
    if (lastQuery !== search.value || (lastQuery && rowsChanged)) {
      lastQuery = search.value;
      highlightMatches(field, lastQuery);
    }
    rowsChanged = false;
  };
  function schedule() {
    if (!frame) frame = requestAnimationFrame(sync);
  }
  // T3 clears the search itself when a provider shortcut is used. Reconcile
  // the action and highlighted words as the virtual list recycles rows.
  const rows = new MutationObserver((records) => {
    for (const record of records) {
      const el = record.target instanceof Element ? record.target : record.target.parentElement;
      if (el?.closest("[data-t3p-mount]")) continue;
      if (record.type !== "attributes") rowsChanged = true;
      schedule();
    }
  });
  rows.observe(content, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ["data-highlighted", "aria-selected", "value"],
  });
  search.addEventListener("input", schedule, { signal });
  search.addEventListener("focus", schedule, { signal });
  sync();

  // A direct click or T3's effort shortcut opens the small picker.
  // Keep T3's real effort, speed and permission controls and their handlers.
  const selected =
    column?.querySelector<HTMLElement>('[data-effort-level][aria-checked="true"]:enabled') ??
    column?.querySelector<HTMLElement>("[data-effort-row]:enabled");
  const heading = column?.firstElementChild?.firstElementChild;
  if (effortTrigger && column && selected && heading) {
    const expand = () => {
      // A quick Left during the native opening transition must win over
      // T3's deferred focus request for the effort column.
      delete effortTrigger.dataset.openToEffort;
      popup.removeAttribute("data-t3p-effort-only");
      back.remove();
      search.focus({ preventScroll: true });
    };
    back.title = t("showModels");
    back.setAttribute("aria-label", back.title);
    render(h(SettingsIcon, { name: "back" }), back);
    back.addEventListener("click", expand, { signal });
    heading.prepend(back);
    popup.setAttribute("data-t3p-effort-only", "");
    popup.addEventListener(
      "keydown",
      (event) => {
        if (
          !popup.hasAttribute("data-t3p-effort-only") ||
          event.key !== "ArrowLeft" ||
          event.isComposing ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          !column.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        expand();
      },
      { signal, capture: true },
    );
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: "nearest" });
  }

  return () => {
    rows.disconnect();
    cancelAnimationFrame(frame);
    CSS.highlights?.delete(matchName);
    controller.abort();
    if (effortTrigger) delete effortTrigger.dataset.openToEffort;
    popup.removeAttribute("data-t3p-effort-only");
    for (const button of [back, locate]) {
      render(null, button);
      button.remove();
    }
  };
}

export function installModelPicker(t: Translate) {
  let controller: AbortController | undefined;
  let pending: HTMLButtonElement | undefined;
  let active: HTMLElement | undefined;
  let unmount: (() => void) | undefined;
  let frame = 0;
  const removal = new MutationObserver(() => {
    if (!active?.isConnected) close();
  });
  function close() {
    removal.disconnect();
    unmount?.();
    unmount = undefined;
    active = undefined;
  }
  function open(popup: HTMLElement) {
    if (popup === active) return;
    close();
    const effortTrigger = pending?.getAttribute("aria-controls") === popup.id ? pending : undefined;
    active = popup;
    unmount = mountPicker(popup, effortTrigger, t);
    if (!unmount) {
      active = undefined;
      return;
    }
    pending = undefined;
    // Portals are direct children of body. Ignore changes in the chat stream.
    removal.observe(document.body, { childList: true });
  }
  function handleFocus(event: FocusEvent) {
    if (!(event.target instanceof Element)) return;
    const popup = event.target.closest<HTMLElement>(popupSelector);
    if (popup && popup.querySelector("[data-model-picker-content]")) open(popup);
  }
  function handleClick(event: MouseEvent) {
    if (!(event.target instanceof Element) || event.defaultPrevented) return;
    const trigger = event.target.closest<HTMLButtonElement>(triggerSelector);
    if (!trigger || trigger.disabled) return;
    if (trigger.getAttribute("aria-expanded") === "true") return;
    // A second click during the closing transition can reuse the same portal.
    if (active) close();
    pending = targetsEffort(trigger, event) ? trigger : undefined;
    if (pending) {
      // Same focus request as T3's Pick effort command.
      trigger.dataset.openToEffort = "true";
    }
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      const popup = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
      if (popup?.matches(popupSelector)) open(popup);
      if (!popup && pending === trigger) {
        delete trigger.dataset.openToEffort;
        pending = undefined;
      }
    });
  }
  function dispose() {
    controller?.abort();
    controller = undefined;
    cancelAnimationFrame(frame);
    if (pending) delete pending.dataset.openToEffort;
    pending = undefined;
    close();
  }
  return {
    setEnabled(enabled: boolean) {
      if (enabled === !!controller) return;
      if (!enabled) {
        dispose();
        return;
      }
      controller = new AbortController();
      const options = { signal: controller.signal, capture: true };
      document.addEventListener("click", handleClick, options);
      document.addEventListener("focusin", handleFocus, options);
      const popup = document.querySelector<HTMLElement>(
        popupSelector + ":has([data-model-picker-content])",
      );
      if (popup) open(popup);
    },
    dispose,
  };
}
