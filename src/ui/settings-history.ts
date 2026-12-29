import { optionKeys } from "../core/preferences.ts";
import type { LookLibrary, LookList } from "../core/saved-looks.ts";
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
type SettingsEntry = { label: MessageKey; values: Snapshot };
type Entry =
  | SettingsEntry
  | { label: MessageKey; library: LookLibrary; before: LookList; after: LookList };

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
  let drag: SettingsEntry | undefined;
  function push(entry: Entry) {
    past.push(entry);
    if (past.length > 50) past.shift();
    future.length = 0;
  }
  // A second window may have replaced the library. Keep unrelated settings
  // edits undoable without replaying stale copies of another window's looks.
  function latest(entries: Entry[]) {
    let entry = entries.at(-1);
    while (entry && "library" in entry && entry.library.looks !== entry.after) {
      entries.pop();
      entry = entries.at(-1);
    }
    return entry;
  }
  function restore(from: Entry[], to: Entry[]) {
    const entry = latest(from);
    if (!entry) return;
    drag = undefined;
    if ("library" in entry) {
      entry.library.replace(entry.after, entry.before);
      to.push({ ...entry, before: entry.after, after: entry.before });
    } else {
      to.push({ label: entry.label, values: snapshot(host) });
      const { options, mode, stats, locale } = entry.values;
      host.setOptions(options);
      host.setHudMode(mode);
      host.setShowTurnStats(stats);
      host.setLocalePreference(locale);
    }
    from.pop();
    return entry.label;
  }
  return {
    get undoLabel() {
      return latest(past)?.label;
    },
    get redoLabel() {
      return latest(future)?.label;
    },
    end() {
      drag = undefined;
    },
    editLooks(label: MessageKey, library: LookLibrary, before: LookList, after: LookList) {
      library.replace(before, after);
      drag = undefined;
      push({ label, library, before, after });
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
        push(entry);
        drag = continuous ? entry : undefined;
      }
    },
    undo: () => restore(past, future),
    redo: () => restore(future, past),
  };
}
