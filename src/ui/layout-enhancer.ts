import type { DomObserverHub } from "./dom-observer.ts";

export interface LayoutEnhancerOptions {
  enabled: boolean;
  expandThinking: boolean;
}

const REASONING_ENTRY_SELECTOR = '[data-work-entry-id][data-v2-item-type="reasoning"]';

export function shouldAutoExpandThinking(entry: Element, seen: ReadonlySet<string>): string | null {
  if (entry.getAttribute("data-v2-item-type") !== "reasoning") return null;
  const id = entry.getAttribute("data-work-entry-id");
  if (!id || seen.has(id)) return null;
  const toggle = entry.querySelector<HTMLElement>('[role="button"][aria-expanded="false"]');
  return toggle ? id : null;
}

export function installLayoutEnhancer(domHub?: DomObserverHub) {
  let opts: LayoutEnhancerOptions = {
    enabled: false,
    expandThinking: false,
  };
  let frame = 0;
  let disposed = false;
  let unsubDom: (() => void) | null = null;
  const expandedReasoningIds = new Set<string>();

  function sync() {
    frame = 0;
    if (disposed || !opts.enabled || !opts.expandThinking) return;
    const entries = document.querySelectorAll(REASONING_ENTRY_SELECTOR);
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const id = shouldAutoExpandThinking(entry, expandedReasoningIds);
      if (!id) continue;
      expandedReasoningIds.add(id);
      entry.querySelector<HTMLElement>('[role="button"][aria-expanded="false"]')?.click();
    }
  }

  function schedule() {
    if (!disposed) frame ||= requestAnimationFrame(sync);
  }

  const fallbackObserver = domHub
    ? null
    : new MutationObserver(() => {
        if (!frame && !disposed) schedule();
      });

  return {
    configure(next: LayoutEnhancerOptions) {
      const wasActive = opts.enabled && opts.expandThinking;
      if (!next.expandThinking) expandedReasoningIds.clear();
      opts = { ...next };
      const isActive = opts.enabled && opts.expandThinking;
      if (isActive && !wasActive) {
        if (domHub) {
          unsubDom = domHub.subscribe("thinking", schedule);
        } else {
          fallbackObserver?.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["aria-expanded", "data-v2-item-type"],
          });
        }
      } else if (!isActive && wasActive) {
        unsubDom?.();
        unsubDom = null;
        fallbackObserver?.disconnect();
      }
      schedule();
    },
    dispose() {
      disposed = true;
      unsubDom?.();
      unsubDom = null;
      fallbackObserver?.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
