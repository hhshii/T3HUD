export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export function safeCall<R>(fn: () => R): R | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

export function channel<A extends unknown[]>() {
  const listeners = new Set<(...args: A) => void>();
  return {
    on(listener: (...args: A) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    emit(...args: A) {
      for (const listener of listeners) safeCall(() => listener(...args));
    },
  };
}
