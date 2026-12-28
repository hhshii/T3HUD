import { h, type ComponentChildren, type ComponentProps } from "preact";
import { useState } from "preact/hooks";
import type { Hud } from "./App.tsx";
import { openSettings } from "./settings-navigation.ts";

export const surface =
  "rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-border outline-none";
export const buttonStyle = "t3p-btn text-muted-foreground cursor-pointer rounded-md";
export const tagStyle = "t3p-tag rounded-full px-1.5 py-0.5 bg-foreground/10";
export const box = (cls: string, ...c: ComponentChildren[]) => h("div", { class: cls }, ...c);
const panelCls = `${surface} t3p-popover w-72 overflow-auto text-left font-sans`;
const stop = (e: Event) => e.stopPropagation();
let seq = 0;
export const useDomId = () => useState(() => `t3p-${++seq}`)[0];

type PanelProps = ComponentProps<"button"> & { content: () => ComponentChildren };
export function Panel({ content, children, ...btn }: PanelProps) {
  const id = useDomId();
  const [open, setOpen] = useState(false);
  const onToggle = (e: ToggleEvent) => setOpen(e.newState === "open");
  const dlg = { id, class: panelCls, role: "dialog" as const, "aria-label": btn.title };
  const trig = { type: "button", onClick: stop, "aria-haspopup": "dialog" } as const;
  return [
    h("button", { ...btn, ...trig, popovertarget: id }, children),
    h("div", { ...dlg, popover: "auto", onToggle, onClick: stop }, open && content()),
  ];
}

export function Settings({ children, ...hud }: Hud & { children?: ComponentChildren }) {
  const inline = hud.host.getHudMode() === "model-inline";
  const title = hud.t(inline ? "inlineTooltip" : "settings");
  const badge = "t3p-inline-badge gap-1 font-mono px-1.5 h-6 whitespace-nowrap justify-end";
  const classes = inline ? badge : "size-6 justify-center shrink-0";
  const cls = `${buttonStyle} t3p-settings inline-flex items-center ${classes}`;
  const style = inline ? { width: "calc(12ch + 26px)" } : undefined;
  const onClick = (event: MouseEvent) => {
    event.stopPropagation();
    openSettings();
  };
  return h(
    "button",
    { title, "aria-label": title, class: cls, style, type: "button", onClick },
    children,
  );
}
