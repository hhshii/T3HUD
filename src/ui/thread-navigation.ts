import type { NativeData } from "../core/native-types.ts";
import type { Round, ThreadRef } from "../core/thread-review.ts";

function timeline(ref: ThreadRef) {
  const key = ref.environmentId + ":" + ref.id;
  return Array.from(document.querySelectorAll<HTMLElement>("[data-thread-find-key]")).find(
    (el) =>
      el.dataset.threadFindKey === key &&
      el.checkVisibility({ visibilityProperty: true }) &&
      !el.closest('[hidden],[aria-hidden="true"]'),
  );
}

// T3 virtualizes rows and prepends history when its scroll area reaches the top.
// Verify the actual message ID before highlighting, including after history pagination.
export async function jumpToRound(
  native: NativeData,
  ref: ThreadRef,
  rounds: Round[],
  round: Round,
  signal: AbortSignal,
) {
  if (!timeline(ref)) await native.openThread(ref.environmentId, ref.id);
  const positions = new Map<string, number>();
  for (const item of rounds) for (const id of item.ids) positions.set(id, item.number);
  const deadline = performance.now() + 6000;
  let starting = true;
  let lastTop = -1;
  let loadedStart = Infinity;
  let jumpToTop = true;
  while (!signal.aborted && performance.now() < deadline) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 55));
    if (signal.aborted) break;
    const root = timeline(ref);
    if (!root && !starting) break;
    const scroller = root?.querySelector<HTMLElement>(".messages-timeline-scroll");
    if (!scroller) continue;
    starting = false;
    const rows = Array.from(
      scroller.querySelectorAll<HTMLElement>('[data-message-id][data-timeline-row-kind="message"]'),
    );
    const target = rows.find((el) => el.dataset.messageId === round.id);
    if (target) {
      target.scrollIntoView({ block: "start", behavior: "instant" });
      target.animate(
        [
          { backgroundColor: "color-mix(in oklab, var(--t3p-theme) 18%, transparent)" },
          { backgroundColor: "transparent" },
        ],
        { duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1400 },
      );
      return true;
    }
    const box = scroller.getBoundingClientRect();
    const visible = rows.flatMap((el) => {
      const n = positions.get(el.dataset.messageId ?? "");
      const rect = el.getBoundingClientRect();
      return n && rect.bottom > box.top && rect.top < box.bottom ? [n] : [];
    });
    if (!visible.length) continue;
    const first = Math.min(...visible);
    const last = Math.max(...visible);
    if (first > round.number && jumpToTop) {
      // Jumping straight to older history avoids stepping through every visible row.
      if (first < loadedStart) {
        loadedStart = first;
        scroller.scrollTop = 0;
      }
      continue;
    }
    jumpToTop = false;
    if (first <= round.number && last >= round.number) return false;
    if (scroller.scrollTop === lastTop) continue;
    lastTop = scroller.scrollTop;
    const direction = last < round.number ? 1 : -1;
    const distance = Math.min(
      5,
      Math.ceil(Math.abs(first - round.number) / Math.max(1, last - first + 1)),
    );
    scroller.scrollTop += box.height * direction * distance * 0.78;
  }
  return false;
}
