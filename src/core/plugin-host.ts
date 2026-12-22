import type * as T from "./types.ts";

const ENABLED_KEY = "t3code-plugin:enabled:v1";
const LOCALE_KEY = "t3code-plugin:locale:v1";
const HUD_MODE_KEY = "t3code-plugin:hud:mode:v1";
const TURN_STATS_KEY = "t3code-plugin:turn-stats:v1";
const VALID_HUD_MODES = new Set<string>(["model-inline", "thread-details"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IN_HINTS_CSV =
  '"text-delta","provider-turn.updated","provider-thread.updated","turn-item.updated","snapshot","providerThreads","providerTurns","turnItems","visibleTurnItems","thread.updated"';
const IN_HINTS = IN_HINTS_CSV.split(",");
const OUT_HINTS = ["subscribeThread", "getThreadProjection", '"Interrupt"'];
type PlainObject = Record<string, unknown>;
type Ev = (t: string, fn: () => void, o?: { once?: boolean }) => void;
type MinimalWindow = {
  location?: { protocol?: string; pathname?: string };
  navigator?: { language?: string };
  history?: Partial<Record<"pushState" | "replaceState", (...a: unknown[]) => unknown>>;
  MutationObserver?: typeof MutationObserver;
  addEventListener?: Ev;
  __t3CodePluginNavTapped?: boolean;
};
type MinimalDocument = {
  readyState?: string;
  documentElement?: { lang?: string; __t3CodePluginLangObserved?: boolean };
  addEventListener?: Ev;
  removeEventListener?: Ev;
};
export type CreatePluginHostOptions = {
  storage?: T.StorageLike | null;
  windowObj?: MinimalWindow | null;
  documentObj?: MinimalDocument | null;
};
const isPlainObject = (v: unknown): v is PlainObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const hasHint = (raw: string, hints: string[]) =>
  typeof raw === "string" && raw.length >= 16 && hints.some((h) => raw.indexOf(h) !== -1);
const isMonitorRelevantInbound = (raw: string) => hasHint(raw, IN_HINTS);
const isMonitorRelevantOutbound = (raw: string) => hasHint(raw, OUT_HINTS);
const safeCall = <R>(fn: () => R): R | undefined => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};
const emitSet = <A extends unknown[]>(set: Set<(...args: A) => void>, ...args: A) => {
  for (const fn of set) safeCall(() => fn(...args));
};
const addListener = <F>(set: Set<F>, fn: F, disposers?: Array<() => void>) => {
  set.add(fn);
  const unsub = () => void set.delete(fn);
  disposers?.push(unsub);
  return unsub;
};
export function decodeCompactIdsOnce<F>(frame: F): F {
  if (!isPlainObject(frame) || frame.__t3IdsDecoded || !Array.isArray(frame.ids)) return frame;
  const tbl = frame.ids;
  const id = (v: unknown) => (typeof v === "number" && v >= 0 && v < tbl.length ? tbl[v] : v);
  const walk = (o: PlainObject) => {
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "number" && (k === "id" || k.endsWith("Id"))) o[k] = id(v);
      else if (Array.isArray(v) && k.endsWith("Ids")) v.forEach((x, i) => void (v[i] = id(x)));
      else if ((k === "item" || k === "payload" || k === "nativeThreadRef") && isPlainObject(v))
        walk(v);
    }
  };
  for (const v of Object.values(isPlainObject(frame.projection) ? frame.projection : frame))
    for (const el of Array.isArray(v) ? v : [v]) if (isPlainObject(el)) walk(el);
  (frame as PlainObject).__t3IdsDecoded = true;
  return frame;
}
export function parseJsonMessages(raw: string): T.RpcMessage[] {
  if (typeof raw !== "string" || raw.length < 2) return [];
  const s = raw.charCodeAt(0) <= 32 ? raw.trim() : raw;
  if (s.charCodeAt(0) !== 123 && s.charCodeAt(0) !== 91) return [];
  const p = safeCall<unknown>(() => JSON.parse(s));
  return p === undefined ? [] : Array.isArray(p) ? (p as T.RpcMessage[]) : [p as T.RpcMessage];
}
function hydrateInboundMessages(messages: T.RpcMessage[]): T.RpcMessage[] {
  for (const m of messages) {
    if (!isPlainObject(m)) continue;
    const list =
      m._tag === "Chunk" && Array.isArray(m.values)
        ? m.values
        : m._tag === "Exit" && isPlainObject(m.exit) && m.exit._tag === "Success"
          ? [m.exit.value]
          : [];
    for (const v of list) decodeCompactIdsOnce(v);
  }
  return messages;
}
export const normalizeLocaleTag = (raw: unknown): string =>
  (typeof raw === "string" ? raw.trim().replaceAll("_", "-") : "") || "en";
export function resolveDictionaryLocale(rawLocale: string, dicts: Record<string, unknown>): string {
  const keys = dicts && typeof dicts === "object" ? Object.keys(dicts) : [];
  if (!keys.length) return "en";
  const map = new Map(keys.map((k) => [k.toLowerCase(), k]));
  const parts = normalizeLocaleTag(rawLocale).toLowerCase().split("-");
  const list = [parts.join("-")];
  if (parts[0] === "zh") {
    const trad = ["hant", "tw", "hk", "mo"].some((t) => parts.includes(t));
    list.push(...(trad ? ["zh-tw"] : []), "zh-cn", "zh");
  }
  for (let n = parts.length - 1; n >= 1; n--) list.push(parts.slice(0, n).join("-"));
  return [...list, "en"].map((c) => map.get(c)).find(Boolean) ?? keys[0];
}
export function createPluginHost({
  storage = typeof localStorage !== "undefined" ? localStorage : null,
  windowObj: win = (typeof window !== "undefined" ? window : null) as MinimalWindow | null,
  documentObj: doc = (typeof document !== "undefined" ? document : null) as MinimalDocument | null,
}: CreatePluginHostOptions = {}): T.PluginHost {
  const outL = new Set<T.RpcListener>();
  const inL = new Set<T.RpcListener>();
  const threadL = new Set<(threadId: string) => void>();
  const localeL = new Set<T.LocaleChangeListener>();
  const modeL = new Set<(mode: T.HudMode) => void>();
  const turnStatsL = new Set<(enabled: boolean) => void>();
  const registryL = new Set<() => void>();
  const hudL = new Set<(reason: string) => void>();
  const plugins = new Map<string, T.PluginRecord>();
  const knownThreads = new Set<string>();
  let activeThreadId: string | null = null;
  const readStore = (k: string) => safeCall(() => storage?.getItem(k)) ?? null;
  const writeStore = (k: string, v: string) => void safeCall(() => storage?.setItem(k, v));
  const rawEn = safeCall<unknown>(() => JSON.parse(readStore(ENABLED_KEY) ?? ""));
  const enabledOverrides: Record<string, boolean> = Object.assign(
    Object.create(null),
    isPlainObject(rawEn) ? rawEn : null,
  );
  let localePreference: T.LocalePreference = readStore(LOCALE_KEY)?.trim() || "auto";
  const savedMode = readStore(HUD_MODE_KEY)?.trim() ?? "";
  let hudMode = (VALID_HUD_MODES.has(savedMode) ? savedMode : "thread-details") as T.HudMode;
  const savedTurnStats = readStore(TURN_STATS_KEY)?.trim().toLowerCase() ?? "";
  let showTurnStats = savedTurnStats !== "false" && savedTurnStats !== "0";
  const notifyHud = (reason = "render") => emitSet(hudL, reason);
  const readHostLocale = () =>
    normalizeLocaleTag(doc?.documentElement?.lang?.trim() || win?.navigator?.language?.trim());
  const effectiveLocale = () =>
    localePreference !== "auto" ? normalizeLocaleTag(localePreference) : detectedLocale;
  let detectedLocale = readHostLocale();
  let currentLocale = effectiveLocale();
  const refreshLocale = (force = false) => {
    const next = effectiveLocale();
    if (next === currentLocale && !force) return;
    currentLocale = next;
    emitSet(localeL, currentLocale, { preference: localePreference, detected: detectedLocale });
  };
  const makeRegistry = (label: string, reason: string) => {
    const map = new Map<string, T.HudRegistrationDef>();
    const byOrder = (a: T.HudRegistrationDef, b: T.HudRegistrationDef) =>
      (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id);
    return {
      register(def: T.HudRegistrationDef): () => void {
        if (!def || typeof def.id !== "string" || !def.id.trim())
          throw new Error(`${label} definition must include a non-empty string \`id\`.`);
        const entry: T.HudRegistrationDef = { order: 100, ...def, id: def.id.trim() };
        map.set(entry.id, entry);
        notifyHud(reason);
        return () =>
          void (map.get(entry.id) === entry && (map.delete(entry.id), notifyHud(reason)));
      },
      list: () => [...map.values()].sort(byOrder),
    };
  };
  const hudTabs = makeRegistry("HUD tab", "tabs");
  const pillSegments = makeRegistry("Pill segment", "segments");
  const dockedWidgets = makeRegistry("Docked widget", "docked");
  const extractThreadId = () =>
    !win?.location || win.location.protocol === "file:"
      ? null
      : (safeCall(() =>
          (win.location?.pathname || "").split("/").map(decodeURIComponent).reverse(),
        )?.find((s) => s && (knownThreads.has(s) || UUID_RE.test(s))) ?? null);
  const unmountPlugin = (rec: T.PluginRecord) => {
    if (!rec.active || !rec.dispose) return;
    try {
      rec.dispose();
    } catch (err) {
      console.error(`[T3HUD] Failed to dispose plugin "${rec.def.id}":`, err);
    }
  };
  const mountPlugin = (rec: T.PluginRecord) => {
    if (rec.active || typeof rec.def.setup !== "function") return;
    const disposers: Array<() => void> = [];
    let disposed = false;
    const track = (u: () => void) => (disposers.push(u), u);
    const drain = () =>
      disposers
        .splice(0)
        .reverse()
        .forEach((fn) => safeCall(fn));
    const reg = (r: typeof hudTabs) => (d: T.HudRegistrationDef) =>
      track(r.register({ pluginId: rec.def.id, ...d }));
    const ctx: T.PluginContext = {
      ...host,
      host,
      onRpcOutbound: (fn) => addListener(outL, fn, disposers),
      onRpcInbound: (fn) => addListener(inL, fn, disposers),
      onThreadChange: (fn) => addListener(threadL, fn, disposers),
      onLocaleChange: (fn) => addListener(localeL, fn, disposers),
      onHudModeChange: (fn) => addListener(modeL, fn, disposers),
      onShowTurnStatsChange: (fn) => addListener(turnStatsL, fn, disposers),
      onDomReady: (fn) => track(host.onDomReady(() => void (!disposed && fn()))),
      registerHudTab: reg(hudTabs),
      registerPillSegment: reg(pillSegments),
      registerDockedWidget: reg(dockedWidgets),
    };
    try {
      const handle = rec.def.setup(ctx);
      rec.active = true;
      rec.dispose = () => {
        if (disposed) return;
        disposed = true;
        try {
          if (typeof handle === "function") handle();
          else if (isPlainObject(handle) && typeof handle.dispose === "function") handle.dispose();
        } finally {
          drain();
          rec.active = false;
          rec.dispose = null;
        }
      };
    } catch (err) {
      console.error(`[T3HUD] Failed to mount plugin "${rec.def.id}":`, err);
      drain();
    }
  };
  const host: T.PluginHost = {
    version: "0.0.1",
    storage,
    getActiveThreadId: () => activeThreadId,
    getHudMode: () => hudMode,
    getShowTurnStats: () => showTurnStats,
    getLocale: () => currentLocale,
    getDetectedLocale: () => detectedLocale,
    getLocalePreference: () => localePreference,
    requestHudRender: () => notifyHud("render"),
    onThreadChange: (fn) => addListener(threadL, fn),
    onHudModeChange: (fn) => addListener(modeL, fn),
    onShowTurnStatsChange: (fn) => addListener(turnStatsL, fn),
    onLocaleChange: (fn) => addListener(localeL, fn),
    subscribeRegistry: (fn) => addListener(registryL, fn),
    subscribeHud: (fn) => addListener(hudL, fn),
    registerHudTab: hudTabs.register,
    listHudTabs: hudTabs.list,
    registerPillSegment: pillSegments.register,
    listPillSegments: pillSegments.list,
    registerDockedWidget: dockedWidgets.register,
    listDockedWidgets: dockedWidgets.list,
    setActiveThreadId(threadId) {
      if (!threadId || typeof threadId !== "string") return;
      knownThreads.add(threadId);
      if (threadId !== activeThreadId) emitSet(threadL, (activeThreadId = threadId));
    },
    syncActiveThreadFromLocation: () => host.setActiveThreadId(extractThreadId() ?? ""),
    setHudMode(nextMode) {
      const norm = typeof nextMode === "string" ? nextMode.trim() : "";
      if (!VALID_HUD_MODES.has(norm) || norm === hudMode) return hudMode;
      writeStore(HUD_MODE_KEY, (hudMode = norm as T.HudMode));
      emitSet(modeL, hudMode);
      notifyHud("mode");
      return hudMode;
    },
    setShowTurnStats(enabled) {
      const next = Boolean(enabled);
      if (next === showTurnStats) return showTurnStats;
      showTurnStats = next;
      writeStore(TURN_STATS_KEY, String(showTurnStats));
      emitSet(turnStatsL, showTurnStats);
      notifyHud("turn-stats");
      return showTurnStats;
    },
    setLocalePreference(pref) {
      const next = typeof pref === "string" && pref.trim() ? pref.trim() : "auto";
      if (next === localePreference) return;
      writeStore(LOCALE_KEY, (localePreference = next));
      refreshLocale(true);
    },
    syncLocaleFromHost() {
      const prev = detectedLocale;
      refreshLocale((detectedLocale = readHostLocale()) !== prev && localePreference === "auto");
    },
    createTranslator: (dicts) => (key, params) => {
      const fb = dicts.en ?? {};
      const d = dicts[resolveDictionaryLocale(currentLocale, dicts)] ?? fb;
      const s = String(
        (Object.hasOwn(d, key) ? d[key] : Object.hasOwn(fb, key) ? fb[key] : key) ?? "",
      );
      if (!params) return s;
      return s.replace(/\{(\w+)\}/g, (m, k: string) =>
        Object.hasOwn(params, k) && params[k] !== undefined ? String(params[k]) : m,
      );
    },
    onDomReady(cb) {
      if (!doc || doc.readyState !== "loading") return (cb(), () => {});
      let live = true;
      const fn = () => void (live && cb());
      doc.addEventListener?.("DOMContentLoaded", fn, { once: true });
      return () => void ((live = false), doc.removeEventListener?.("DOMContentLoaded", fn));
    },
    emitOutbound(raw) {
      const msgs = isMonitorRelevantOutbound(raw) ? parseJsonMessages(raw) : null;
      const urlId = msgs ? extractThreadId() : null;
      for (const m of msgs ?? []) {
        if (!isPlainObject(m) || m._tag !== "Request" || !isPlainObject(m.payload)) continue;
        const tid = m.payload.threadId;
        const isSub =
          m.tag === "orchestration.subscribeThread" || m.tag === "peerLinks.subscribeThread";
        if (typeof tid === "string" && isSub) {
          knownThreads.add(tid);
          host.setActiveThreadId(urlId || tid);
        }
      }
      if (outL.size) emitSet(outL, raw, msgs);
    },
    emitInbound(raw) {
      if (!inL.size) return;
      const msgs = isMonitorRelevantInbound(raw)
        ? hydrateInboundMessages(parseJsonMessages(raw))
        : null;
      emitSet(inL, raw, msgs);
    },
    isEnabled(id) {
      const rec = plugins.get(id);
      return !!rec && Boolean(enabledOverrides[id] ?? rec.def.defaultEnabled !== false);
    },
    registerPlugin(def) {
      if (!def || typeof def.id !== "string" || !def.id.trim())
        throw new Error("Plugin definition must include a non-empty string `id`.");
      const prev = plugins.get(def.id);
      if (prev) unmountPlugin(prev);
      const d = { defaultEnabled: true, ...def };
      const rec: T.PluginRecord = { def: d, active: false, dispose: null };
      plugins.set(def.id, rec);
      if (host.isEnabled(def.id)) mountPlugin(rec);
      emitSet(registryL);
      return rec;
    },
    setEnabled(id, enabled) {
      const rec = plugins.get(id);
      if (!rec) return false;
      const next = (enabledOverrides[id] = Boolean(enabled));
      writeStore(ENABLED_KEY, JSON.stringify(enabledOverrides));
      (next ? mountPlugin : unmountPlugin)(rec);
      emitSet(registryL);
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
      const WS = g.WebSocket as (typeof WebSocket & { __t3CodePluginTapped?: boolean }) | undefined;
      if (typeof WS !== "function" || WS.__t3CodePluginTapped) return false;
      class TappedWS extends WS {
        static __t3CodePluginTapped = true;
        constructor(url: string | URL, protocols?: string | string[]) {
          if (protocols !== undefined) super(url, protocols);
          else super(url);
          const onMsg = (e: MessageEvent) =>
            void (typeof e.data === "string" && host.emitInbound(e.data));
          safeCall(() => super.addEventListener("message", onMsg));
        }
        override send(data: Parameters<WebSocket["send"]>[0]) {
          if (typeof data === "string") host.emitOutbound(data);
          super.send(data);
        }
      }
      g.WebSocket = TappedWS as unknown as typeof WebSocket;
      return true;
    },
    installNavigationTap() {
      if (!win?.history || win.__t3CodePluginNavTapped) return;
      win.__t3CodePluginNavTapped = true;
      for (const m of ["pushState", "replaceState"] as const) {
        const orig = win.history[m];
        if (typeof orig !== "function") continue;
        win.history[m] = function (this: unknown, ...args: unknown[]) {
          const res = orig.apply(this, args);
          queueMicrotask(host.syncActiveThreadFromLocation);
          return res;
        };
      }
      win.addEventListener?.("popstate", host.syncActiveThreadFromLocation);
    },
    installLocaleObserver() {
      host.syncLocaleFromHost();
      const root = doc?.documentElement;
      const Obs = win?.MutationObserver ?? globalThis.MutationObserver;
      if (!root || typeof Obs !== "function" || root.__t3CodePluginLangObserved) return null;
      root.__t3CodePluginLangObserved = true;
      const obs = new Obs(host.syncLocaleFromHost);
      obs.observe(root as unknown as Node, { attributes: true, attributeFilter: ["lang", "dir"] });
      return obs;
    },
  };
  return host;
}
if (typeof globalThis !== "undefined") {
  globalThis.T3CodePluginHostFactory = { createPluginHost, resolveDictionaryLocale };
  if (typeof window !== "undefined" && !globalThis.T3HUD && !globalThis.T3CodePlugin) {
    const h = createPluginHost();
    h.installWebSocketTap(globalThis);
    h.installNavigationTap();
    h.installLocaleObserver();
    h.syncActiveThreadFromLocation();
    globalThis.T3HUD = globalThis.T3CodePlugin = h;
  }
}
