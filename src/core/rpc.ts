// Shared RPC frame helpers. Bundled into both the plugin host and the TPS engine.
import type { RpcMessage } from "./types.ts";

export type PlainObject = Record<string, unknown>;

export const isPlainObject = (v: unknown): v is PlainObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const safeCall = <R>(fn: () => R): R | undefined => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};

/** Replaces compact numeric IDs with entries from the frame's `ids` table, in place and at most once. */
export function decodeCompactIds<F>(frame: F): F {
  if (!isPlainObject(frame) || frame.__t3IdsDecoded || !Array.isArray(frame.ids)) return frame;
  const tbl = frame.ids;
  const id = (v: unknown) => (typeof v === "number" && v >= 0 && v < tbl.length ? tbl[v] : v);
  const walk = (o: PlainObject) => {
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "number" && (k === "id" || k.endsWith("Id"))) o[k] = id(v);
      else if (Array.isArray(v) && k.endsWith("Ids")) v.forEach((x, i) => void (v[i] = id(x)));
      else if ((k === "item" || k === "payload" || k === "nativeThreadRef") && isPlainObject(v))
        walk(v);
    }
  };
  for (const v of Object.values(isPlainObject(frame.projection) ? frame.projection : frame))
    for (const el of Array.isArray(v) ? v : [v]) if (isPlainObject(el)) walk(el);
  (frame as PlainObject).__t3IdsDecoded = true;
  return frame;
}

export function parseJsonMessages(raw: string): RpcMessage[] {
  if (typeof raw !== "string" || raw.length < 2) return [];
  const s = raw.charCodeAt(0) <= 32 ? raw.trim() : raw;
  if (s.charCodeAt(0) !== 123 && s.charCodeAt(0) !== 91) return [];
  const p = safeCall<unknown>(() => JSON.parse(s));
  return p === undefined ? [] : Array.isArray(p) ? (p as RpcMessage[]) : [p as RpcMessage];
}
