import { h } from "preact";

const BASE = { viewBox: "0 0 24 24", stroke: "currentColor", "aria-hidden": true };
const round = { "stroke-linecap": "round", "stroke-linejoin": "round" } as const;
export const stroke = (width: number) => ({ ...round, "stroke-width": width, fill: "none" });
const ECG = "M2 12h4l3-9 6 18 3-9h4";
const PATHS = {
  list: "M8 5h13M8 12h13M8 19h7M3 5h.1M3 12h.1M3 19h.1",
  bookmark: "M6 3h12v18l-6-4-6 4Z",
  search: "M18 10a8 8 0 1 0-16 0 8 8 0 0 0 16 0ZM16 16l6 6",
  close: "M6 6l12 12M6 18 18 6",
  refresh: "M20 5v5h-5M4 19v-5h5M20 10a8 8 0 0 0-15-2M4 14a8 8 0 0 0 15 2",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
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
