import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const IN_DURATION_MS = 240;
const OUT_DURATION_MS = 210;
const REDUCED_DURATION_MS = 140;
const STAGGER_MS = 18;
const MAX_STAGGER_STEPS = 3;
const COMPACT_NUM_RE = /(-?\d[\d,]*(?:\.\d+)?)\s*([km])?/i;

export function parseCompactNumber(text: string): number | null {
  const m = text.match(COMPACT_NUM_RE);
  if (!m) return null;
  const base = Number(m[1].replaceAll(",", ""));
  if (!Number.isFinite(base)) return null;
  const unit = m[2]?.toLowerCase();
  if (unit === "m") return base * 1_000_000;
  if (unit === "k") return base * 1_000;
  return base;
}

export function renderAnimatedTemplate(
  template: string,
  slots: Record<string, ReactNode>,
): ReactNode {
  const parts = template.split(/(\{\w+\})/g);
  return parts.map((part, idx) => {
    if (part.startsWith("{") && part.endsWith("}")) {
      const key = part.slice(1, -1);
      if (Object.hasOwn(slots, key)) {
        return <Fragment key={`${key}-${idx}`}>{slots[key]}</Fragment>;
      }
    }
    return part ? <Fragment key={idx}>{part}</Fragment> : null;
  });
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface RollingSlotProps {
  char: string;
  prevChar: string | null;
  changed: boolean;
  dir: 1 | -1;
  gen: number;
  delay: number;
}

function RollingSlot({ char, prevChar, changed, dir, gen, delay }: RollingSlotProps) {
  const inRef = useRef<HTMLSpanElement | null>(null);
  const outRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    if (!changed || gen === 0) return;
    const inEl = inRef.current;
    const outEl = outRef.current;
    const anims: Animation[] = [];
    const reduced = prefersReducedMotion();

    if (inEl && typeof inEl.animate === "function") {
      const frames: Keyframe[] = reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { transform: `translate3d(0, ${dir * 105}%, 0)`, opacity: 0 },
            { transform: "translate3d(0, 0, 0)", opacity: 1 },
          ];
      anims.push(
        inEl.animate(frames, {
          duration: reduced ? REDUCED_DURATION_MS : IN_DURATION_MS,
          delay: reduced ? 0 : delay,
          easing: reduced ? "ease-out" : EASE_OUT,
          fill: "backwards",
        }),
      );
    }

    if (outEl && prevChar !== null && typeof outEl.animate === "function") {
      const frames: Keyframe[] = reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { transform: "translate3d(0, 0, 0)", opacity: 1 },
            { transform: `translate3d(0, ${-dir * 105}%, 0)`, opacity: 0 },
          ];
      anims.push(
        outEl.animate(frames, {
          duration: reduced ? REDUCED_DURATION_MS : OUT_DURATION_MS,
          delay: reduced ? 0 : delay,
          easing: reduced ? "ease-out" : EASE_OUT,
          fill: "both",
        }),
      );
    }

    return () => {
      for (const a of anims) a.cancel();
    };
  }, [gen, changed, dir, delay, prevChar]);

  if (!changed) {
    return <span className="t3p-roll-char">{char}</span>;
  }

  return (
    <span className="t3p-roll-slot">
      {prevChar !== null && (
        <span ref={outRef} className="t3p-roll-out">
          {prevChar}
        </span>
      )}
      <span ref={inRef} className="t3p-roll-in">
        {char}
      </span>
    </span>
  );
}

interface RollState {
  curr: string;
  prev: string | null;
  currNum: number | null;
  dir: 1 | -1;
  resetKey: string | number | null | undefined;
  gen: number;
}

export interface RollingNumberProps {
  text: string;
  numericValue?: number | null;
  resetKey?: string | number | null;
  throttleMs?: number;
  className?: string;
}

function useThrottledDisplay(
  text: string,
  numericValue: number | null,
  resetKey: string | number | null | undefined,
  throttleMs: number,
) {
  const [committed, setCommitted] = useState({ text, numericValue, resetKey });
  const lastAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRef = useRef({ text, numericValue, resetKey });

  useLayoutEffect(() => {
    latestRef.current = { text, numericValue, resetKey };
    const clear = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    if (resetKey !== committed.resetKey) {
      clear();
      lastAtRef.current = 0;
      setCommitted({ text, numericValue, resetKey });
      return;
    }

    if (text === committed.text) {
      clear();
      return;
    }

    const now = Date.now();
    const wait =
      throttleMs > 0 && lastAtRef.current > 0 ? throttleMs - (now - lastAtRef.current) : 0;
    if (wait <= 0) {
      clear();
      lastAtRef.current = now;
      setCommitted({ text, numericValue, resetKey });
      return;
    }

    if (timerRef.current === null) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        lastAtRef.current = Date.now();
        setCommitted(latestRef.current);
      }, wait);
    }
  }, [text, numericValue, resetKey, throttleMs, committed.text, committed.resetKey]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return committed;
}

export function RollingNumber({
  text,
  numericValue = null,
  resetKey = null,
  throttleMs = 0,
  className,
}: RollingNumberProps) {
  const display = useThrottledDisplay(text, numericValue, resetKey, throttleMs);
  const [state, setState] = useState<RollState>(() => ({
    curr: display.text,
    prev: null,
    currNum: display.numericValue,
    dir: 1,
    resetKey: display.resetKey,
    gen: 0,
  }));

  if (display.resetKey !== state.resetKey) {
    setState({
      curr: display.text,
      prev: null,
      currNum: display.numericValue,
      dir: 1,
      resetKey: display.resetKey,
      gen: 0,
    });
  } else if (display.text !== state.curr) {
    let dir: 1 | -1 = 1;
    if (
      display.numericValue !== null &&
      state.currNum !== null &&
      display.numericValue !== state.currNum
    ) {
      dir = display.numericValue > state.currNum ? 1 : -1;
    } else {
      const prevParsed = parseCompactNumber(state.curr);
      const nextParsed = parseCompactNumber(display.text);
      if (prevParsed !== null && nextParsed !== null && nextParsed !== prevParsed) {
        dir = nextParsed > prevParsed ? 1 : -1;
      }
    }
    setState({
      curr: display.text,
      prev: state.curr,
      currNum: display.numericValue,
      dir,
      resetKey: display.resetKey,
      gen: state.gen + 1,
    });
  }

  const chars = [...state.curr];
  const prevChars = state.prev !== null ? [...state.prev] : null;
  const changedFlags = chars.map((ch, idx) => {
    if (!prevChars) return false;
    const rightIdx = chars.length - 1 - idx;
    const prevIdx = prevChars.length - 1 - rightIdx;
    const prevCh = prevIdx >= 0 ? prevChars[prevIdx] : null;
    return prevCh !== ch;
  });

  // Stagger changed slots subtly from right to left (ones -> tens -> hundreds)
  const delays = Array.from({ length: chars.length }, () => 0);
  let staggerStep = 0;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (!changedFlags[i]) continue;
    delays[i] = Math.min(staggerStep, MAX_STAGGER_STEPS) * STAGGER_MS;
    staggerStep += 1;
  }

  return (
    <span className={className ? `t3p-roll ${className}` : "t3p-roll"} aria-label={state.curr}>
      <span className="t3p-roll-visual" aria-hidden="true">
        {chars.map((ch, idx) => {
          const rightIdx = chars.length - 1 - idx;
          const prevIdx = prevChars ? prevChars.length - 1 - rightIdx : -1;
          const prevCh = prevChars && prevIdx >= 0 ? prevChars[prevIdx] : null;
          return (
            <RollingSlot
              key={rightIdx}
              char={ch}
              prevChar={prevCh}
              changed={changedFlags[idx]}
              dir={state.dir}
              gen={state.gen}
              delay={delays[idx]}
            />
          );
        })}
      </span>
    </span>
  );
}
