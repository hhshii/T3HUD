import type * as Host from "./plugin-host.ts";
import type * as Engine from "./tps-engine.ts";
import type { debugApi } from "../ui/index.tsx";

export type HudMode = "thread-details" | "model-inline" | "both";
export type RpcMessage = Record<string, unknown>;
export type RpcListener = (raw: string, parsed: RpcMessage[] | null, connection?: object) => void;
export type TranslatorFn<K extends string = string> = (
  key: K,
  params?: Record<string, string | number | undefined>,
) => string;
export type TimeInterval = { startMs: number; endMs: number };
export type ToolSpan = { startSec: number; endSec: number };
export type TpsSeriesPoint = {
  elapsedSec: number;
  tps: number;
  cumulativeTokens: number;
  phase: "gen" | "tool";
};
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
  onRpcOutbound(fn: RpcListener): () => void;
  onRpcInbound(fn: RpcListener): () => void;
};
export type TurnMetrics = ReturnType<typeof Engine.getMetrics>;
export type HistoryTurnEntry = NonNullable<ReturnType<typeof Engine.historyEntry>>;
export type SessionMetrics = ReturnType<typeof Engine.sessionMetrics>;
export type ThreadSessionIdentity = {
  threadId: string;
  sessionId: string | null;
  driver: string | null;
  providerThreadId: string | null;
  updatedAtMs: number;
};
export type ThreadSummary = {
  threadId: string | null;
  title: string;
  model: string | null;
  sessionId: string | null;
  driver: string | null;
  currentTurn: TurnMetrics | null;
  recentCompletedTurns: readonly TurnMetrics[];
  turns: TurnMetrics[];
  session: SessionMetrics;
};
export type TpsStoreOptions = {
  now?: () => number;
  storage?: StorageLike | null;
  autoSwitchOnSubscribe?: boolean;
};
export type TpsStoreLike = Engine.TpsStore;
export type TpsEngineApi = typeof Engine.tpsEngineApi;
export type SessionCost = NonNullable<SessionMetrics["cost"]>;
export type SessionUsageSource = SessionMetrics["usageSource"];
export type TokenSource = TurnMetrics["tokenSource"];
export type ModelLeaderboardEntry = ReturnType<TpsStoreLike["getModelLeaderboard"]>[number];
export type GlobalT3TpsDebug = ReturnType<typeof debugApi>;
declare global {
  var T3HUD: PluginHost | undefined;
  var T3CodePlugin: PluginHost | undefined;
  var T3CodePluginHostFactory: typeof Host.factory | undefined;
  var T3TpsEngine: TpsEngineApi | undefined;
  var __T3_TPS__: GlobalT3TpsDebug | undefined;
}
