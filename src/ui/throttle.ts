export interface Throttled {
  (): void;
  cancel(): void;
}

/** Runs immediately, then at most once per `ms`, always delivering a trailing call. */
export function throttle(fn: () => void, ms: number): Throttled {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = false;
  const run = () => {
    pending = false;
    timer = setTimeout(() => {
      timer = null;
      if (pending) run();
    }, ms);
    fn();
  };
  const call = () => {
    if (timer === null) run();
    else pending = true;
  };
  return Object.assign(call, {
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = false;
    },
  });
}
