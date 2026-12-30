import { isPlainObject, safeCall, type PlainObject as Row } from "./rpc.ts";

export interface ThreadRef {
  environmentId: string;
  threadId: string;
}

export function parseThreadKey(key: string) {
  const index = key.indexOf(":");
  if (index < 1 || index === key.length - 1) return;
  return { environmentId: key.slice(0, index), threadId: key.slice(index + 1) };
}

export type Registry = {
  get(atom: unknown): unknown;
  subscribe(atom: unknown, listener: () => void): () => void;
};
export interface ThreadDetails {
  stateAtom(ref: ThreadRef): unknown;
}

function service<T>(module: Row, ...keys: string[]): T {
  const matches = Object.values(module).filter(
    (value) => isPlainObject(value) && keys.every((key) => key in value),
  );
  if (matches.length !== 1) throw new Error("T3 service unavailable: " + keys[0]);
  return matches[0] as T;
}
async function resolveModules() {
  const raw =
    document.querySelector<HTMLScriptElement>("script[data-t3p-native]")?.dataset.t3pNative;
  const bindings = raw && (JSON.parse(raw) as Record<string, string>);
  if (!bindings) throw new Error("Missing native module bindings");
  const load = (file: string): Promise<Row> => {
    if (!/^assets\/[\w.-]+\.js$/.test(file)) throw new Error("Invalid T3 module");
    return import(/* @vite-ignore */ "/" + file);
  };
  const [owner, threads] = await Promise.all([load(bindings.owner), load(bindings.threads)]);
  const registry = service<Registry>(owner, "get", "subscribe", "mount", "refresh");
  const details = safeCall(() => service<ThreadDetails>(threads, "threadAtom", "stateAtom"));
  const providers = safeCall(() => service<Row>(owner, "providersByEnvironmentAtom"));
  return { owner, threads, registry, bindings, details, providers };
}

// Bindings are fixed for the lifetime of the loaded frontend. A failed import
// can be retried when another module is enabled.
let modules: ReturnType<typeof resolveModules> | undefined;
export function loadNativeModules() {
  return (modules ??= resolveModules().catch((error) => {
    modules = undefined;
    throw error;
  }));
}
