import { translations } from "../ui/i18n.ts";
import { channel, isPlainObject, rpcValues, safeCall, threadRequest } from "./rpc.ts";
import type { NativeData, NativeThread } from "./native-types.ts";
import {
  indexedMatch,
  publicText,
  type SessionMatch,
  type SessionText,
} from "./sessions-search.ts";
import type { PluginContext, RpcMessage, TpsStoreLike } from "./types.ts";

// Only these projected fields survive the RPC callback. Never retain a frame, tool or attachment.
const MAX_CHATS = 12,
  MAX_MESSAGES = 512,
  MAX_CHARS = 384 * 1024,
  MAX_TITLES = 1000;
const obj = (v: unknown) => (isPlainObject(v) ? v : undefined);
const id = (v: unknown) => (typeof v === "string" && v.length <= 512 && v ? v : undefined);
const rows = (v: unknown) => (Array.isArray(v) ? v : []);
function recent<T>(map: Map<string, T>, key: string, value: T, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

type Message = {
  role: "user" | "assistant";
  text: string;
  at: number;
  itemId?: string;
  runId?: string;
};
function isVisible(row: RpcMessage) {
  return (
    !row.private &&
    !row.hidden &&
    !row.synthetic &&
    (row.visibility == null || row.visibility === "local" || row.visibility === "inherited")
  );
}

function isPublicEntry(row: RpcMessage) {
  return (
    isVisible(row) &&
    !row.notification &&
    row.type !== "reasoning" &&
    row.type !== "thinking" &&
    !row.delegatedCompletion &&
    !row.workflowScript &&
    !row.idleCompaction &&
    row.createdBy !== "system"
  );
}

export function messageRole(row: RpcMessage, item: boolean): Message["role"] | null {
  const role = !item
    ? row.role
    : row.type === "assistant_message"
      ? "assistant"
      : row.type === "user_message"
        ? "user"
        : null;
  if (
    (role !== "user" && role !== "assistant") ||
    !isPublicEntry(row) ||
    (role === "user" && row.createdBy === "agent")
  )
    return null;
  return role;
}

class Chat {
  messages = new Map<string, Message>();
  private itemKeys = new Map<string, string>();
  chars = 0;
  remove(key: string) {
    const old = this.messages.get(key);
    if (old?.itemId) this.itemKeys.delete(old.itemId);
    this.chars -= old?.text.length ?? 0;
    this.messages.delete(key);
  }
  set(key: string, msg: Message) {
    const old = this.messages.get(key);
    this.chars -= old?.text.length ?? 0;
    if (old?.itemId !== msg.itemId) {
      if (old?.itemId) this.itemKeys.delete(old.itemId);
      if (msg.itemId) this.itemKeys.set(msg.itemId, key);
    }
    // Copy the truncated string so its backing store can't retain a very large body.
    if (msg.text.length > MAX_CHARS)
      msg.text = structuredClone(msg.text.slice(0, MAX_CHARS - 1)) + "…";
    this.messages.set(key, msg);
    this.chars += msg.text.length;
    while (this.chars > MAX_CHARS || this.messages.size > MAX_MESSAGES)
      this.remove(this.messages.keys().next().value!);
  }
  add(row: RpcMessage, item: boolean, snapshot = false) {
    const role = messageRole(row, item);
    const key = (item && id(row.messageId)) || id(row.id);
    if (!key || !role) return;
    const prev = this.messages.get(key);
    // T3 often sends the body only once, in messages[], plus a textOmitted timeline mirror.
    const text = row.textOmitted || (snapshot && prev?.text) ? prev?.text : row.text;
    if (typeof text !== "string") return;
    const when = row.createdAt ?? row.startedAt ?? row.updatedAt;
    this.set(key, {
      role,
      text,
      at:
        prev?.at ||
        (typeof when === "number" ? when : typeof when === "string" ? Date.parse(when) || 0 : 0),
      itemId: item ? id(row.id) : prev?.itemId,
      runId: id(row.runId) ?? prev?.runId,
    });
    return true;
  }
  delta(v: RpcMessage) {
    const key = id(v.id);
    if (!key || typeof v.chunk !== "string" || !v.chunk) return false;
    const found =
      v.target === "message" ? key : v.target === "turn-item" ? this.itemKeys.get(key) : undefined;
    const prior = found && this.messages.get(found);
    if (
      !found ||
      !prior ||
      prior.role !== "assistant" ||
      prior.text.length !== v.offset ||
      prior.text.length >= MAX_CHARS
    )
      return false;
    this.set(found, { ...prior, text: prior.text + v.chunk });
    return prior.text.length === 0;
  }
}

const labels = translations({
  user: "User|用户|使用者|ユーザー|사용자",
  assistant: "Assistant|助手|助理|アシスタント|어시스턴트",
  partial:
    "Partial transcript. Only loaded user and assistant text is included.|部分记录，仅包含已加载的用户和助手文本。|部分紀錄，僅包含已載入的使用者和助理文字。|会話の一部です。読み込み済みのユーザーとアシスタントのテキストのみを含みます。|불러온 사용자 및 어시스턴트 텍스트만 포함된 일부 대화입니다.",
});

function createIndex(ctx: PluginContext) {
  const titles = new Map<string, string>();
  const chats = new Map<string, Chat>();
  const changes = channel<[]>();
  const t = ctx.createTranslator(labels);
  function title(threadId: string | undefined, name: unknown) {
    if (!threadId || typeof name !== "string" || !name.trim()) return false;
    recent(titles, threadId, name.slice(0, 256).replace(/\s+/g, " ").trim(), MAX_TITLES);
    return true;
  }
  function ingest(v: RpcMessage, request?: string) {
    // Shell snapshots use a separate ID table nested one level deeper than thread projections.
    const shell = obj(v.snapshot) ?? v;
    if (Array.isArray(shell.threads) || Array.isArray(shell.archivedThreads)) {
      for (const list of [shell.archivedThreads, shell.threads])
        for (const row of rows(list)) {
          if (isPlainObject(row))
            title(id(typeof row.id === "number" ? rows(v.ids)[row.id] : row.id), row.title);
        }
      return true;
    }
    if (v.kind === "thread.updated") return title(id(obj(v.thread)?.id), obj(v.thread)?.title);
    if (v.kind === "thread.patched") return title(id(v.threadId), obj(v.patch)?.title);
    const projection =
      obj(v.projection) ??
      (v.thread && (v.messages || v.turnItems || v.visibleTurnItems) ? v : undefined);
    const meta = obj(projection?.thread),
      event = obj(v.event),
      payload = obj(event?.payload);
    const threadId =
      id(meta?.id) ?? id(event?.threadId) ?? id(payload?.threadId) ?? id(v.threadId) ?? request;
    if (!threadId) return false;
    if (projection) {
      title(threadId, meta?.title);
      const chat = new Chat();
      const hidden = new Set(
        rows(projection.runs)
          .filter((run) => run?.status === "rolled_back")
          .map((run) => run.id),
      );
      const add = (raw: unknown, item: boolean) => {
        if (!isPlainObject(raw) || !isPublicEntry(raw)) return;
        const row = obj(raw.item) ?? raw;
        if ((row.threadId && row.threadId !== threadId) || hidden.has(row.runId)) return;
        chat.add(row, item, true);
      };
      for (const row of rows(projection.messages)) add(row, false);
      for (const row of rows(projection.turnItems)) add(row, true);
      for (const row of rows(projection.visibleTurnItems)) add(row, true);
      recent(chats, threadId, chat, MAX_CHATS);
      return true;
    }
    const live = chats.get(threadId);
    if (v.kind === "text-delta") return live?.delta(v);
    if (!payload || (payload.threadId && payload.threadId !== threadId)) return false;
    switch (event?.type) {
      case "thread.deleted":
        chats.delete(threadId);
        titles.delete(threadId);
        return true;
      case "thread.created":
      case "thread.updated":
      case "thread.metadata-updated":
        return title(threadId, payload.title);
      case "run.updated":
        if (!live || payload.status !== "rolled_back" || !id(payload.id)) return false;
        for (const [key, msg] of live.messages) if (msg.runId === payload.id) live.remove(key);
        return true;
      case "provider-thread.updated":
        return true; // The TPS store may have just observed a provider session ID.
      case "message.updated":
      case "turn-item.updated": {
        if (!isPublicEntry(payload)) return false;
        const row = obj(payload.item) ?? payload;
        if (row.threadId && row.threadId !== threadId) return false;
        const chat = live ?? new Chat();
        if (!chat.add(row, event.type === "turn-item.updated")) return false;
        recent(chats, threadId, chat, MAX_CHATS);
        return true;
      }
      default:
        return false;
    }
  }
  return { titles, chats, changes, ingest, t };
}
const indexes = new WeakMap<TpsStoreLike, ReturnType<typeof createIndex>>();

export function installSessions(ctx: PluginContext, store: TpsStoreLike) {
  const index = createIndex(ctx);
  indexes.set(store, index);
  // Deltas have no thread ID. Never attach them to whichever pane happens to have focus.
  const requests = new WeakMap<object, Map<string, string>>();
  const out = ctx.onRpcOutbound((_, frames, connection = ctx) => {
    if (!frames) return;
    let map = requests.get(connection);
    if (!map) requests.set(connection, (map = new Map()));
    for (const frame of frames) {
      if (frame._tag === "Interrupt") map.delete(String(frame.requestId));
      const key = id(threadRequest(frame));
      if (key && frame.id != null) recent(map, String(frame.id), key, 128);
    }
  });
  const incoming = ctx.onRpcInbound((_, parsed, connection = ctx) => {
    if (!parsed) return;
    let changed = false;
    const map = requests.get(connection);
    for (const frame of parsed) {
      const key = String(frame.requestId);
      for (const v of rpcValues(frame))
        if (isPlainObject(v) && index.ingest(v, map?.get(key))) changed = true;
      if (frame._tag === "Exit") map?.delete(key);
    }
    if (changed) index.changes.emit();
  });
  return () => {
    out();
    incoming();
    index.chats.clear();
    index.titles.clear();
    if (indexes.get(store) === index) indexes.delete(store);
  };
}

export const onSessionsChange = (store: TpsStoreLike, fn: () => void) =>
  indexes.get(store)?.changes.on(fn);

export function searchSessions(store: TpsStoreLike, query: string, current = store.activeThreadId) {
  const index = indexes.get(store);
  const keys = new Set([
    current,
    ...Array.from(index?.chats.keys() ?? []).reverse(),
    ...store.sessionIds.keys(),
    ...store.history.map((turn) => turn.threadId).reverse(),
    ...Array.from(index?.titles.keys() ?? []).reverse(),
  ]);
  const needle = query.trim().toLowerCase();
  const results = [];
  for (const threadId of keys) {
    if (!threadId) continue;
    const title = index?.titles.get(threadId) ?? store.threads.get(threadId)?.title ?? "";
    const sessionId = store.sessionIds.get(threadId)?.sessionId;
    if (needle && ![title, threadId, sessionId].some((v) => v?.toLowerCase().includes(needle)))
      continue;
    const chat = index?.chats.get(threadId);
    const loaded = !!chat && [...chat.messages.values()].some((m) => m.text.trim());
    results.push({ threadId, title: publicText(title), sessionId, loaded });
  }
  return results;
}

type HistoryMatches = Awaited<ReturnType<NativeData["search"]>>;
export interface SessionRow {
  threadId: string;
  title: string;
  sessionId?: string | null;
  projectId?: string;
  project?: string;
  model?: string;
  updatedAt?: number;
  snippet?: string;
  matches?: SessionMatch[];
  matchCount?: number;
  loaded?: boolean;
}

// A search can find older threads missing from the current shell snapshot. Keep native
// ranking and the first matching snippet, even when there is no corresponding shell row.
export function nativeSessionRows(
  store: TpsStoreLike,
  threads: NativeThread[],
  environmentId: string,
  current: string | null,
  matches?: HistoryMatches,
  query = "",
): SessionRow[] {
  const rows = new Map<string, SessionRow>();
  const projects = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const thread of threads) {
    if (thread.environmentId !== environmentId) {
      ambiguous.add(thread.id);
      continue;
    }
    if (thread.project) projects.set(thread.projectId, thread.project);
    rows.set(thread.id, {
      threadId: thread.id,
      title: publicText(thread.title),
      projectId: thread.projectId,
      project: thread.project,
      model: thread.model,
      updatedAt: thread.updatedAt,
    });
  }
  // Provider IDs in the legacy store are keyed by bare thread ID.
  const identity = (threadId: string) =>
    ambiguous.has(threadId) ? undefined : store.sessionIds.get(threadId)?.sessionId;
  if (matches) {
    const hits = new Map<string, SessionRow>();
    for (const { threadId, snippet, projectId, title } of matches) {
      if (!threadId) continue;
      const match = indexedMatch(snippet, query);
      const previous = hits.get(threadId);
      if (previous?.matches) {
        previous.matchCount = previous.matches.push(match);
        continue;
      }
      const thread = rows.get(threadId);
      hits.set(threadId, {
        ...thread,
        threadId,
        title: thread?.title || publicText(title),
        snippet: match.before + match.hit + match.after,
        matches: [match],
        matchCount: 1,
        sessionId: identity(threadId),
        projectId,
        project: projects.get(projectId),
      });
    }
    return [...hits.values()];
  }
  for (const row of rows.values()) row.sessionId = identity(row.threadId);
  return [...rows.values()].sort(
    (a, b) =>
      Number(b.threadId === current) - Number(a.threadId === current) ||
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
}

export function filterSessions(rows: SessionRow[], query: string, projectId: string) {
  const needle = query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (!projectId || projectId === row.projectId) &&
      (!needle ||
        [row.title, row.threadId, row.sessionId, row.project, row.model].some((v) =>
          v?.toLowerCase().includes(needle),
        )),
  );
}

export function validHistoryQuery(query: string) {
  const length = query.trim().length;
  return length >= 2 && length <= 200;
}

export interface SessionDocument {
  threadId: string;
  title: string;
  messages: SessionText[];
  partial: boolean;
}
export type SessionFormat = "markdown" | "json";

export function* visibleTranscript(items: RpcMessage[], threadId: string) {
  const sorted = items.toSorted((a, b) => Number(a?.position) - Number(b?.position));
  for (const wrapper of sorted) {
    if (!wrapper?.visibility || !isPublicEntry(wrapper)) continue;
    const row = obj(wrapper.item);
    if (!row || !isPublicEntry(row)) continue;
    const itemId = id(wrapper.sourceItemId) ?? id(row.id);
    if (!itemId) continue;
    const key = JSON.stringify([wrapper.sourceThreadId ?? row.threadId ?? threadId, itemId]);
    yield { row, wrapper, key };
  }
}

function localDocument(store: TpsStoreLike, threadId: string): SessionDocument | null {
  const index = indexes.get(store);
  const chat = index?.chats.get(threadId);
  if (!chat || !index) return null;
  const messages = [...chat.messages.values()]
    .filter((m) => m.text.trim())
    .sort((a, b) => a.at - b.at)
    .map(({ role, text }) => ({ role, text: publicText(text) }));
  return {
    threadId,
    title: publicText(index.titles.get(threadId) || threadId),
    messages,
    partial: true,
  };
}

// Read one explicit transcript at a time. Never put native responses in the live cache
// or substitute a legacy bare-ID cache entry when a native request fails.
export async function readSession(
  store: TpsStoreLike,
  native: Pick<NativeData, "transcript">,
  environmentId: string,
  threadId: string,
  signal: AbortSignal,
  includeCommands = false,
): Promise<SessionDocument | null> {
  signal.throwIfAborted();
  if (!environmentId) return localDocument(store, threadId);
  const { title, items } = await native.transcript(environmentId, threadId, signal);
  signal.throwIfAborted();
  if (!indexes.has(store)) return null;
  const messages: SessionText[] = [];
  const seen = new Set<string>();
  let partial = false;
  for (const { row, wrapper, key } of visibleTranscript(items, threadId)) {
    const role =
      includeCommands && row.type === "command_execution" ? "command" : messageRole(row, true);
    if (!role) continue;
    if (
      wrapper.textOmitted ||
      row.textOmitted ||
      (role === "command" && (wrapper.inputOmitted || row.inputOmitted))
    ) {
      partial = true;
      continue;
    }
    const text = role === "command" ? row.input : row.text;
    if (typeof text !== "string" || !text.trim()) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    messages.push({ role, text: publicText(text) });
  }
  return { threadId, title: publicText(title.trim() || threadId), messages, partial };
}

export function serializeSession(
  store: TpsStoreLike,
  doc: SessionDocument | null,
  format: SessionFormat,
) {
  const index = indexes.get(store);
  if (!index || !doc) return null;
  const { threadId, title, partial } = doc;
  const messages = doc.messages.flatMap(({ role, text }) =>
    role === "command" ? [] : [{ role, text }],
  );
  if (!messages.length) return null;
  if (format === "json") return JSON.stringify({ threadId, title, partial, messages }, null, 2);
  const heading = title
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>#]/g, "\\$&");
  return (
    [
      `# ${heading}`,
      ...(partial ? [`> ${index.t("partial")}`] : []),
      ...messages.map((m) => `## ${index.t(m.role)}\n\n${m.text}`),
    ].join("\n\n") + "\n"
  );
}

export async function readSessionMarkdown(
  store: TpsStoreLike,
  native: Pick<NativeData, "transcript">,
  environmentId: string,
  threadId: string,
  signal: AbortSignal,
) {
  return serializeSession(
    store,
    await readSession(store, native, environmentId, threadId, signal),
    "markdown",
  );
}

export function sessionMarkdown(store: TpsStoreLike, threadId = store.activeThreadId) {
  return threadId ? serializeSession(store, localDocument(store, threadId), "markdown") : null;
}

export function exportSessionMarkdown(
  store: TpsStoreLike,
  threadId = store.activeThreadId,
): boolean {
  const text = sessionMarkdown(store, threadId);
  return !!text && !!threadId && downloadMarkdown(threadId, text);
}

export function downloadMarkdown(threadId: string, text: string): boolean {
  return downloadSessions(threadId, [text], "markdown");
}

export function downloadSessions(name: string, parts: BlobPart[], format: SessionFormat) {
  return (
    safeCall(() => {
      const link = document.createElement("a");
      const mime = format === "json" ? "application/json" : "text/markdown";
      const url = URL.createObjectURL(new Blob(parts, { type: `${mime};charset=utf-8` }));
      link.download = `t3-${name.replace(/[^a-z0-9_-]/gi, "_").slice(0, 80)}.${format === "json" ? "json" : "md"}`;
      link.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      link.click();
      return true;
    }) ?? false
  );
}
