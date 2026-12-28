import { isPlainObject } from "./common.ts";
import { olderTurnCounts, TpsStore, type Row } from "./tps-engine.ts";
import type { SpeedHistory } from "./tps-history.ts";
import { sampleMs } from "./tps-series.ts";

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

export function observeTokens(
  source: Source,
  ref: ThreadRef,
  render: (store: TpsStore | null) => void,
  speedHistory?: SpeedHistory,
) {
  const { registry, details } = source;
  const atom = details.stateAtom(ref);
  let disposed = false;
  const store = new TpsStore(ref.threadId, speedHistory, ref.environmentId);
  let historyRead: AbortController | undefined;
  let timer: number | undefined;
  let current: WeakRef<Row> | undefined;
  function resetHistory() {
    historyRead?.abort();
    historyRead = undefined;
  }
  function update() {
    if (disposed) return;
    const state = registry.get(atom);
    const projection = isPlainObject(state) && isPlainObject(state.data) && state.data.value;
    if (
      !isPlainObject(state) ||
      !isPlainObject(projection) ||
      state.status === "failed" ||
      state.status === "deleted" ||
      !isPlainObject(projection.thread) ||
      projection.thread.id !== ref.threadId
    ) {
      current = undefined;
      resetHistory();
      render(null);
      return;
    }
    const history = isPlainObject(state.history) ? state.history : null;
    const truncated =
      history?.hasMoreHistory === true || (Array.isArray(history?.gaps) && history.gaps.length > 0);
    if (current?.deref() !== state) {
      if (!store.update(projection, truncated)) return render(null);
      current = new WeakRef(state);
    }
    if (!store.needsHistory || state.status !== "live") resetHistory();
    if (store.needsHistory && state.status === "live" && !historyRead && source.readTurns) {
      const request = new AbortController();
      historyRead = request;
      source
        .readTurns(ref, request.signal)
        .then((rows) => {
          if (request.signal.aborted) return;
          store.setHistory(olderTurnCounts(rows));
          current = undefined;
          update();
        })
        .catch(() => {
          /* The visible rows stay marked partial when T3 cannot read older counts. */
        });
    }
    render(store);
    if (store.active && state.status === "live") schedule();
  }
  function schedule() {
    if (timer !== undefined || disposed) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      update();
    }, sampleMs);
  }
  const unsubscribe = registry.subscribe(atom, schedule);
  const dispose = () => {
    disposed = true;
    resetHistory();
    window.clearTimeout(timer);
    unsubscribe();
    store.retainCurrentCurve();
  };
  try {
    update();
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
