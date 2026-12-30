import { isPlainObject } from "../core/rpc.ts";
import type { PluginContext, RpcMessage } from "../core/types.ts";
import { scopedThreadKey } from "./thread-appearance.ts";

const COMPACTION_TERMINAL_RE =
  /→|\b(compacted|failed|stopped|cancelled|canceled|completed)\b|已压缩|自动压缩|已停止|失败|无法压缩|無法壓縮|壓縮已停止|圧縮済み|圧縮を停止|圧縮できません|압축됨|압축 중지|압축 실패|arrêtée|échoué|gestoppt|fehlgeschlagen|detenida|falló|остановлено|не удалось/i;

const COMPACTING_TEXT_RE =
  /\bcompacting\b|正在压缩|正在缓存过期前压缩|压缩中|正在壓縮|正在快取過期前壓縮|壓縮中|圧縮中|コンテキストを圧縮中|압축 중|컨텍스트 압축 중|compression du contexte en cours|komprimierung läuft|kontext wird komprimiert|compactando|сжатие контекста\.\.\.|выполняется сжатие|sıkıştırılıyor|đang nén|กำลังย่อบริบท/i;

const ACTIVE_STATUSES = new Set(["running", "inProgress", "pending"]);
const TERMINAL_STATUSES = new Set(["completed", "failed", "interrupted", "cancelled", "canceled"]);

export function isCompactingText(text: string | null | undefined): boolean {
  if (!text) return false;
  if (COMPACTION_TERMINAL_RE.test(text)) return false;
  return COMPACTING_TEXT_RE.test(text);
}

/**
 * Checks whether a chat column / pane DOM currently shows an active context compaction row.
 */
export function isCompactingInDom(scope: ParentNode = document): boolean {
  const side =
    typeof Element !== "undefined" && scope instanceof Element
      ? scope.closest("[data-side-chat-pane]")
      : undefined;
  const belongs = (row: Element) =>
    side === undefined || row.closest("[data-side-chat-pane]") === side;
  // 1. Active timeline context-compaction separator row:
  //    T3 renders the `.live-activity-focus` shimmer wrapper ONLY while `row.active === true`.
  //    Completed rows (including `Context compacted 120k → 34k tokens` which contain 2 SVGs)
  //    never render `.live-activity-focus`.
  const compactionRows = scope.querySelectorAll('[data-timeline-row-kind="context-compaction"]');
  for (const row of compactionRows) {
    if (!belongs(row)) continue;
    if (row.querySelector(".live-activity-focus")) return true;
    const sep = row.querySelector('[role="separator"]');
    const label = sep?.getAttribute("aria-label") ?? row.textContent ?? "";
    if (isCompactingText(label)) return true;
  }

  // 2. Active working indicator row while compacting:
  //    T3 renders `.live-activity-focus` + the compaction `<svg>` icon inside `lv`
  //    (even in locales like zh where "Compacting for 3s" translates to "已压缩 3s").
  //    "Setting up worktree…" has `.live-activity-focus` with no icon, and normal "Working" has neither.
  const workingRows = scope.querySelectorAll('[data-timeline-row-kind="working"]');
  for (const row of workingRows) {
    if (!belongs(row)) continue;
    if (row.querySelector(".live-activity-focus") && row.querySelector("svg")) return true;
    if (isCompactingText(row.textContent)) return true;
  }

  const nowLines = scope.querySelectorAll("[data-thread-now-line]");
  for (const row of nowLines) {
    if (!belongs(row)) continue;
    if (isCompactingText(row.textContent)) return true;
  }

  return false;
}

export interface CompactionTracker {
  isThreadCompacting(threadIdOrKey: string | null | undefined): boolean;
  isScopeCompacting(scope: Element | null): boolean;
  getCompactingThreads(): ReadonlySet<string>;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

function unwrapItem(row: Record<string, unknown>): Record<string, unknown> {
  return isPlainObject(row.item) ? unwrapItem(row.item) : row;
}

export interface CompactionUpdate {
  threadId: string;
  itemId: string;
  running: boolean;
  snapshotReset?: boolean;
}

export function extractCompactionUpdates(messages: RpcMessage[] | null): CompactionUpdate[] {
  if (!messages) return [];
  const updates: CompactionUpdate[] = [];
  const visit = (node: unknown, fallbackThreadId?: string) => {
    if (!isPlainObject(node)) return;
    if (Array.isArray(node.values)) {
      for (const v of node.values) visit(v, fallbackThreadId);
      return;
    }
    if (node.kind === "snapshot" && isPlainObject(node.projection)) {
      const proj = node.projection;
      const tid =
        isPlainObject(proj.thread) && typeof proj.thread.id === "string"
          ? proj.thread.id
          : fallbackThreadId;
      if (!tid) return;
      const hasItems = Array.isArray(proj.turnItems) || Array.isArray(proj.visibleTurnItems);
      if (hasItems) {
        updates.push({ threadId: tid, itemId: "", running: false, snapshotReset: true });
      }
      for (const listKey of ["turnItems", "visibleTurnItems"] as const) {
        const list = proj[listKey];
        if (!Array.isArray(list)) continue;
        for (const entry of list) {
          if (!isPlainObject(entry)) continue;
          const item = unwrapItem(entry);
          if (item.type !== "compaction") continue;
          const itemId = typeof item.id === "string" ? item.id : `snap:${tid}`;
          const status = typeof item.status === "string" ? item.status : "";
          updates.push({
            threadId: tid,
            itemId,
            running: ACTIVE_STATUSES.has(status),
          });
        }
      }
      return;
    }
    if (node.kind === "provider-turn.updated") {
      const turn = isPlainObject(node.turn) ? node.turn : node;
      const status = typeof turn.status === "string" ? turn.status : "";
      const tid =
        (typeof turn.threadId === "string" && turn.threadId) ||
        (typeof node.threadId === "string" && node.threadId) ||
        fallbackThreadId;
      if (tid && TERMINAL_STATUSES.has(status)) {
        updates.push({ threadId: tid, itemId: "", running: false, snapshotReset: true });
      }
      return;
    }
    if (node.kind === "turn-item.updated" || node.type === "compaction") {
      const item = unwrapItem(node);
      if (item.type !== "compaction") return;
      const tid =
        (typeof item.threadId === "string" && item.threadId) ||
        (typeof node.threadId === "string" && node.threadId) ||
        fallbackThreadId;
      if (!tid) return;
      const itemId = typeof item.id === "string" ? item.id : `item:${tid}`;
      const status = typeof item.status === "string" ? item.status : "";
      updates.push({
        threadId: tid,
        itemId,
        running: ACTIVE_STATUSES.has(status),
      });
    }
  };
  for (const msg of messages) visit(msg);
  return updates;
}

export function createCompactionTracker(host: PluginContext): CompactionTracker {
  // Map<threadId, Set<compactionItemId>>
  const activeByThread = new Map<string, Set<string>>();
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const fn of listeners) fn();
  };

  const unsubRpc = host.onRpcInbound((_raw, parsed) => {
    const updates = extractCompactionUpdates(parsed);
    if (!updates.length) return;
    let changed = false;
    for (const { threadId, itemId, running, snapshotReset } of updates) {
      if (snapshotReset) {
        if (activeByThread.delete(threadId)) changed = true;
        continue;
      }
      let set = activeByThread.get(threadId);
      if (running) {
        if (!set) {
          set = new Set();
          activeByThread.set(threadId, set);
        }
        if (!set.has(itemId)) {
          set.add(itemId);
          changed = true;
        }
      } else if (set?.delete(itemId)) {
        if (set.size === 0) activeByThread.delete(threadId);
        changed = true;
      }
    }
    if (changed) emit();
  });

  function normalizeId(raw: string | null | undefined): string | null {
    if (!raw) return null;
    if (activeByThread.has(raw)) return raw;
    const colon = raw.indexOf(":");
    if (colon >= 0) {
      const tail = raw.slice(colon + 1);
      if (activeByThread.has(tail)) return tail;
    }
    return null;
  }

  return {
    isThreadCompacting(threadIdOrKey) {
      return normalizeId(threadIdOrKey) !== null;
    },
    isScopeCompacting(scope) {
      if (scope && isCompactingInDom(scope)) return true;
      const tid =
        scopedThreadKey(scope) ??
        (scope?.closest("[data-side-chat-pane]") ? null : host.getActiveThreadId());
      return normalizeId(tid) !== null;
    },
    getCompactingThreads() {
      return new Set(activeByThread.keys());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      unsubRpc();
      activeByThread.clear();
      listeners.clear();
    },
  };
}
