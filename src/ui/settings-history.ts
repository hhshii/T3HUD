import { optionKeys } from "../core/preferences.ts";
import type { PluginHost } from "../core/types.ts";
import type { MessageKey } from "./i18n.ts";

function snapshot(host: PluginHost) {
  return {
    options: host.getOptions(),
    mode: host.getHudMode(),
    stats: host.getShowTurnStats(),
    locale: host.getLocalePreference(),
  };
}
type Snapshot = ReturnType<typeof snapshot>;
type Entry = { label: MessageKey; values: Snapshot };

function equal(a: Snapshot, b: Snapshot) {
  return (
    a.mode === b.mode &&
    a.stats === b.stats &&
    a.locale === b.locale &&
    (a.options === b.options || optionKeys.every((key) => a.options[key] === b.options[key]))
  );
}

// Each open settings page owns its history. A single drag, preset or import
// restores all affected values in one step.
export function settingsHistory(host: PluginHost) {
  const past: Entry[] = [];
  const future: Entry[] = [];
  let drag: Entry | undefined;
  function restore(from: Entry[], to: Entry[]) {
    const entry = from.pop();
    if (!entry) return;
    drag = undefined;
    to.push({ label: entry.label, values: snapshot(host) });
    const { options, mode, stats, locale } = entry.values;
    host.setOptions(options);
    host.setHudMode(mode);
    host.setShowTurnStats(stats);
    host.setLocalePreference(locale);
    return entry.label;
  }
  return {
    get undoLabel() {
      return past.at(-1)?.label;
    },
    get redoLabel() {
      return future.at(-1)?.label;
    },
    end() {
      drag = undefined;
    },
    record(label: MessageKey, action: () => void, continuous = false) {
      const before = snapshot(host);
      action();
      const next = snapshot(host);
      if (equal(before, next)) return;
      if (continuous && drag?.label === label) {
        if (equal(drag.values, next)) {
          past.pop();
          drag = undefined;
        }
      } else {
        const entry = { label, values: before };
        past.push(entry);
        if (past.length > 50) past.shift();
        drag = continuous ? entry : undefined;
      }
      future.length = 0;
    },
    undo: () => restore(past, future),
    redo: () => restore(future, past),
  };
}
