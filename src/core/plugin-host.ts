import { channel, isPlainObject, safeCall } from "./common.ts";
import type * as T from "./types.ts";
import { createEnhancements, createTokenOptions } from "./preferences.ts";
import { SpeedHistory } from "./tps-history.ts";

const K_EN = "t3code-plugin:enabled:v1",
  K_LOC = "t3code-plugin:locale:v1";
type Ev = Partial<Pick<EventTarget, "addEventListener" | "removeEventListener">>;
type HudEntry = T.HudRegistrationDef;
type Rec = T.PluginRecord;
type Win = Ev & {
  navigator?: Partial<Navigator>;
  MutationObserver?: typeof MutationObserver;
};
type Doc = Ev & {
  readyState?: string;
  documentElement?: { lang?: string; __t3CodePluginLangObserved?: boolean };
};
export type CreatePluginHostOptions = {
  storage?: T.StorageLike | null;
  windowObj?: Win | null;
  documentObj?: Doc | null;
};

export const normalizeLocaleTag = (raw: unknown) =>
  (typeof raw === "string" ? raw.trim().replaceAll("_", "-") : "") || "en";

export function resolveDictionaryLocale(raw: string, dicts: Record<string, unknown>) {
  const keys = dicts && typeof dicts === "object" ? Object.keys(dicts) : [];
  if (!keys.length) return "en";
  const map = new Map(keys.map((k) => [k.toLowerCase(), k]));
  const p = normalizeLocaleTag(raw).toLowerCase().split("-");
  const list = [p.join("-")];
  if (p[0] === "zh") {
    if (["hant", "tw", "hk", "mo"].some((t) => p.includes(t))) list.push("zh-tw");
    list.push("zh-cn", "zh");
  }
  for (let n = p.length - 1; n >= 1; n--) list.push(p.slice(0, n).join("-"));
  return [...list, "en"].map((c) => map.get(c)).find(Boolean) ?? keys[0];
}

export function createPluginHost({
  storage = safeCall(() => window.localStorage) ?? null,
  windowObj: win = globalThis.window,
  documentObj: doc = globalThis.document,
}: CreatePluginHostOptions = {}) {
  const locale = channel<Parameters<T.LocaleChangeListener>>(),
    registry = channel<[]>(),
    hud = channel<[string]>(),
    plugins = new Map<string, Rec>();
  const read = (k: string) => safeCall(() => storage?.getItem(k)?.trim()),
    save = (k: string, v: string) => safeCall(() => storage?.setItem(k, v)),
    rawEn: unknown = safeCall(() => JSON.parse(read(K_EN) || "{}")),
    enabled = new Map(Object.entries(isPlainObject(rawEn) ? rawEn : {}));
  let pref = read(K_LOC) || "auto";
  const appearance = createEnhancements(storage, () => hud.emit("options"));
  const detect = () =>
    normalizeLocaleTag(doc?.documentElement?.lang?.trim() || win?.navigator?.language);
  let detected = detect();
  const getLocale = () => (pref === "auto" ? detected : normalizeLocaleTag(pref)),
    emitLoc = () => locale.emit(getLocale(), { preference: pref, detected });
  const registryFor = (why: string) => {
    const map = new Map<string, HudEntry>(),
      cmp = (a: HudEntry, b: HudEntry) =>
        (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id);
    return {
      register(def: HudEntry, pluginId?: string) {
        const id = typeof def?.id === "string" && def.id.trim();
        if (!id) throw new Error("HUD entry requires an id");
        const entry = { pluginId, order: 100, ...def, id };
        map.set(id, entry);
        hud.emit(why);
        return () => {
          if (map.get(id) === entry && map.delete(id)) hud.emit(why);
        };
      },
      list: () => [...map.values()].sort(cmp),
    };
  };
  const tabs = registryFor("tabs"),
    segments = registryFor("segments"),
    widgets = registryFor("docked");
  const ready = (cb: () => void) => {
    if (doc?.readyState !== "loading") {
      cb();
      return () => {};
    }
    doc.addEventListener?.("DOMContentLoaded", cb, { once: true });
    return () => doc.removeEventListener?.("DOMContentLoaded", cb);
  };
  type Bind = <A>(fn: (arg: A) => () => void) => (arg: A) => () => void;
  const binds = (b: Bind = (fn) => fn, id?: string) => ({
    onDomReady: b(ready),
    onLocaleChange: b(locale.on),
    subscribeHud: b(hud.on),
    subscribeRegistry: b(registry.on),
    registerHudTab: b((d: HudEntry) => tabs.register(d, id)),
    registerPillSegment: b((d: HudEntry) => segments.register(d, id)),
    registerDockedWidget: b((d: HudEntry) => widgets.register(d, id)),
  });
  function mount(rec: Rec) {
    if (rec.active || !rec.def.setup) return;
    const clean: Array<() => void> = [];
    const unmount = () => {
      if (rec.dispose !== unmount) return;
      rec.active = false;
      rec.dispose = null;
      for (const fn of clean.reverse()) safeCall(fn);
    };
    const track = (fn: () => void) => {
      if (rec.dispose === unmount) clean.push(fn);
      else safeCall(fn);
      return fn;
    };
    const b: Bind = (f) => (a) => (rec.dispose === unmount ? track(f(a)) : () => {});
    rec.active = true;
    rec.dispose = unmount;
    try {
      const h = rec.def.setup({ ...host, host, ...binds(b, rec.def.id) });
      if (h) track(typeof h === "function" ? h : () => h.dispose?.());
    } catch (e) {
      unmount();
      console.error(`[T3HUD] Failed to mount plugin "${rec.def.id}"`, e);
    }
  }
  const host = {
    version: "0.0.1",
    storage,
    speedHistory: new SpeedHistory(storage),
    getLocale,
    ...appearance,
    ...createTokenOptions(storage, () => hud.emit("tokens")),
    getGlow: () => appearance.getOptions().glow,
    setGlow(value: boolean) {
      appearance.setOptions({ glow: value });
      return appearance.getOptions().glow;
    },
    getDetectedLocale: () => detected,
    getLocalePreference: () => pref,
    requestHudRender: () => hud.emit("render"),
    ...binds(),
    listHudTabs: tabs.list,
    listPillSegments: segments.list,
    listDockedWidgets: widgets.list,
    setLocalePreference(v: string) {
      const next = (typeof v === "string" && v.trim()) || "auto";
      if (next === pref) return;
      save(K_LOC, (pref = next));
      emitLoc();
    },
    syncLocaleFromHost() {
      const next = detect();
      if (next === detected) return;
      detected = next;
      if (pref === "auto") emitLoc();
    },
    createTranslator<K extends string>(dicts: T.MessageDictionary<K>): T.TranslatorFn<K> {
      let lang = "";
      let msgs: Partial<Record<K, string>> = {};
      return (key, p) => {
        if (lang !== getLocale()) {
          lang = getLocale();
          const local = dicts[resolveDictionaryLocale(lang, dicts)];
          msgs = Object.assign(Object.create(null), dicts.en, local);
        }
        const s = msgs[key] ?? key;
        return p
          ? s.replace(/\{(\w+)\}/g, (m, n: string) => (p[n] !== undefined ? String(p[n]) : m))
          : s;
      };
    },
    isEnabled(id: string) {
      const rec = plugins.get(id);
      const override = enabled.get(id);
      return !!rec && (typeof override === "boolean" ? override : rec.def.defaultEnabled !== false);
    },
    registerPlugin(def: T.PluginDefinition) {
      if (!def || typeof def.id !== "string" || !def.id.trim())
        throw new Error("Plugin definition must include a non-empty string `id`.");
      plugins.get(def.id)?.dispose?.();
      const rec: Rec = { def: { defaultEnabled: true, ...def }, active: false, dispose: null };
      plugins.set(def.id, rec);
      if (host.isEnabled(def.id)) mount(rec);
      registry.emit();
      return rec;
    },
    setEnabled(id: string, value: boolean) {
      const rec = plugins.get(id);
      if (!rec) return false;
      enabled.set(id, Boolean(value));
      save(K_EN, JSON.stringify(Object.fromEntries(enabled)));
      if (value) mount(rec);
      else rec.dispose?.();
      registry.emit();
      return true;
    },
    listPlugins: () =>
      [...plugins.values()].map(({ def: d, active }) => ({
        id: d.id,
        name: d.name || d.id,
        description: d.description || "",
        version: d.version || "0.0.1",
        enabled: host.isEnabled(d.id),
        active,
      })),
    installLocaleObserver() {
      host.syncLocaleFromHost();
      const root = doc?.documentElement,
        Obs = win?.MutationObserver ?? globalThis.MutationObserver;
      if (!root || typeof Obs !== "function" || root.__t3CodePluginLangObserved) return null;
      root.__t3CodePluginLangObserved = true;
      const obs = new Obs(host.syncLocaleFromHost);
      obs.observe(root as unknown as Node, { attributes: true, attributeFilter: ["lang", "dir"] });
      return obs;
    },
  };
  return host;
}

export const factory = { createPluginHost, resolveDictionaryLocale };
globalThis.T3CodePluginHostFactory = factory;
if (typeof window !== "undefined" && !globalThis.T3HUD && !globalThis.T3CodePlugin) {
  const h = createPluginHost();
  h.installLocaleObserver();
  globalThis.T3HUD = globalThis.T3CodePlugin = h;
}
