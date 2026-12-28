import type { RpcMessage } from "./types.ts";

export interface NativeThread {
  id: string;
  environmentId: string;
  title: string;
  projectId: string;
  project: string;
  workspaceRoot?: string;
  worktreePath?: string;
  branch?: string;
  createdAt?: number | null;
  completedAt?: number | null;
  lastVisitedAt?: number | null;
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
  editors?: { id: string; label: string }[];
}
export type LocalBranch = { name: string; current: boolean; worktreePath: string };
export type BranchPage = { branches: LocalBranch[]; next: number | null };
export interface NativeData {
  ready: boolean;
  unavailable?: boolean;
  environments: NativeEnvironment[];
  threads: NativeThread[];
  subscribe(listener: () => void): () => void;
  branches?(
    environmentId: string,
    cwd: string,
    query: string,
    cursor: number,
    signal: AbortSignal,
  ): Promise<BranchPage>;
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
  ): Promise<
    { threadId: string; messageId?: string; snippet: string; projectId: string; title: string }[]
  >;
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
  openFile?(
    environmentId: string,
    editor: string,
    file: { path: string; line?: number; column?: number },
    signal: AbortSignal,
  ): Promise<void>;
}
