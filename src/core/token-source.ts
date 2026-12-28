import { isPlainObject, safeCall, type PlainObject as Row } from "./rpc.ts";
import type { TpsStoreLike } from "./types.ts";

export interface ThreadRef {
  environmentId: string;
  threadId: string;
}
type Registry = {
  get(atom: unknown): unknown;
  subscribe(atom: unknown, listener: () => void): () => void;
};
interface Source {
  registry: Registry;
  details: { stateAtom(ref: ThreadRef): unknown };
  readTurns?: (ref: ThreadRef, signal: AbortSignal) => Promise<unknown[]>;
}

function service<T>(module: Row, ...keys: string[]): T {
  const matches = Object.values(module).filter(
    (value) => isPlainObject(value) && keys.every((key) => key in value),
  );
  if (matches.length !== 1) throw new Error("T3 service unavailable: " + keys[0]);
  return matches[0] as T;
}
export async function loadTokenSource(): Promise<Source> {
  const raw =
    document.querySelector<HTMLScriptElement>("script[data-t3p-native]")?.dataset.t3pNative;
  const bindings = raw && JSON.parse(raw);
  if (!bindings) throw new Error("Missing native module bindings");
  const load = (file: string): Promise<Row> => {
    if (!/^assets\/[\w.-]+\.js$/.test(file)) throw new Error("Invalid T3 module");
    return import(/* @vite-ignore */ "/" + file);
  };
  const [owner, threads] = await Promise.all([load(bindings.owner), load(bindings.threads)]);
  const registry = service<Registry>(owner, "get", "subscribe", "mount", "refresh");
  const source: Source = { registry, details: service(threads, "threadAtom", "stateAtom") };
  const query = owner[bindings.query],
    factory = owner[bindings.makeQuery],
    runtime = owner[bindings.runtime];
  if (typeof query === "function" && typeof factory === "function" && runtime) {
    source.readTurns = async ({ environmentId, threadId }, signal) => {
      // A bounded timeline can omit older prompts. Ask T3 for turn records
      // alone, without opening history or loading earlier messages.
      const create = factory(runtime, {
        label: "t3hud:session-tokens",
        tag: "orchestration.getThreadProjection",
        staleTimeMs: 0,
        idleTtlMs: 0,
      });
      const atom = create({
        environmentId,
        input: { threadId, fields: ["providerTurns"], acceptPrunedOffWindowMessages: true },
      });
      const read = await query(registry, atom, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        reportFailure: false,
      });
      signal.throwIfAborted();
      if (
        read?._tag !== "Success" ||
        read.value?.thread?.id !== threadId ||
        !Array.isArray(read.value?.providerTurns)
      )
        throw new Error("Missing provider turns");
      return read.value.providerTurns;
    };
  }
  return source;
}

// T3 caches a decoded projection and may resume its subscription without
// replaying the snapshot. Translate only the timestamp fields the RPC reader uses.
function wireTime(value: unknown) {
  return isPlainObject(value) ? (value.epochMilliseconds ?? value.epochMillis) : value;
}
function wireRow(row: Row): Row {
  if (isPlainObject(row.item)) return wireRow(row.item);
  return {
    ...row,
    startedAt: wireTime(row.startedAt),
    completedAt: wireTime(row.completedAt),
    updatedAt: wireTime(row.updatedAt),
    tokenUsage: isPlainObject(row.tokenUsage)
      ? { ...row.tokenUsage, updatedAt: wireTime(row.tokenUsage.updatedAt) }
      : row.tokenUsage,
  };
}
const rows = (raw: unknown) => (Array.isArray(raw) ? raw.filter(isPlainObject).map(wireRow) : []);

export function observeSnapshots(source: Source, ref: ThreadRef, store: TpsStoreLike) {
  const { registry, details } = source;
  const atom = details.stateAtom(ref);
  const controller = new AbortController();
  const { signal } = controller;
  let hydrated = false,
    requested = false;
  let cursor: unknown;

  function snapshot(projection: Row) {
    store.handleInboundMessage("", [{ _tag: "Chunk", values: [{ kind: "snapshot", projection }] }]);
  }

  function read() {
    if (signal.aborted) return;
    const state = registry.get(atom);
    if (!isPlainObject(state) || state.status !== "live" || !isPlainObject(state.data)) {
      hydrated = false;
      return;
    }
    const data = state.data.value;
    if (!isPlainObject(data) || !isPlainObject(data.thread) || data.thread.id !== ref.threadId)
      return;
    const history = isPlainObject(state.history) ? state.history : null;
    // Let the original RPC engine process all streaming updates between pages.
    if (hydrated && cursor === history?.historyCursor) return;
    hydrated = true;
    cursor = history?.historyCursor;
    const turnItems = rows(data.turnItems),
      visibleTurnItems = rows(data.visibleTurnItems);
    snapshot({
      thread: data.thread,
      updatedAt: wireTime(data.updatedAt),
      providerThreads: rows(data.providerThreads),
      providerTurns: rows(data.providerTurns),
      turnItems,
      visibleTurnItems,
    });
    if (requested || !source.readTurns) return;
    const turns = store.threads.get(ref.threadId)?.turns;
    const missing = (row: Row) =>
      typeof row.providerTurnId === "string" && !turns?.get(row.providerTurnId)?.status;
    if (
      !history?.hasMoreHistory &&
      !(Array.isArray(history?.gaps) && history.gaps.length) &&
      !turnItems.some(missing) &&
      !visibleTurnItems.some(missing)
    )
      return;
    requested = true;
    source
      .readTurns(ref, signal)
      .then((values) => {
        if (signal.aborted) return;
        const earlier = values
          .filter(isPlainObject)
          .filter((r) => typeof r.id === "string" && !turns?.get(r.id)?.status);
        if (earlier.length)
          snapshot({ thread: { id: ref.threadId }, providerTurns: earlier.map(wireRow) });
      })
      .catch(() => {
        requested = false;
      });
  }
  const stop = registry.subscribe(atom, read);
  try {
    read();
  } catch (error) {
    controller.abort();
    stop();
    throw error;
  }
  return () => {
    controller.abort();
    stop();
  };
}

export function installSnapshots(store: TpsStoreLike, signal: AbortSignal) {
  const active = new Map<string, () => void>();
  let source: Source | undefined;
  const sync = () => {
    if (!source || signal.aborted) return;
    const keys = new Set(
      Array.from(
        document.querySelectorAll<HTMLElement>("[data-thread-find-key]"),
        (el) => el.dataset.threadFindKey,
      ),
    );
    for (const [key, stop] of active)
      if (!keys.has(key)) {
        stop();
        active.delete(key);
      }
    for (const key of keys) {
      if (!key || active.has(key)) continue;
      const split = key.indexOf(":");
      if (split < 1 || split === key.length - 1) continue;
      const ref = { environmentId: key.slice(0, split), threadId: key.slice(split + 1) };
      const stop = safeCall(() => observeSnapshots(source!, ref, store));
      if (stop) active.set(key, stop);
    }
  };
  signal.addEventListener("abort", () => {
    active.forEach((stop) => stop());
    active.clear();
  });
  loadTokenSource()
    .then((api) => {
      source = api;
      sync();
    })
    .catch(() => {
      /* The WebSocket reader also works on older clients. */
    });
  return sync;
}
