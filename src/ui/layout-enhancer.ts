export interface LayoutEnhancerOptions {
  enabled: boolean;
  expandThinking: boolean;
}

const WORK_ENTRY_SELECTOR = "[data-work-entry-id][data-v2-item-type]";

export function shouldAutoExpandThinking(entry: Element, seen: ReadonlySet<string>): string | null {
  if (entry.getAttribute("data-v2-item-type") !== "reasoning") return null;
  const id = entry.getAttribute("data-work-entry-id");
  if (!id || seen.has(id)) return null;
  const toggle = entry.querySelector<HTMLElement>('[role="button"][aria-expanded="false"]');
  return toggle ? id : null;
}

export function installLayoutEnhancer() {
  let opts: LayoutEnhancerOptions = {
    enabled: false,
    expandThinking: false,
  };
  let frame = 0;
  let disposed = false;
  const expandedReasoningIds = new Set<string>();

  function sync() {
    frame = 0;
    if (disposed || !opts.enabled || !opts.expandThinking) return;
    const entries = document.querySelectorAll(WORK_ENTRY_SELECTOR);
    for (const entry of entries) {
      const id = shouldAutoExpandThinking(entry, expandedReasoningIds);
      if (!id) continue;
      expandedReasoningIds.add(id);
      entry.querySelector<HTMLElement>('[role="button"][aria-expanded="false"]')?.click();
    }
  }

  function schedule() {
    if (!disposed) frame ||= requestAnimationFrame(sync);
  }

  const observer = new MutationObserver((records) => {
    if (frame || disposed) return;
    for (const { target } of records) {
      if (!(target instanceof Element)) continue;
      if (target.closest("[data-t3p-mount]")) continue;
      if (
        target.closest("[data-chat-canvas]") ||
        target.matches("[data-chat-canvas]") ||
        target.querySelector?.("[data-chat-canvas]")
      )
        return schedule();
    }
  });

  return {
    configure(next: LayoutEnhancerOptions) {
      const wasActive = opts.enabled && opts.expandThinking;
      if (!next.expandThinking) expandedReasoningIds.clear();
      opts = { ...next };
      const isActive = opts.enabled && opts.expandThinking;
      if (isActive && !wasActive) {
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["aria-expanded", "data-v2-item-type"],
        });
      } else if (!isActive && wasActive) {
        observer.disconnect();
      }
      schedule();
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
