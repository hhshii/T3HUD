// Share one document observer. Most streaming changes affect only the
// editor or the active message and can skip workspace reconciliation.
export type DomRegion = "sidebar" | "composer" | "orb" | "thinking" | "reading";
type DomListener = (target?: Element) => void;

export interface DomObserverHub {
  subscribe(region: DomRegion, listener: DomListener): () => void;
  dispose(): void;
}

const SIDEBAR_ROOT = "[data-app-sidebar]";
const COMPOSER_FORM = '[data-chat-composer-form="true"]';
const DETAILS_CARD = "[data-thread-details-card]";
const WORK_ENTRY = "[data-work-entry-id]";
const COMPACTION_OR_WORKING =
  '[data-timeline-row-kind="context-compaction"],[data-timeline-row-kind="working"],[data-thread-now-line]';
const COMPOSER_RELEVANT =
  '[data-chat-header],[data-chat-composer-main-surface="true"],[data-chat-composer-form="true"],[data-side-chat-pane],[data-thread-item],[data-thread-find-key],[data-thread-now-line],[data-timeline-row-kind="context-compaction"],[data-timeline-row-kind="working"]';
const ORB_RELEVANT = `${DETAILS_CARD},${COMPOSER_FORM},${WORK_ENTRY},[data-thread-item],${COMPACTION_OR_WORKING}`;
const SIDEBAR_RELEVANT = `${SIDEBAR_ROOT},${COMPACTION_OR_WORKING}`;
const THINKING_RELEVANT = '[data-v2-item-type="reasoning"],[data-work-entry-id]';
const READING_RELEVANT =
  ".chat-markdown-codeblock,.chat-markdown-table-container,[data-thread-find-bar]";

const OBSERVED_ATTRIBUTES = [
  "aria-label",
  "aria-busy",
  "aria-current",
  "aria-expanded",
  "data-chat-composer-main-surface",
  "data-side-chat-pane",
  "data-thread-find-key",
  "data-thread-item",
  "data-sidebar-section",
  "data-v2-item-type",
];

function listMatches(list: NodeList, selector: string): boolean {
  for (let i = 0; i < list.length; i++) {
    const node = list[i];
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    if (el.matches(selector)) return true;
    if (el.childElementCount > 0 && el.querySelector(selector)) return true;
  }
  return false;
}

function listHasElement(list: NodeList): boolean {
  for (let i = 0; i < list.length; i++) {
    if (list[i].nodeType === 1) return true;
  }
  return false;
}

export function createDomObserverHub(): DomObserverHub {
  const listeners: Record<DomRegion, Set<DomListener>> = {
    sidebar: new Set(),
    composer: new Set(),
    orb: new Set(),
    thinking: new Set(),
    reading: new Set(),
  };

  let observing = false;
  let disposed = false;

  const hasAnyListener = () =>
    listeners.sidebar.size > 0 ||
    listeners.composer.size > 0 ||
    listeners.orb.size > 0 ||
    listeners.thinking.size > 0 ||
    listeners.reading.size > 0;

  const notify = (region: DomRegion, target?: Element) => {
    for (const fn of listeners[region]) fn(target);
  };

  const observer = new MutationObserver((records) => {
    if (disposed) return;
    let wakeSidebar = false;
    let wakeComposer = false;
    let wakeOrb = false;
    let wakeThinking = false;
    let wakeReading = false;

    const wantSidebar = listeners.sidebar.size > 0;
    const wantComposer = listeners.composer.size > 0;
    const wantOrb = listeners.orb.size > 0;
    const wantThinking = listeners.thinking.size > 0;
    const wantReading = listeners.reading.size > 0;

    // Cache last skipped target within the batch so streaming bursts of 20+ tokens into
    // the same `.chat-markdown` container collapse to a single pointer comparison.
    let lastSkippedChildTarget: Node | null = null;
    let lastNonCompactionTextTarget: Node | null = null;

    for (let i = 0; i < records.length; i++) {
      if (
        (!wantSidebar || wakeSidebar) &&
        (!wantComposer || wakeComposer) &&
        (!wantOrb || wakeOrb) &&
        (!wantThinking || wakeThinking) &&
        (!wantReading || wakeReading)
      ) {
        break;
      }

      const rec = records[i];
      const rawTarget = rec.target;
      if (rawTarget.nodeType !== 1) continue;

      if (rec.type === "childList" && rawTarget === lastSkippedChildTarget) continue;

      const target = rawTarget as Element;

      // Ignore mutations inside our own mounted UI nodes.
      if (target.closest("[data-t3p-mount],.t3p-settings-page")) {
        if (rec.type === "childList") lastSkippedChildTarget = rawTarget;
        continue;
      }

      if (rec.type === "childList") {
        // A capped pre can keep exactly the same size as lines arrive.
        // Pass the local target so reading controls can update just this block.
        if (
          wantReading &&
          !wakeReading &&
          target.matches(
            ".chat-markdown-codeblock, .chat-markdown-shiki, .chat-markdown-shiki > pre, .chat-markdown-shiki > pre > code, .chat-markdown-shiki .line:last-child, .chat-markdown-table-container",
          )
        ) {
          notify("reading", target);
          lastSkippedChildTarget = rawTarget;
          continue;
        }
        if (target.closest(".composer-tiptap, .chat-markdown pre")) {
          lastSkippedChildTarget = rawTarget;
          continue;
        }
        if (
          wantReading &&
          !wakeReading &&
          (listMatches(rec.addedNodes, READING_RELEVANT) ||
            listMatches(rec.removedNodes, READING_RELEVANT))
        )
          wakeReading = true;
        if (target.closest(".chat-markdown")) {
          if (!wantReading || wakeReading) lastSkippedChildTarget = rawTarget;
          continue;
        }
      }

      if (rec.type === "attributes") {
        const attr = rec.attributeName;
        if (wantComposer && !wakeComposer) {
          if (
            attr === "data-chat-composer-main-surface" ||
            attr === "data-side-chat-pane" ||
            attr === "data-thread-find-key" ||
            attr === "data-thread-item" ||
            target.closest(COMPOSER_FORM + ",[data-thread-item]," + COMPACTION_OR_WORKING)
          )
            wakeComposer = true;
        }
        if (wantSidebar && !wakeSidebar) {
          if (
            (attr === "aria-current" ||
              attr === "aria-busy" ||
              attr === "aria-expanded" ||
              attr === "data-sidebar-section") &&
            target.closest(SIDEBAR_ROOT)
          ) {
            wakeSidebar = true;
          }
        }
        if (wantOrb && !wakeOrb) {
          if (
            (attr === "aria-label" ||
              attr === "aria-busy" ||
              attr === "aria-current" ||
              attr === "data-v2-item-type") &&
            target.closest(ORB_RELEVANT)
          ) {
            wakeOrb = true;
          }
        }
        if (wantThinking && !wakeThinking) {
          if (
            (attr === "aria-expanded" || attr === "data-v2-item-type") &&
            target.closest(WORK_ENTRY)
          ) {
            wakeThinking = true;
          }
        }
        continue;
      }

      // childList mutation: skip pure text-node churn (e.g. elapsed timer ticks "12s" -> "13s")
      // when neither added nor removed lists contain any Element nodes.
      const hasAddedEl = listHasElement(rec.addedNodes);
      const hasRemovedEl = listHasElement(rec.removedNodes);
      if (!hasAddedEl && !hasRemovedEl) {
        if (rawTarget === lastNonCompactionTextTarget) continue;
        // Text-only updates can matter only inside compaction/working indicators.
        if ((wantComposer || wantOrb || wantSidebar) && target.closest(COMPACTION_OR_WORKING)) {
          if (wantComposer) wakeComposer = true;
          if (wantOrb) wakeOrb = true;
          if (wantSidebar) wakeSidebar = true;
        } else {
          lastNonCompactionTextTarget = rawTarget;
        }
        continue;
      }

      const inSidebar = target.closest(SIDEBAR_ROOT) !== null;
      const inComposerForm = !inSidebar && target.closest(COMPOSER_FORM) !== null;
      const inCompaction = !inSidebar && target.closest(COMPACTION_OR_WORKING) !== null;

      if (wantSidebar && !wakeSidebar) {
        if (
          inSidebar ||
          inCompaction ||
          (hasAddedEl && listMatches(rec.addedNodes, SIDEBAR_RELEVANT)) ||
          (hasRemovedEl && listMatches(rec.removedNodes, SIDEBAR_RELEVANT))
        ) {
          wakeSidebar = true;
        }
      }

      if (wantComposer && !wakeComposer) {
        if (
          inComposerForm ||
          inCompaction ||
          (inSidebar && target.closest("[data-thread-item]") !== null) ||
          (hasAddedEl && listMatches(rec.addedNodes, COMPOSER_RELEVANT)) ||
          (hasRemovedEl && listMatches(rec.removedNodes, COMPOSER_RELEVANT))
        ) {
          wakeComposer = true;
        }
      }

      if (wantOrb && !wakeOrb) {
        if (
          inComposerForm ||
          inCompaction ||
          (inSidebar && target.closest("[data-thread-item]") !== null) ||
          target.closest(`${DETAILS_CARD},${WORK_ENTRY}`) !== null ||
          (hasAddedEl && listMatches(rec.addedNodes, ORB_RELEVANT)) ||
          (hasRemovedEl && listMatches(rec.removedNodes, ORB_RELEVANT))
        ) {
          wakeOrb = true;
        }
      }

      if (wantThinking && !wakeThinking) {
        if (
          target.closest(WORK_ENTRY) !== null ||
          (hasAddedEl && listMatches(rec.addedNodes, THINKING_RELEVANT))
        ) {
          wakeThinking = true;
        }
      }
    }

    if (wakeComposer) notify("composer");
    if (wakeSidebar) notify("sidebar");
    if (wakeOrb) notify("orb");
    if (wakeThinking) notify("thinking");
    if (wakeReading) notify("reading");
  });

  function syncObservation() {
    if (disposed) return;
    const needed = hasAnyListener();
    if (needed && !observing && document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: OBSERVED_ATTRIBUTES,
      });
      observing = true;
    } else if (!needed && observing) {
      observer.disconnect();
      observing = false;
    }
  }

  return {
    subscribe(region, listener) {
      listeners[region].add(listener);
      syncObservation();
      return () => {
        listeners[region].delete(listener);
        syncObservation();
      };
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      observing = false;
      listeners.sidebar.clear();
      listeners.composer.clear();
      listeners.orb.clear();
      listeners.thinking.clear();
      listeners.reading.clear();
    },
  };
}
