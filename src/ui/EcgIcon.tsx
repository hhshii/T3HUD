import { h } from "preact";

const BASE = { viewBox: "0 0 24 24", stroke: "currentColor", "aria-hidden": true };
const round = { "stroke-linecap": "round", "stroke-linejoin": "round" } as const;
export const stroke = (width: number) => ({ ...round, "stroke-width": width, fill: "none" });
const ECG = "M2 12h4l3-9 6 18 3-9h4";
const settings =
  "M14 17H5M19 7h-9M17 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM7 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z";
const svg = (size: number) => ({ ...BASE, ...stroke(2), width: size, height: size });
export const SettingsIcon = () => h("svg", svg(14), h("path", { d: settings }));
export const ChartIcon = () => h("svg", svg(14), h("path", { d: "M3 3v18h18M6 15l5-6 4 4 6-8" }));

export const EcgIcon = ({ state, size }: { state: "idle" | "live" | "tool"; size: number }) => {
  return h(
    "svg",
    { ...svg(size), class: `t3p-ecg is-${state}` },
    h("path", { d: ECG, pathLength: 100, opacity: state === "live" ? 0.34 : 1 }),
    state === "live" && h("path", { d: ECG, pathLength: 100, class: "t3p-ecg-pulse" }),
  );
};
