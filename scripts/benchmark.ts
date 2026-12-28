import { performance } from "node:perf_hooks";
import { appearanceStyles } from "../src/core/appearance.ts";
import { presets } from "../src/core/preferences.ts";
import { hasRunningAction } from "../src/ui/composer-glow.ts";

const values = Object.values(presets);
const actions = ["Idle", "Stop generation", "Queue message", "Submit message"].map((ariaLabel) => ({
  ariaLabel,
}));
function measure(count: number, run: (index: number) => void) {
  const start = performance.now();
  for (let i = 0; i < count; i++) run(i);
  return Number((performance.now() - start).toFixed(2));
}
const styles = measure(10000, (i) => {
  appearanceStyles(values[i % values.length]);
});
const labels = measure(10000, () => {
  hasRunningAction(actions);
});
console.log({ styles10000Ms: styles, buttonChecks10000Ms: labels });
