import { installHud } from "./App.tsx";
import type { PluginHost, TpsStoreLike, TpsEngineApi } from "../core/types.ts";
import "./styles.css";
import { installAppearance } from "./Appearance.tsx";

export function debugApi(host: PluginHost, store: TpsStoreLike, engine: TpsEngineApi) {
  return {
    store,
    engine,
    host,
    getSummary: store.getThreadSummary.bind(store),
    getSessionIdentity: store.getSessionIdentity,
    getLeaderboard: store.getModelLeaderboard,
    getMode: host.getHudMode,
    setMode: host.setHudMode,
  };
}

const host = globalThis.T3HUD ?? globalThis.T3CodePlugin;
const engine = globalThis.T3TpsEngine;
if (host && engine)
  host.registerPlugin({
    id: "tps-monitor",
    name: "TPS Monitor",
    description: "Live decode speed and session usage in Thread Details and the composer.",
    setup(ctx) {
      const store = new engine.TpsStore({ storage: ctx.storage, autoSwitchOnSubscribe: false });
      store.setActiveThreadId(ctx.getActiveThreadId());
      ctx.onRpcOutbound(store.handleOutboundMessage.bind(store));
      ctx.onRpcInbound(store.handleInboundMessage.bind(store));
      ctx.onThreadChange((id) => store.setActiveThreadId(id));
      globalThis.__T3_TPS__ = debugApi(host, store, engine);
      let dispose: (() => void) | undefined;
      ctx.onDomReady(() => {
        dispose = installHud(ctx, store, engine);
      });
      return () => {
        dispose?.();
        if (globalThis.__T3_TPS__?.store === store) delete globalThis.__T3_TPS__;
      };
    },
  });

host?.registerPlugin({
  id: "appearance",
  name: "T3HUD",
  setup(ctx) {
    let cleanup: (() => void) | undefined;
    ctx.onDomReady(() => {
      cleanup = installAppearance(ctx);
    });
    return () => cleanup?.();
  },
});
