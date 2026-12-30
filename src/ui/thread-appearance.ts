import { loadNativeModules, parseThreadKey } from "../core/native-modules.ts";
import { channel, isPlainObject, type PlainObject } from "../core/rpc.ts";

export function extractEpochMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (isPlainObject(value)) {
    const ms = value.epochMilliseconds ?? value.epochMillis;
    if (typeof ms === "number" && Number.isFinite(ms)) return ms;
  }
  return null;
}

export function scopedThreadKey(scope: Element | null) {
  if (!scope) return;
  const side = scope.closest("[data-side-chat-pane]");
  for (const view of scope.querySelectorAll<HTMLElement>("[data-thread-find-key]")) {
    if (view.closest("[data-side-chat-pane]") === side) return view.dataset.threadFindKey;
  }
}

export function conversationScope(target: Element) {
  return (
    target.closest("[data-side-chat-pane]") ??
    target.closest("[data-chat-canvas],[data-chat-column]")
  );
}

export function detailsContentContainer(card: Element) {
  const box = card.querySelector(
    '[data-slot="scroll-area-viewport"],[data-base-ui-scroll-area-viewport],[data-scroll-area-viewport]',
  )?.firstElementChild;
  if (!(box instanceof HTMLElement)) return card;
  if (box.style.minWidth !== "0px" && box.dataset.slot !== "scroll-area-content") return box;
  const kids = box.querySelectorAll(":scope > :not([data-t3p-mount])");
  return kids.length === 1 && kids[0].tagName === "DIV" ? kids[0] : box;
}

export function detailsKey(card?: Element) {
  return card
    ?.closest<HTMLElement>('[data-workspace-focus-key^="details:"]')
    ?.dataset.workspaceFocusKey?.slice("details:".length);
}

const activeStates = new Set(["preparing", "queued", "starting", "running", "waiting"]);

// Read the same lightweight presentation data as T3's sidebar. No message
// contents or provider calls are needed, even when the sidebar is collapsed.
export function threadAppearance(row: PlainObject) {
  const status = isPlainObject(row.runtime) ? row.runtime.status : undefined;
  const approval = row.hasPendingApprovals === true || row.pendingSubagentRequest === "approval";
  const input = row.hasPendingUserInput === true || row.pendingSubagentRequest === "user_input";
  const background =
    status === "idle" &&
    Array.isArray(row.pendingBackgroundTasks) &&
    row.pendingBackgroundTasks.some(
      (task) =>
        isPlainObject(task) &&
        (task.awaited === true || task.kind === "subagent" || task.kind === "background_task"),
    );
  const running =
    (typeof status === "string" && activeStates.has(status)) ||
    row.remoteWorking === true ||
    background;
  return {
    createdAt: extractEpochMs(row.createdAt),
    project: typeof row.projectId === "string" ? row.projectId : undefined,
    pinned: row.pinnedAt != null,
    waiting: approval || input,
    needsInput: input && !approval,
    running,
    guest: typeof row.pendingGuestMessageCount === "number" && row.pendingGuestMessageCount > 0,
  };
}
export type ThreadAppearance = ReturnType<typeof threadAppearance>;

// A tool may be inside a collapsed disclosure. Inspect only the lifecycle
// fields of the current turn, stopping at its prompt or final reply.
const activeItemStates = new Set(["running", "inProgress", "pending", "waiting"]);

export function currentItemType(items: unknown, threadId: string): string | undefined {
  if (!Array.isArray(items)) return;
  for (let index = items.length - 1; index >= 0; index--) {
    const row = items[index];
    if (!isPlainObject(row)) continue;
    const item = isPlainObject(row.item) ? row.item : row;
    if (row.visibility === "inherited" || (item.threadId && item.threadId !== threadId)) continue;
    if (item.type === "user_message") return;
    if (typeof item.type !== "string") continue;
    if (typeof item.status === "string" && activeItemStates.has(item.status)) return item.type;
    if (item.type === "assistant_message" && item.phase === "final_answer") return;
  }
}

function liveItemType(state: unknown, threadId: string) {
  if (!isPlainObject(state) || state.status !== "live" || !isPlainObject(state.data)) return;
  const data = state.data.value;
  if (!isPlainObject(data) || !isPlainObject(data.thread) || data.thread.id !== threadId) return;
  const items =
    Array.isArray(data.turnItems) && data.turnItems.length ? data.turnItems : data.visibleTurnItems;
  return currentItemType(items, threadId);
}

export function observeCurrentItem(key: string, onChange: (type: string | undefined) => void) {
  const ref = parseThreadKey(key);
  if (!ref) return;
  let stopped = false;
  let stop: (() => void) | undefined;
  // The atom is already mounted by the open conversation. Retain only the
  // item type and skip UI updates for successive deltas of the same type.
  void loadNativeModules()
    .then(({ details, registry }) => {
      if (stopped || !details) return;
      const atom = details.stateAtom(ref);
      let previous: string | undefined;
      const read = () => {
        if (stopped) return;
        const type = liveItemType(registry.get(atom), ref.threadId);
        if (type === previous) return;
        previous = type;
        onChange(type);
      };
      stop = registry.subscribe(atom, read);
      read();
    })
    .catch(dispose);

  function dispose() {
    stopped = true;
    stop?.();
    stop = undefined;
  }
  return dispose;
}

export function createThreadAppearanceSource() {
  let entries = new Map<string, ThreadAppearance>();
  let unsubscribe: (() => void) | undefined;
  let enabled = false;
  let generation = 0;
  const changed = channel<[]>();
  async function connect(request: number) {
    const { owner, threads, registry } = await loadNativeModules();
    if (request !== generation) return;
    const shells = [...Object.values(threads), ...Object.values(owner)].find(
      (v): v is PlainObject =>
        isPlainObject(v) && ("threadShellsAtom" in v || "navigationThreadShellsAtom" in v),
    );
    // The quiet atom coalesces streaming ticks while retaining status changes.
    const atom =
      shells?.quietThreadShellsAtom ??
      shells?.navigationThreadShellsAtom ??
      shells?.threadShellsAtom;
    if (!atom) return;
    const cached = new WeakMap<PlainObject, ThreadAppearance>();
    const update = () => {
      if (request !== generation) return;
      const snapshot = registry.get(atom);
      if (!Array.isArray(snapshot) && !(snapshot instanceof Map)) return;
      const rows = snapshot instanceof Map ? snapshot.values() : snapshot;
      const next = new Map<string, ThreadAppearance>();
      let dirty = false;
      for (const row of rows) {
        if (!isPlainObject(row) || typeof row.id !== "string") continue;
        const key = row.environmentId ? row.environmentId + ":" + row.id : row.id;
        const previous = entries.get(key);
        let value = cached.get(row);
        if (!value) {
          value = threadAppearance(row);
          cached.set(row, value);
        }
        if (
          previous !== value &&
          (!previous ||
            previous.project !== value.project ||
            previous.createdAt !== value.createdAt ||
            previous.pinned !== value.pinned ||
            previous.running !== value.running ||
            previous.waiting !== value.waiting ||
            previous.needsInput !== value.needsInput ||
            previous.guest !== value.guest)
        )
          dirty = true;
        next.set(key, value);
      }
      if (!dirty && next.size === entries.size) return;
      entries = next;
      changed.emit();
    };
    unsubscribe = registry.subscribe(atom, update);
    update();
  }
  function setEnabled(next: boolean) {
    if (enabled === next) return;
    enabled = next;
    generation++;
    if (!enabled) {
      unsubscribe?.();
      unsubscribe = undefined;
      entries.clear();
      return;
    }
    void connect(generation).catch(() => {
      /* Older frontends still expose native status icons. */
    });
  }
  return {
    get(key: string | undefined | null) {
      return key ? entries.get(key) : undefined;
    },
    subscribe: changed.on,
    setEnabled,
    dispose: () => setEnabled(false),
  };
}

export type ThreadAppearanceSource = ReturnType<typeof createThreadAppearanceSource>;
