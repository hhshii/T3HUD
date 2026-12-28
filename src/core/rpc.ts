import type { RpcMessage } from "./types.ts";

export type PlainObject = RpcMessage;
export function isActiveRun(status: unknown) {
  return (
    status === "preparing" ||
    status === "starting" ||
    status === "pending" ||
    status === "running" ||
    status === "waiting"
  );
}

export const isPlainObject = (v: unknown): v is PlainObject =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// The native client decodes wire dates to Effect DateTime.Utc before projecting a thread.
export function timestamp(input: unknown): number | null {
  const value = isPlainObject(input) ? (input.epochMilliseconds ?? input.epochMillis) : input;
  const ms = typeof value === "string" ? Date.parse(value) : value;
  return typeof ms === "number" && ms >= 0 && ms <= 8.64e15 ? ms : null;
}
export function safeCall<R>(fn: () => R): R | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

const decoded = Symbol.for("T3HUD.decodedIds");
export function decodeCompactIds<F>(frame: F): F {
  if (!isPlainObject(frame) || !Array.isArray(frame.ids) || decoded in frame) return frame;
  const ids: unknown[] = frame.ids;
  const dec = (x: unknown) =>
    typeof x === "number" && Number.isInteger(x) && typeof ids[x] === "string" ? ids[x] : x;
  const visit = (row: PlainObject) => {
    for (const k in row) {
      const v = row[k];
      if (k === "id" || k.endsWith("Id")) row[k] = dec(v);
      else if (k.endsWith("Ids") && Array.isArray(v)) row[k] = v.map(dec);
      else if ((k === "item" || k === "payload" || k === "nativeThreadRef") && isPlainObject(v))
        visit(v);
    }
  };
  const root = isPlainObject(frame.projection) ? frame.projection : frame;
  visit(root);
  for (const k in root) {
    const v = root[k];
    if (isPlainObject(v)) visit(v);
    else if (k !== "ids" && Array.isArray(v)) for (const r of v) if (isPlainObject(r)) visit(r);
  }
  return Object.defineProperty(frame, decoded, { value: true });
}

const requestType =
  /^(?:orchestration\.(?:getThreadProjection|subscribeThread)|peerLinks\.subscribeThread)$/;
export function threadRequest({ _tag, tag, payload }: RpcMessage) {
  if (_tag !== "Request" || typeof tag !== "string" || !requestType.test(tag)) return null;
  return isPlainObject(payload) && typeof payload.threadId === "string" ? payload.threadId : null;
}
export const rpcValues = (m: RpcMessage): unknown[] =>
  m._tag === "Chunk" && Array.isArray(m.values)
    ? m.values
    : m._tag === "Exit" && isPlainObject(m.exit) && m.exit._tag === "Success"
      ? [m.exit.value]
      : [];

export function parseJsonMessages(raw: string): RpcMessage[] {
  if (typeof raw !== "string" || raw.length < 2) return [];
  const p: unknown = safeCall(() => JSON.parse(raw));
  const list = Array.isArray(p) ? p.filter(isPlainObject) : isPlainObject(p) ? [p] : [];
  if (raw.includes('"ids"')) for (const m of list) rpcValues(m).forEach(decodeCompactIds);
  return list;
}

export function channel<A extends unknown[]>() {
  const listeners = new Set<(...args: A) => void>();
  return {
    get active() {
      return listeners.size > 0;
    },
    on(listener: (...args: A) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    emit(...args: A) {
      for (const listener of listeners) safeCall(() => listener(...args));
    },
  };
}
