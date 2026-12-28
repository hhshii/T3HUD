import type * as Host from "./plugin-host.ts";

export type TranslatorFn<K extends string = string> = (
  key: K,
  params?: Record<string, string | number | undefined>,
) => string;
export type StorageLike = Pick<Storage, "getItem" | "setItem"> &
  Partial<Pick<Storage, "removeItem">>;
export type LocalePreference = string;
export type LocaleMeta = { preference: string; detected: string };
export type LocaleChangeListener = (locale: string, meta: LocaleMeta) => void;
export type MessageDictionary<K extends string = string> = Record<
  string,
  Partial<Record<K, string>>
>;
export type PluginDisposeResult = void | (() => void) | { dispose?: () => void };
export type HudRegistrationDef = {
  id: string;
  pluginId?: string;
  order?: number;
  label?: string;
  render?: () => unknown;
  [key: string]: unknown;
};
export type PluginRecord = { def: PluginDefinition; active: boolean; dispose: (() => void) | null };
export type PluginInfo = ReturnType<PluginHost["listPlugins"]>[number];
export type PluginDefinition = {
  id: string;
  name?: string;
  description?: string;
  version?: string;
  defaultEnabled?: boolean;
  setup?: (ctx: PluginContext) => PluginDisposeResult;
};
export type PluginHost = ReturnType<typeof Host.createPluginHost>;
export type PluginContext = PluginHost & {
  host: PluginHost;
};
declare global {
  var T3HUD: PluginHost | undefined;
  var T3CodePlugin: PluginHost | undefined;
  var T3CodePluginHostFactory: typeof Host.factory | undefined;
}
