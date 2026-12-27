import { h, type ComponentChildren, type ComponentProps } from "preact";
import { useState } from "preact/hooks";
import type { Hud } from "./App.tsx";
import { Icon } from "./EcgIcon.tsx";
import { LOCALE_OPTIONS } from "./i18n.ts";

export const surface =
  "rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-border outline-none";
export const buttonStyle = "t3p-btn text-muted-foreground cursor-pointer rounded-md";
export const tagStyle = "t3p-tag rounded-full px-1.5 py-0.5 bg-foreground/10";
const row = "flex items-center justify-between gap-2";
export const box = (cls: string, ...c: ComponentChildren[]) => h("div", { class: cls }, ...c);
const between = (...c: ComponentChildren[]) => box(row, ...c);
const sec = "px-3 py-2 border-b border-border";
const field = "bg-muted ring-1 ring-border rounded-md px-2 h-7 cursor-pointer";
const primary =
  "bg-foreground text-background rounded-md h-6 px-2.5 cursor-pointer disabled:cursor-default disabled:opacity-60";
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

function SettingsForm({ host, t, store, engine }: Hud) {
  const [mode, setMode] = useState<string>(host.getHudMode);
  const [locale, setLocale] = useState(host.getLocalePreference);
  const [stats, setStats] = useState(host.getShowTurnStats);
  const [, bump] = useState(0);
  const dirty =
    mode !== host.getHudMode() ||
    locale !== host.getLocalePreference() ||
    stats !== host.getShowTurnStats();
  const save = (e: Event) => {
    if (e.currentTarget instanceof Element)
      e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
    host.setLocalePreference(locale);
    host.setShowTurnStats(stats);
    host.setHudMode(mode);
  };
  const label = (name: string, ctrl: ComponentChildren) =>
    h("label", { class: `${row} ${sec}` }, name, ctrl);
  const sel = (value: string, set: (s: string) => void, opts: Record<string, string>) => {
    const onChange = (e: Event) => set((e.currentTarget as HTMLSelectElement).value);
    const options = Object.entries(opts).map(([v, c]) => h("option", { value: v }, c));
    return h("select", { class: field, style: { minWidth: "120px" }, value, onChange }, options);
  };
  const modes = { "thread-details": t("modeThreadDetails"), "model-inline": t("modeModelInline") };
  const locales = { auto: t("followT3", { locale: host.getDetectedLocale() }), ...LOCALE_OPTIONS };
  const sw = { role: "switch", type: "checkbox", checked: stats } as const;
  const track = "t3p-switch appearance-none w-8 rounded-full cursor-pointer";
  const toggle = h("input", { ...sw, class: track, onChange: () => setStats(!stats) });
  const models = store.getModelLeaderboard().slice(0, 4);
  const entries = models.map(({ avgTtftMs, avgTps, model, turns }) => {
    const k = avgTtftMs === null ? "sessionTurns" : "turnsMeta";
    const meta = t(k, { turns, ttft: engine.formatTtft(avgTtftMs) });
    const name = h("span", { class: "truncate", title: model }, model);
    const info = box("flex flex-col min-w-0", name, h("small", null, meta));
    const rate = h("strong", { class: "font-mono shrink-0" }, `${engine.formatTps(avgTps)} tok/s`);
    return box(`${row} bg-muted rounded-md px-2 py-1.5`, info, rate);
  });
  const onClear = () => {
    store.clearHistory();
    bump(store.getHistoryVersion());
  };
  const clearStyle = `${buttonStyle} inline-flex items-center gap-1 px-1`;
  const clearProps = { type: "button", class: clearStyle, onClick: onClear } as const;
  const clearBtn = h("button", clearProps, h(Icon, { name: "trash", size: 12 }), t("clear"));
  const saveProps = { type: "button", class: primary, disabled: !dirty, onClick: save } as const;
  const saveBtn = h("button", saveProps, t("save"));
  const desc = h("span", { class: "text-muted-foreground" }, t("settingsDesc"));
  const hist =
    !!models.length &&
    box(`${sec} flex flex-col gap-1`, between(t("modelHistory"), clearBtn), entries);
  return [
    box(sec, between(h("strong", null, t("settings")), saveBtn), desc),
    label(t("displayMode"), sel(mode, setMode, modes)),
    label(t("turnStatsToggle"), toggle),
    label(t("language"), sel(locale, setLocale, locales)),
    hist,
    h("footer", { class: "px-3 py-2 text-muted-foreground" }, t("shortcutHint")),
  ];
}

export function Settings({ children, ...hud }: Hud & { children?: ComponentChildren }) {
  const inline = hud.host.getHudMode() === "model-inline";
  const title = hud.t(inline ? "inlineTooltip" : "settings");
  const badge = "t3p-inline-badge gap-1 font-mono px-1.5 h-6 whitespace-nowrap justify-end";
  const cls = `${buttonStyle} t3p-settings inline-flex items-center ${children ? (inline ? badge : "size-6 justify-center shrink-0") : "fixed right-4 bottom-4"}`;
  const style = inline && children ? { width: "calc(12ch + 26px)" } : undefined;
  const btn = { title, "aria-label": title, class: cls, style, tabIndex: children ? 0 : -1 };
  return h(Panel, { ...btn, content: () => h(SettingsForm, hud) }, children);
}
