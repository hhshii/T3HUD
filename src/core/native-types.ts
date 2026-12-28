import type { RpcMessage } from "./types.ts";

export interface NativeThread {
  id: string;
  environmentId: string;
  title: string;
  projectId: string;
  project: string;
  model: string;
  provider: string;
  updatedAt: number;
  startedAt: number | null;
  status: string;
  busy: boolean;
  attention: boolean;
  archived: boolean;
  activeAgents: number;
  backgroundTasks: number;
}
export interface NativeEnvironment {
  id: string;
  label: string;
  connected: boolean;
  providers: RpcMessage[];
  sources: RpcMessage[];
}
export interface NativeData {
  ready: boolean;
  unavailable?: boolean;
  environments: NativeEnvironment[];
  threads: NativeThread[];
  subscribe(listener: () => void): () => void;
  usage(
    environmentId: string,
    sinceDay: string,
    untilDay: string,
    refresh: boolean,
    signal: AbortSignal,
  ): Promise<RpcMessage>;
  refreshLimits(environmentId: string, signal: AbortSignal): Promise<void>;
  search(
    environmentId: string,
    query: string,
    signal: AbortSignal,
  ): Promise<{ threadId: string; snippet: string; projectId: string; title: string }[]>;
  archives(environmentId: string, signal: AbortSignal): Promise<NativeThread[]>;
  transcript(
    environmentId: string,
    threadId: string,
    signal: AbortSignal,
  ): Promise<{ title: string; items: RpcMessage[] }>;
  watchThread(
    environmentId: string,
    threadId: string,
    listener: (projection: RpcMessage | null, status: string) => void,
    hydrate?: boolean,
  ): () => void;
  openThread(environmentId: string, threadId: string): Promise<void>;
}
