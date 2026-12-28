import "../core/plugin-host.ts";
import { installAppearance } from "./App.tsx";

const host = globalThis.T3HUD ?? globalThis.T3CodePlugin;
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
