import { createRoot, type Root } from "react-dom/client";
import "../core/types.ts";
import { App } from "./App.tsx";
import "./styles.css";

(function bootstrapT3PluginUi() {
  const Host = globalThis.T3HUD ?? globalThis.T3CodePlugin;
  const Engine = globalThis.T3TpsEngine;
  if (!Host || !Engine) return console.warn("[T3HUD] Host or T3TpsEngine unavailable; UI skipped.");
  Host.registerPlugin({
    id: "tps-monitor",
    name: "TPS Monitor",
    version: "0.0.1",
    description:
      "Minimalist TPS curve in Thread Details and live tok/s in the Composer powered by Vite+ & TypeScript.",
    defaultEnabled: true,
    setup(ctx) {
      const store = new Engine.TpsStore({ storage: ctx.storage, autoSwitchOnSubscribe: false });
      const tid = ctx.getActiveThreadId();
      if (tid) store.setActiveThreadId(tid);
      ctx.onRpcOutbound((r, p) =>
        p ? p.length && store.handleOutboundMessage(r, p) : store.handleOutboundMessage(r),
      );
      ctx.onRpcInbound((r, p) =>
        p ? p.length && store.handleInboundMessage(r, p) : store.handleInboundMessage(r),
      );
      ctx.onThreadChange((id) => store.setActiveThreadId(id));
      globalThis.__T3_TPS__ = {
        store,
        engine: Engine,
        host: ctx.host,
        getSummary: (id) => store.getThreadSummary(id),
        getSessionIdentity: (id) => store.getSessionIdentity(id),
        getLeaderboard: () => store.getModelLeaderboard(),
        getMode: () => ctx.host.getHudMode(),
        setMode: (mode) => ctx.host.setHudMode(mode),
      };
      let root: Root | null = null;
      let el: HTMLDivElement | null = null;
      ctx.onDomReady(() => {
        if (document.getElementById("t3-plugin-react-root")) return;
        el = Object.assign(document.createElement("div"), { id: "t3-plugin-react-root" });
        el.style.display = "contents";
        document.body.appendChild(el);
        root = createRoot(el);
        root.render(<App host={ctx.host} engine={Engine} store={store} />);
      });
      return {
        dispose() {
          root?.unmount();
          el?.remove();
          root = el = null;
        },
      };
    },
  });
})();
