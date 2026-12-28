import { h } from "preact";
import { useLayoutEffect, useMemo, useReducer } from "preact/hooks";
import { throttle } from "es-toolkit/function/throttle";

type Props = { text: string; value: number; live?: boolean; template?: string };
export function RollingNumber({ text, value, live, template }: Props) {
  const [st, set] = useReducer(
    (old, next: { text: string; value: number }) => {
      if (old.text === next.text) return old;
      return { ...next, prev: old.text, down: old.value > next.value };
    },
    { text, value, prev: "", down: false },
  );
  const update = useMemo(() => throttle(set, 1000), [set]);
  useLayoutEffect(() => update.cancel, [update]);
  useLayoutEffect(() => {
    if (!live || st.text === text) update.cancel();
    if (st.text !== text) (live ? update : set)({ text, value });
  }, [text, value, live, update]);
  const [prefix, suffix] = template?.split(/\{\w+\}/) ?? [];
  const chars = [...st.text];
  const prev = [...st.prev];
  const body =
    st.prev &&
    chars.map((ch, i) => {
      const old = prev.at(i - chars.length);
      if (ch === old) return ch;
      const style = { animationDelay: Math.min(3, chars.length - i - 1) * 18 + "ms" };
      const slot = { key: i + ch, class: "t3p-digit", style };
      return h("span", slot, h("span", { "data-prev": old }, ch));
    });
  const style = { "--d": st.down ? -1 : 1 };
  const inner = h("span", { "aria-hidden": true }, body || st.text);
  return [prefix, h("span", { class: "t3p-roll", style, "aria-label": st.text }, inner), suffix];
}
