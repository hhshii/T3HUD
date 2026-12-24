export type HudMode = "thread-details" | "model-inline";
export type LocalePreference = "auto" | "zh" | "zh-TW" | "en" | "ja" | "ko" | (string & {});
export type RpcMessage = Record<string, unknown>;
export type RpcListener = (raw: string, parsed: RpcMessage[] | null) => void;
export type LocaleMeta = { preference: LocalePreference; detected: string };
export type LocaleChangeListener = (locale: string, meta: LocaleMeta) => void;
type TemplateParams = Record<string, string | number | undefined>;
type Num = number | null;
type Unsub = () => void;
export type TranslatorFn<K extends string = string> = (key: K, params?: TemplateParams) => string;
export type MessageDictionary<K extends string = string> = Record<
  string,
  Partial<Record<K, string>>
>;
export type PluginDisposeResult = void | (() => void) | { dispose?: () => void };
export type TimeInterval = { startMs: number; endMs: number };
export type ToolSpan = { startSec: number; endSec: number };
export type SessionCost = { amount: number; currency: string };
export type SessionUsageSource = "turns" | "context" | "none";
export type TokenSource =
  | "none"
  | "turnTokenUsage"
  | "tokenUsage"
  | "liveTokenUsage"
  | "textDeltaEstimate";
export type TpsSeriesPoint = {
  elapsedSec: number;
  tps: number;
  cumulativeTokens: number;
  phase: "gen" | "tool";
};
export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
};
export type TpsStoreOptions = {
  now?: () => number;
  storage?: StorageLike | null;
  autoSwitchOnSubscribe?: boolean;
};
export type PluginRecord = { def: PluginDefinition; active: boolean; dispose: (() => void) | null };
type HostFactory = {
  createPluginHost: (options?: RpcMessage) => PluginHost;
  resolveDictionaryLocale: (rawLocale: string, dictionaries: RpcMessage) => string;
};
export interface HudRegistrationDef {
  id: string;
  order?: number;
  pluginId?: string;
  label?: string;
  render?: () => unknown;
  [key: string]: unknown;
}
export interface PluginInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  enabled: boolean;
  active: boolean;
}
export interface PluginDefinition {
  id: string;
  name?: string;
  description?: string;
  version?: string;
  defaultEnabled?: boolean;
  setup?: (ctx: PluginContext) => PluginDisposeResult;
}
interface HostShared {
  storage: StorageLike | null;
  onThreadChange(fn: (threadId: string) => void): Unsub;
  onLocaleChange(fn: LocaleChangeListener): Unsub;
  onHudModeChange(fn: (mode: HudMode) => void): Unsub;
  onShowTurnStatsChange(fn: (enabled: boolean) => void): Unsub;
  getHudMode(): HudMode;
  setHudMode(mode: string): HudMode;
  getShowTurnStats(): boolean;
  setShowTurnStats(enabled: boolean): boolean;
  getLocale(): string;
  getLocalePreference(): LocalePreference;
  getDetectedLocale(): string;
  setLocalePreference(pref: string): void;
  createTranslator<K extends string>(dictionaries: MessageDictionary<K>): TranslatorFn<K>;
  getActiveThreadId(): string | null;
  onDomReady(callback: () => void): Unsub;
  registerHudTab(def: HudRegistrationDef): Unsub;
  registerPillSegment(def: HudRegistrationDef): Unsub;
  registerDockedWidget(def: HudRegistrationDef): Unsub;
  requestHudRender(): void;
}
export interface PluginContext extends HostShared {
  host: PluginHost;
  onRpcOutbound(fn: RpcListener): Unsub;
  onRpcInbound(fn: RpcListener): Unsub;
}
export interface PluginHost extends HostShared {
  version: string;
  registerPlugin(def: PluginDefinition): PluginRecord;
  isEnabled(pluginId: string): boolean;
  setEnabled(pluginId: string, enabled: boolean): boolean;
  listPlugins(): PluginInfo[];
  setActiveThreadId(threadId: string): void;
  syncLocaleFromHost(): void;
  subscribeRegistry(fn: () => void): Unsub;
  listHudTabs(): HudRegistrationDef[];
  listPillSegments(): HudRegistrationDef[];
  listDockedWidgets(): HudRegistrationDef[];
  subscribeHud(fn: (reason: string) => void): Unsub;
  installWebSocketTap(targetGlobal?: typeof globalThis): boolean;
  installNavigationTap(): void;
  installLocaleObserver(): MutationObserver | null;
  emitOutbound(raw: string): void;
  emitInbound(raw: string): void;
  syncActiveThreadFromLocation(): void;
}
type TurnCore = Record<"turnId" | "threadId" | "model", string> &
  Record<"outputTokens" | "genMs" | "wallMs" | "toolWaitMs" | "genTps" | "wallTps", number> & {
    ttftMs: Num;
    isEstimated: boolean;
  };
export type TurnMetrics = TurnCore &
  Record<
    | "ordinal"
    | "activeToolCount"
    | "decodeTps"
    | "rollingTps"
    | "displayTps"
    | "otherTokens"
    | "totalTokens"
    | "decodeTokens"
    | "toolUses",
    number
  > &
  Record<"peakTps" | "startedAtMs", number> &
  Record<
    | "isRunning"
    | "waitingOnTool"
    | "ttftPending"
    | "toolExcluded"
    | "hasSubagents"
    | "isPartialUsage"
    | "isSpeedEstimated",
    boolean
  > &
  Record<
    | "inputTokens"
    | "cachedInputTokens"
    | "cacheCreationTokens"
    | "cacheHitRate"
    | "reasoningTokens"
    | "decodeMs"
    | "liveTtftMs"
    | "firstTokenAtMs"
    | "completedAtMs",
    Num
  > & {
    rawModel: string | null;
    status: string;
    tokenSource: TokenSource;
    models: string[];
    sparkBars: number[] | null;
    tpsSeries: TpsSeriesPoint[];
    toolSpans: ToolSpan[];
  };
export type HistoryTurnEntry = TurnCore & {
  decodeMs?: Num;
  decodeTps?: number;
  inputTokens?: Num;
  cachedInputTokens?: Num;
  cacheCreationTokens?: Num;
  reasoningTokens?: Num;
  otherTokens?: number;
  toolUses?: number;
  /** Output tokens matching `decodeMs`: excludes reasoning that was never shown. */
  decodeTokens?: number;
  isSpeedEstimated?: boolean;
  completedAtMs: number;
};
export interface ThreadSessionIdentity {
  threadId: string;
  sessionId: string | null;
  driver: string | null;
  providerThreadId: string | null;
  updatedAtMs: number;
}
export interface ThreadSummary {
  threadId: string | null;
  title: string;
  model: string | null;
  sessionId: string | null;
  driver: string | null;
  currentTurn: TurnMetrics | null;
  turns: TurnMetrics[];
  session: SessionMetrics;
}
export type SessionMetrics = Record<
  "turns" | "inputTokens" | "cachedInputTokens" | "cacheCreationTokens",
  number
> &
  Record<"outputTokens" | "reasoningTokens" | "otherTokens" | "totalTokens", number> &
  Record<"cacheHitRate" | "contextUsedTokens" | "contextMaxTokens" | "toolUses", Num> &
  Record<"contextAutoCompactTokens" | "contextUsedPercent" | "durationMs" | "updatedAtMs", Num> & {
    cost: SessionCost | null;
    usageSource: SessionUsageSource;
    isPartial: boolean;
  };
export type ModelLeaderboardEntry = { model: string; avgTtftMs: Num } & Record<
  "turns" | "totalTokens" | "totalDecodeTokens" | "totalGenMs" | "totalTtftMs",
  number
> &
  Record<"ttftCount" | "peakTps" | "lastSeenAtMs" | "avgTps", number>;
export interface TpsStoreLike {
  activeThreadId: string | null;
  subscribe(listener: () => void): Unsub;
  clearHistory(): void;
  getHistoryVersion(): number;
  getThreadVersion(threadId?: string | null): number;
  hasActiveTurn(threadId?: string | null): boolean;
  setActiveThreadId(threadId: string | null): void;
  handleOutboundMessage(raw: string, parsedMessages?: RpcMessage[] | null): void;
  handleInboundMessage(raw: string, parsedMessages?: RpcMessage[] | null): void;
  getThreadSummary(threadId?: string | null): ThreadSummary;
  getSessionIdentity(threadId?: string | null): ThreadSessionIdentity | null;
  getTurnByMessageId(messageId: string, threadId?: string | null): TurnMetrics | null;
  getLatestHistoryTurn(threadId?: string | null): TurnMetrics | null;
  getModelLeaderboard(): ModelLeaderboardEntry[];
}
export interface TpsEngineApi {
  TpsStore: new (options?: TpsStoreOptions) => TpsStoreLike;
  decodeCompactIds<T>(frame: T): T;
  estimateTokensFromText(text: string): number;
  sumMergedIntervals(intervals: TimeInterval[], clipStart: number, clipEnd: number): number;
  formatModelName(model: string | null | undefined): string;
  formatDuration(ms: number): string;
  formatTtft(ms: number | null | undefined): string;
  formatTokens(count: number): string;
  formatTps(tps: number): string;
}
export interface GlobalT3TpsDebug {
  store: TpsStoreLike;
  engine: TpsEngineApi;
  host: PluginHost;
  getSummary(threadId?: string | null): ThreadSummary;
  getSessionIdentity(threadId?: string | null): ThreadSessionIdentity | null;
  getLeaderboard(): ModelLeaderboardEntry[];
  getMode(): HudMode;
  setMode(mode: string): HudMode;
}
declare global {
  var T3HUD: PluginHost | undefined;
  var T3CodePlugin: PluginHost | undefined;
  var T3CodePluginHostFactory: HostFactory | undefined;
  var T3TpsEngine: TpsEngineApi | undefined;
  var __T3_TPS__: GlobalT3TpsDebug | undefined;
}
