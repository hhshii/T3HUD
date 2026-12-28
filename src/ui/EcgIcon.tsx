import { h } from "preact";

const BASE = { viewBox: "0 0 24 24", stroke: "currentColor", "aria-hidden": true };
const round = { "stroke-linecap": "round", "stroke-linejoin": "round" } as const;
export const stroke = (width: number) => ({ ...round, "stroke-width": width, fill: "none" });
const ECG = "M2 12h4l3-9 6 18 3-9h4";
const PATHS = {
  check: "M20 6 9 17l-5-5",
  copy: "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
  hash: "M4 9h16M4 15h16M10 3 8 21M16 3l-2 18",
  settings: "M14 17H5M19 7h-9M17 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM7 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  trash:
    "M10 11v6M14 11v6M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
} as const;

const svg = (size: number) => ({ ...BASE, ...stroke(2), width: size, height: size });
export const Icon = ({ name, size }: { name: keyof typeof PATHS; size: number }) =>
  h("svg", svg(size), h("path", { d: PATHS[name] }));

export const EcgIcon = ({ state, size }: { state: "idle" | "live" | "tool"; size: number }) => {
  const color = state === "tool" ? "#f59e0b" : undefined;
  return h(
    "svg",
    { ...svg(size), color, class: `t3p-ecg is-${state}` },
    h("path", { d: ECG, pathLength: 100, opacity: state === "live" ? 0.34 : 1 }),
    state === "live" && h("path", { d: ECG, pathLength: 100, class: "t3p-ecg-pulse" }),
  );
};
