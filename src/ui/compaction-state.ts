import { isPlainObject } from "../core/rpc.ts";
import type { PluginContext, RpcMessage } from "../core/types.ts";

const COMPACTING_TEXT_RE =
  /\bcompacting\b|正在压缩|压缩上下文|压缩中|正在壓縮|壓縮上下文|壓縮中|圧縮中|コンテキストを圧縮|압축 중|컨텍스트 압축|compression du contexte|kontext wird komprimiert|compactando|сжатие контекста|sıkıştırılıyor|đang nén|กำลังย่อบริบท/i;

const TERMINAL_STATUSES = new Set(["completed", "failed", "interrupted", "cancelled", "canceled"]);

export function isCompactingText(text: string | null | undefined): boolean {
  if (!text) return false;
  return COMPACTING_TEXT_RE.test(text);
}

/**
 * Checks whether a chat column / pane DOM currently shows an active context compaction row.
 */
export function isCompactingInDom(scope: ParentNode = document): boolean {
  // 1. Active timeline context-compaction separator row (T3 renders an active shimmer duplicate
  //    or an active label like "Compacting context" / localized equivalent).
  const compactionRows = scope.querySelectorAll('[data-timeline-row-kind="context-compaction"]');
  for (const row of compactionRows) {
    const sep = row.querySelector('[role="separator"]');
    const label = sep?.getAttribute("aria-label") ?? row.textContent ?? "";
    if (isCompactingText(label)) return true;
    // Active shimmer row renders 2 sibling work-entry frames inside the separator wrapper.
    if (sep && sep.querySelectorAll("svg").length >= 2 && !/\d+\s*→\s*\d+/.test(label)) {
      return true;
    }
  }

  // 2. Working indicator row showing "Compacting for ..." / "Compacting…"
  const workingRows = scope.querySelectorAll(
    '[data-timeline-row-kind="working"], [data-thread-now-line]',
  );
  for (const row of workingRows) {
    if (isCompactingText(row.textContent)) return true;
  }

  return false;
}

function threadKeyFromDomScope(scope: Element | null): string | null {
  if (!scope) return null;
  const side = scope.closest<HTMLElement>("[data-side-chat-pane]");
  const view = Array.from(scope.querySelectorAll<HTMLElement>("[data-thread-find-key]")).find(
    (el) => el.closest("[data-side-chat-pane]") === side,
  );
  const raw = view?.dataset.threadFindKey;
  if (!raw) return null;
  return raw.startsWith("thread:") ? raw : raw.slice(raw.indexOf(":") + 1);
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
            running: status === "running" || status === "inProgress" || status === "pending",
          });
        }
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
        running:
          status === "running" ||
          status === "inProgress" ||
          status === "pending" ||
          (!status && !TERMINAL_STATUSES.has(status)),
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
      const tid = threadKeyFromDomScope(scope) ?? host.getActiveThreadId();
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
