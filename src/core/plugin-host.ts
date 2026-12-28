import { channel, isPlainObject, parseJsonMessages, safeCall, threadRequest } from "./rpc.ts";
import type * as T from "./types.ts";
import { createEnhancements, preferenceDefaults } from "./preferences.ts";

const K_EN = "t3code-plugin:enabled:v1",
  K_LOC = "t3code-plugin:locale:v1",
  K_MODE = "t3code-plugin:hud:mode:v1",
  K_STATS = "t3code-plugin:turn-stats:v1",
  K_COMPACT = "t3code-plugin:compact:v1",
  K_GLOW = "t3code-plugin:glow:v1",
  K_CHART = "t3code-plugin:chart:v1",
  K_LIMITS = "t3code-plugin:limits:v1",
  K_ACCENT = "t3code-plugin:accent:v1",
  UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
  outbound = /subscribeThread|getThreadProjection|"Interrupt"/,
  inbound =
    /"(?:Exit|text-delta|snapshot|compactSnapshot|providerStatuses|providerStatusDeltas|usageLimitSourcesUpdated|run\.created|(?:provider-turn|provider-thread|turn-item|project|subagent|message|run)\.updated|thread\.(?:updated|created|patched|deleted|metadata-updated|model-selection-updated|provider-switched)|providerThreads|providerTurns|turnItems|visibleTurnItems)"/;
type Ev = Partial<Pick<EventTarget, "addEventListener" | "removeEventListener">>;
type HudEntry = T.HudRegistrationDef;
type Rec = T.PluginRecord;
type Win = Ev & {
  location?: Partial<Location>;
  history?: Partial<History>;
  navigator?: Partial<Navigator>;
  MutationObserver?: typeof MutationObserver;
  __t3CodePluginNavTapped?: boolean;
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
  const incoming = channel<Parameters<T.RpcListener>>(),
    outgoing = channel<Parameters<T.RpcListener>>(),
    disconnected = channel<[object]>(),
    thread = channel<[string]>(),
    locale = channel<Parameters<T.LocaleChangeListener>>(),
    registry = channel<[]>(),
    hud = channel<[string]>(),
    plugins = new Map<string, Rec>(),
    known = new Set<string>();
  let activeThreadId: string | null = null;
  let draft = false;
  const read = (k: string) => safeCall(() => storage?.getItem(k)?.trim()),
    save = (k: string, v: string) => safeCall(() => storage?.setItem(k, v)),
    rawEn: unknown = safeCall(() => JSON.parse(read(K_EN) || "{}")),
    enabled = new Map(Object.entries(isPlainObject(rawEn) ? rawEn : {}));
  let pref = read(K_LOC) || "auto";
  const setting = <V extends string | boolean>(key: string, why: string, val: V) => {
    const ch = channel<[V]>();
    return {
      get: () => val,
      on: ch.on,
      set(next: V) {
        if (next === val) return val;
        save(key, String((val = next)));
        ch.emit(next);
        hud.emit(why);
        return val;
      },
    };
  };
  const storedMode = read(K_MODE);
  const initialMode =
    storedMode === "model-inline" || storedMode === "both" ? storedMode : "thread-details";
  const accentColor = (value?: string) =>
    value && /^#[0-9a-f]{6}$/i.test(value) ? value : preferenceDefaults.accent;
  const mode = setting<T.HudMode>(K_MODE, "mode", initialMode),
    stats = setting<boolean>(K_STATS, "turn-stats", !/^(false|0)$/i.test(read(K_STATS) ?? "")),
    compact = setting<boolean>(K_COMPACT, "appearance", read(K_COMPACT) === "true"),
    glow = setting<boolean>(K_GLOW, "appearance", !/^(false|0)$/i.test(read(K_GLOW) ?? "")),
    chart = setting<boolean>(K_CHART, "content", read(K_CHART) !== "false"),
    limits = setting<boolean>(K_LIMITS, "content", read(K_LIMITS) !== "false"),
    accent = setting<string>(K_ACCENT, "appearance", accentColor(read(K_ACCENT))),
    detect = () =>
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
  const locId = () => {
    if (!win?.location) return;
    const { hash, pathname, protocol } = win.location;
    const path = hash?.startsWith("#/") ? hash.slice(1) : protocol === "file:" ? "" : pathname;
    const parts = path?.split(/[?#]/, 1)[0].split("/").filter(Boolean).reverse() ?? [];
    const decoded = safeCall(() => parts.map(decodeURIComponent));
    const id = decoded?.[0];
    if (!id || !decoded) return;
    if (decoded[1] === "draft") return null;
    if (
      decoded[1] === "threads" ||
      UUID.test(decoded[1]) ||
      decoded[2] === "threads" ||
      (decoded.length === 2 && id.startsWith("thread:"))
    )
      return id;
    if (decoded[1] === "settings") return;
    return decoded.find((part) => known.has(part) || UUID.test(part));
  };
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
    onRpcClose: b(disconnected.on),
    onThreadChange: b(thread.on),
    onLocaleChange: b(locale.on),
    onHudModeChange: b(mode.on),
    onShowTurnStatsChange: b(stats.on),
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
      const rpc = { onRpcInbound: b(incoming.on), onRpcOutbound: b(outgoing.on) };
      const h = rec.def.setup({ ...host, host, ...binds(b, rec.def.id), ...rpc });
      if (h) track(typeof h === "function" ? h : () => h.dispose?.());
    } catch (e) {
      unmount();
      console.error(`[T3HUD] Failed to mount plugin "${rec.def.id}"`, e);
    }
  }
  const host = {
    version: "0.0.1",
    storage,
    getLocale,
    getActiveThreadId: () => activeThreadId,
    isDraft: () => draft,
    getHudMode: mode.get,
    getShowTurnStats: stats.get,
    getCompact: compact.get,
    setCompact: compact.set,
    getGlow: glow.get,
    setGlow: glow.set,
    ...createEnhancements(storage, () => hud.emit("options")),
    getShowChart: chart.get,
    setShowChart: chart.set,
    getShowLimits: limits.get,
    setShowLimits: limits.set,
    getAccent: accent.get,
    setAccent: (value: string) => accent.set(accentColor(value)),
    getDetectedLocale: () => detected,
    getLocalePreference: () => pref,
    requestHudRender: () => hud.emit("render"),
    ...binds(),
    listHudTabs: tabs.list,
    listPillSegments: segments.list,
    listDockedWidgets: widgets.list,
    setActiveThreadId(id: string) {
      if (!id || typeof id !== "string") return;
      known.add(id);
      if (id !== activeThreadId) thread.emit((activeThreadId = id));
    },
    syncActiveThreadFromLocation() {
      const id = locId();
      const wasDraft = draft;
      draft = id === null;
      if (id) host.setActiveThreadId(id);
      // Returning from a draft can reuse both the composer and the previous thread ID.
      if (draft !== wasDraft) host.requestHudRender();
    },
    setHudMode(v: string) {
      const next = typeof v === "string" && v.trim();
      return next === "thread-details" || next === "model-inline" || next === "both"
        ? mode.set(next)
        : mode.get();
    },
    setShowTurnStats: (v: boolean) => stats.set(!!v),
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
    emitOutbound(raw: string, conn?: unknown) {
      const msgs = outbound.test(raw) ? parseJsonMessages(raw) : null;
      for (const m of msgs ?? []) {
        const id = threadRequest(m);
        if (!id || m.tag === "orchestration.getThreadProjection") continue;
        known.add(id);
        const route = win?.location?.hash?.startsWith("#/")
          ? win.location.hash.slice(1)
          : win?.location?.pathname;
        if (!route?.startsWith("/settings/") && !route?.startsWith("/draft/"))
          host.setActiveThreadId(locId() || id);
      }
      outgoing.emit(raw, msgs, isPlainObject(conn) ? conn : undefined);
    },
    emitInbound(raw: string, conn?: unknown) {
      if (!incoming.active || typeof raw !== "string") return;
      // Mixed terminal chunks still need to reach the thread parser.
      const start = raw.indexOf('"values":[{"kind":"');
      const terminal = start >= 0 && raw.startsWith("terminal-output", start + 19);
      const single = terminal && raw.indexOf("}", start) === raw.length - 3;
      const relevant = !single && (raw.startsWith("text-delta", start + 19) || inbound.test(raw));
      const messages = relevant ? parseJsonMessages(raw) : null;
      incoming.emit(raw, messages, isPlainObject(conn) ? conn : undefined);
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
    installWebSocketTap(g = globalThis) {
      const WS = g.WebSocket;
      if (typeof WS !== "function" || "__t3CodePluginTapped" in WS) return false;
      g.WebSocket = class extends WS {
        static __t3CodePluginTapped = true;
        readonly #c = {};
        constructor(...a: ConstructorParameters<typeof WebSocket>) {
          super(...a);
          this.addEventListener("message", ({ data }) => {
            if (typeof data === "string") safeCall(() => host.emitInbound(data, this.#c));
          });
          this.addEventListener("close", () => disconnected.emit(this.#c), { once: true });
        }
        override send(data: Parameters<WebSocket["send"]>[0]) {
          super.send(data);
          if (typeof data === "string") safeCall(() => host.emitOutbound(data, this.#c));
        }
      };
      return true;
    },
    installNavigationTap() {
      if (!win?.history || win.__t3CodePluginNavTapped) return;
      win.__t3CodePluginNavTapped = true;
      for (const m of ["pushState", "replaceState"] as const) {
        const orig = win.history[m];
        if (typeof orig !== "function") continue;
        win.history[m] = function (this: History, ...a: Parameters<History["pushState"]>) {
          const res = orig.apply(this, a);
          queueMicrotask(host.syncActiveThreadFromLocation);
          return res;
        };
      }
      win.addEventListener?.("popstate", host.syncActiveThreadFromLocation);
      win.addEventListener?.("hashchange", host.syncActiveThreadFromLocation);
    },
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
  h.installWebSocketTap(globalThis);
  h.installNavigationTap();
  h.installLocaleObserver();
  h.syncActiveThreadFromLocation();
  globalThis.T3HUD = globalThis.T3CodePlugin = h;
}
