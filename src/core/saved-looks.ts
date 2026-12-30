import {
  defaults,
  moduleKeys,
  optionKeys,
  parseAppearance,
  type Appearance,
} from "./preferences.ts";
import { isPlainObject, safeCall } from "./rpc.ts";
import type { StorageLike } from "./types.ts";

export const looksStorage = "t3hud:looks:v1";

// A look can change how a chat is drawn, but switching it should never hide
// threads, change automatic actions or switch the whole extension on or off.
const independent = new Set<keyof Appearance>([
  "enabled",
  ...moduleKeys,
  "sidebarFilter",
  "projectThreadLimit",
  "titleUnreadBadge",
  "hideVoiceButton",
  "expandThinking",
]);
const visualKeys = optionKeys.filter((key) => !independent.has(key));

export type SavedLook = Readonly<{ name: string; values: Partial<Appearance> }>;
export type LookList = readonly SavedLook[];

export function captureLook(name: string, options: Appearance): SavedLook {
  const values = Object.fromEntries(visualKeys.map((key) => [key, options[key]]));
  return { name: name.trim(), values };
}

export function matchesLook(look: SavedLook, options: Appearance) {
  return visualKeys.every((key) => options[key] === look.values[key]);
}

function nameKey(name: string) {
  return name.trim().normalize("NFKC").toLowerCase();
}

export function lookNameTaken(looks: LookList, name: string, except?: SavedLook) {
  const candidate = nameKey(name);
  return looks.some((look) => look !== except && nameKey(look.name) === candidate);
}

function parseLooks(raw: string | null) {
  const saved: unknown = raw && safeCall(() => JSON.parse(raw));
  const looks: SavedLook[] = [];
  if (!Array.isArray(saved)) return looks;
  const names = new Set<string>();
  for (const entry of saved) {
    if (!isPlainObject(entry) || typeof entry.name !== "string" || !entry.name.trim()) continue;
    const values = safeCall(() => parseAppearance(entry.values, true));
    const name = nameKey(entry.name);
    if (!values || !Object.keys(values).length || names.has(name)) continue;
    names.add(name);
    looks.push(captureLook(entry.name, { ...defaults, ...values }));
  }
  return looks;
}

export function createLookLibrary(storage: StorageLike | null | undefined, notify: () => void) {
  let raw = safeCall(() => storage?.getItem(looksStorage)) ?? null;
  let looks: LookList = parseLooks(raw);

  function refresh() {
    const stored = storage?.getItem(looksStorage) ?? null;
    if (stored === raw) return;
    raw = stored;
    looks = parseLooks(raw);
    notify();
  }
  return {
    get looks() {
      return looks;
    },
    refresh,
    replace(expected: LookList, next: LookList) {
      refresh();
      if (!storage || looks !== expected) throw new Error("Saved looks unavailable or changed");
      const encoded = JSON.stringify(next);
      storage.setItem(looksStorage, encoded);
      raw = encoded;
      looks = next;
      notify();
    },
  };
}
export type LookLibrary = ReturnType<typeof createLookLibrary>;
