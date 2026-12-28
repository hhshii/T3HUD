import { channel, isActiveRun, isPlainObject, timestamp as time } from "./rpc.ts";
import type { NativeData, NativeEnvironment, NativeThread } from "./native-types.ts";
import type { PluginContext, RpcMessage, TpsStoreLike } from "./types.ts";
import { router } from "../ui/settings-navigation.ts";

type Row = RpcMessage;
type Request = { environmentId: string; input: Row };
type Options = { signal: AbortSignal; reportFailure: false; refresh?: boolean };
type Result = { _tag: string; value?: Row };
type Registry = {
  get(atom: unknown): unknown;
  subscribe(atom: unknown, listener: () => void): () => void;
};
type Query = (registry: Registry, atom: unknown, options: Options) => Promise<Result>;
type Run = (
  registry: Registry,
  command: unknown,
  request: Request,
  options: Options,
) => Promise<Result>;
type Service = {
  usageSummary(request: Request): unknown;
  usageModelFilterAtom(id: string): unknown;
  refreshProviders: unknown;
};
type Commands = {
  threadTranscript: unknown;
  threadSearch(request: Request): unknown;
  archivedShellSnapshot(request: Request): unknown;
  threadTitles(request: Request): unknown;
};
type T3 = {
  registry: Registry;
  service: Service;
  commands: Commands;
  vcs?: { readRefs: unknown };
  files?: { openInEditor: unknown };
  editors?: { id: string; label: string }[];
  presentations: unknown;
  shell: { stateValueAtom(id: string): unknown };
  details: { stateAtom(ref: { environmentId: string; threadId: string }): unknown };
  query: Query;
  run: Run;
};
const obj = (x: unknown) => (isPlainObject(x) ? x : undefined);
const rows = (x: unknown) => (Array.isArray(x) ? x.filter(isPlainObject) : []);
const text = (x: unknown) => (typeof x === "string" ? x : "");

// The minifier renames exports on each release, but T3's service property names are stable.
function service<T>(module: Row, ...keys: string[]): T {
  const matches = Object.values(module).filter(
    (value) => isPlainObject(value) && keys.every((key) => key in value),
  );
  if (matches.length !== 1) throw new Error(`T3 service unavailable: ${keys[0]}`);
  return matches[0] as T;
}

async function loadT3(): Promise<T3> {
  const raw =
    document.querySelector<HTMLScriptElement>("script[data-t3p-native]")?.dataset.t3pNative;
  const bindings = raw && obj(JSON.parse(raw));
  if (!bindings) throw new Error("T3 module bindings unavailable");
  const load = (file: unknown): Promise<Row> => {
    if (typeof file !== "string" || !/^assets\/[\w.-]+\.js$/.test(file))
      throw new Error("Invalid T3 asset");
    return import(/* @vite-ignore */ "/" + file);
  };
  const [owner, threads] = await Promise.all([load(bindings.owner), load(bindings.threads)]);
  const query = owner[text(bindings.query)],
    run = owner[text(bindings.run)];
  if (typeof query !== "function" || typeof run !== "function")
    throw new Error("T3 request helpers unavailable");
  const editors = Object.values(owner).find(
    (list) =>
      Array.isArray(list) && list.some((e) => e?.id === "vscode" && e.launchStyle === "goto"),
  );
  return {
    registry: service(owner, "get", "subscribe", "mount", "refresh"),
    service: service(owner, "usageSummary", "refreshProviders"),
    commands: service(threads, "threadTranscript", "threadSearch"),
    files: Object.values(owner).find(
      (v): v is { openInEditor: unknown } => isPlainObject(v) && "openInEditor" in v,
    ),
    editors: rows(editors).map((e) => ({ id: text(e.id), label: text(e.label) })),
    vcs: Object.values(threads).find(
      (x): x is { readRefs: unknown } => isPlainObject(x) && "readRefs" in x && "listRefs" in x,
    ),
    presentations: service<Row>(owner, "presentationsWithProvidersAtom")
      .presentationsWithProvidersAtom,
    shell: service(owner, "stateValueAtom", "commandHistoryAtom"),
    details: service(threads, "threadAtom", "stateAtom"),
    query: query as Query,
    run: run as Run,
  };
}

export function shellThreads(
  environmentId: string,
  snapshot: Row,
  archived = false,
  cache?: WeakMap<Row, NativeThread>,
): NativeThread[] {
  const projects = new Map(rows(snapshot.projects).map((p) => [text(p.id), p]));
  const items = rows(snapshot.threads);
  return items
    .filter((row) => text(row.id) && !row.deletedAt)
    .map((row) => {
      const parent = projects.get(text(row.projectId));
      const project = text(parent?.title);
      const workspaceRoot = text(parent?.workspaceRoot);
      const saved = cache?.get(row);
      if (
        saved &&
        saved.project === project &&
        saved.workspaceRoot === workspaceRoot &&
        saved.environmentId === environmentId
      )
        return saved;
      const model = obj(row.modelSelection);
      const status = text(row.activityRunStatus) || text(row.status) || "idle";
      const background = rows(row.pendingBackgroundTasks);
      const agents = background.filter((task) => task.kind === "subagent").length;
      const pending = obj(row.pendingRuntimeRequest);
      const thread = {
        id: text(row.id),
        environmentId,
        title: text(row.title),
        projectId: text(row.projectId),
        project,
        workspaceRoot,
        worktreePath: text(row.worktreePath),
        branch: text(row.branch),
        createdAt: time(row.createdAt),
        completedAt: time(row.latestRunCompletedAt),
        lastVisitedAt: time(row.lastVisitedAt),
        provider: text(row.providerInstanceId) || text(model?.instanceId),
        model: text(model?.model),
        status,
        updatedAt: time(row.updatedAt) ?? time(row.createdAt) ?? 0,
        startedAt:
          time(row.activityRunStartedAt) ??
          time(row.latestRunStartedAt) ??
          time(row.latestRunRequestedAt),
        archived: archived || !!row.archivedAt,
        attention:
          (!!pending && pending.kind !== "auth_refresh") ||
          !!row.blockedOnThreadWait ||
          !!row.handoffBlocked,
        busy: isActiveRun(status) || !!row.activeRunId,
        activeAgents:
          typeof row.runningSubagentCount === "number" ? row.runningSubagentCount : agents,
        backgroundTasks: background.length,
      };
      cache?.set(row, thread);
      return thread;
    });
}

function result(value: Result, signal: AbortSignal) {
  signal.throwIfAborted();
  if (value._tag !== "Success" || !isPlainObject(value.value)) throw new Error("T3 read failed");
  return value.value;
}

// A live projection can arrive synchronously from T3's cache. Release the subscription
// before returning and keep the caller's operation scoped to the requested environment.
export async function readProjection(
  native: Pick<NativeData, "watchThread">,
  environmentId: string,
  threadId: string,
  signal: AbortSignal,
) {
  const wait = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  wait.throwIfAborted();
  let stop: (() => void) | undefined;
  let fail: (() => void) | undefined;
  try {
    return await new Promise<Row>((resolve, reject) => {
      const unavailable = () => reject(new Error("Thread unavailable"));
      fail = unavailable;
      wait.addEventListener("abort", unavailable, { once: true });
      stop = native.watchThread(
        environmentId,
        threadId,
        (projection, status) => {
          if (status === "disconnected" || status === "failed" || status === "error")
            return unavailable();
          if (status !== "live" || !projection) return;
          if (obj(projection.thread)?.id !== threadId) return unavailable();
          resolve(projection);
        },
        false,
      );
    });
  } finally {
    if (fail) wait.removeEventListener("abort", fail);
    stop?.();
  }
}

export async function readSessionId(
  native: Pick<NativeData, "watchThread">,
  environmentId: string,
  threadId: string,
  signal: AbortSignal,
) {
  const projection = await readProjection(native, environmentId, threadId, signal);
  const current = text(obj(projection.thread)?.activeProviderThreadId);
  const providers = rows(projection.providerThreads);
  const provider = current
    ? providers.find((p) => p.id === current)
    : providers.sort(
        (a, b) =>
          Number(b.lastRunOrdinal ?? 0) - Number(a.lastRunOrdinal ?? 0) ||
          (time(b.updatedAt) ?? 0) - (time(a.updatedAt) ?? 0),
      )[0];
  return text(obj(provider?.nativeThreadRef)?.nativeId ?? provider?.nativeThreadRef).trim() || null;
}

export function createNativeData(host: PluginContext, store: TpsStoreLike, load = loadT3) {
  const changes = channel<[]>();
  let api: T3 | undefined;
  let disposed = false;
  const snapshots = new Map<string, { source: Row; threads: NativeThread[] }>();
  const metadata = new WeakMap<Row, NativeThread>();
  const subscriptions = new Map<string, () => void>();
  let stopEnvironments: (() => void) | undefined;
  const visibleThreads = new Map<string, () => void>();
  let sideIds: string[] = [];
  let frame = 0;
  function connected(id: string) {
    if (!api || !native.environments.some((e) => e.connected && e.id === id))
      throw new Error("T3 environment disconnected");
    return api;
  }
  const native: NativeData = {
    ready: false,
    environments: [],
    threads: [],
    subscribe: changes.on,
    async openFile(environmentId, editor, file, signal) {
      signal.throwIfAborted();
      const { registry, run, files } = connected(environmentId);
      const env = native.environments.find((e) => e.id === environmentId);
      if (!files || !env?.editors?.some((e) => e.id === editor))
        throw new Error("Editor unavailable");
      const { path: cwd, line, column } = file;
      const input =
        editor === "file-manager"
          ? { cwd, editor, position: {}, reveal: true }
          : { cwd, editor, position: { ...(line && { line }), ...(column && { column }) } };
      const wait = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
      const result = await run(
        registry,
        files.openInEditor,
        { environmentId, input },
        { signal: wait, reportFailure: false },
      );
      wait.throwIfAborted();
      if (result._tag !== "Success") throw new Error("Could not open file");
    },
    async branches(environmentId, cwd, query, cursor, signal) {
      signal.throwIfAborted();
      const { registry, run, vcs } = connected(environmentId);
      if (!vcs || !cwd) throw new Error("VCS unavailable");
      const input = {
        cwd,
        refKind: "local",
        cursor,
        limit: 50,
        ...(query.trim() ? { query: query.trim() } : {}),
      };
      signal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
      const data = result(
        await run(
          registry,
          vcs.readRefs,
          { environmentId, input },
          { signal, reportFailure: false },
        ),
        signal,
      );
      if (!data.isRepo || !Array.isArray(data.refs)) throw new Error("No repository");
      return {
        branches: rows(data.refs)
          .filter((r) => text(r.name) && !r.isRemote)
          .map((r) => ({
            name: text(r.name),
            current: r.current === true,
            worktreePath: text(r.worktreePath),
          })),
        next:
          typeof data.nextCursor === "number" && data.nextCursor > cursor ? data.nextCursor : null,
      };
    },
    async usage(environmentId, sinceDay, untilDay, refresh, signal) {
      signal.throwIfAborted();
      const { registry, query, service } = connected(environmentId);
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const modelFilter = registry.get(service.usageModelFilterAtom(environmentId));
      const input = {
        sinceDay,
        untilDay,
        timeZone,
        resolution: "day",
        ...(modelFilter === undefined ? {} : { modelFilter }),
      };
      const atom = service.usageSummary({ environmentId, input });
      return result(await query(registry, atom, { refresh, signal, reportFailure: false }), signal);
    },
    async refreshLimits(environmentId, signal) {
      signal.throwIfAborted();
      signal = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      const { registry, run, service } = connected(environmentId);
      const input = { limitsOnly: true, fresh: true };
      result(
        await run(
          registry,
          service.refreshProviders,
          { environmentId, input },
          { signal, reportFailure: false },
        ),
        signal,
      );
      sync();
    },
    async search(environmentId, query, signal) {
      signal.throwIfAborted();
      signal = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      const t3 = connected(environmentId);
      const atom = t3.commands.threadSearch({ environmentId, input: { query, limit: 50 } });
      const response = result(
        await t3.query(t3.registry, atom, { signal, reportFailure: false }),
        signal,
      );
      const matches = rows(response.matches).filter((row) => text(row.threadId));
      const names = new Map(
        native.threads.filter((t) => t.environmentId === environmentId).map((t) => [t.id, t.title]),
      );
      for (const row of rows(response.threads)) names.set(text(row.id), text(row.title));
      const threadIds = [
        ...new Set(matches.map((m) => text(m.threadId)).filter((id) => !names.has(id))),
      ];
      if (threadIds.length && t3.commands.threadTitles) {
        const titles = t3.commands.threadTitles({ environmentId, input: { threadIds } });
        const read = await t3.query(t3.registry, titles, { signal, reportFailure: false });
        signal.throwIfAborted();
        if (read._tag === "Success")
          for (const id of threadIds) names.set(id, text(read.value?.[id]));
      }
      return matches.map((m) => ({
        threadId: text(m.threadId),
        ...(text(m.messageId) && { messageId: text(m.messageId) }),
        snippet: text(m.snippet),
        projectId: text(m.projectId),
        title: names.get(text(m.threadId)) ?? "",
      }));
    },
    async archives(environmentId, signal) {
      signal.throwIfAborted();
      signal = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      const { registry, query, commands } = connected(environmentId);
      const atom = commands.archivedShellSnapshot({ environmentId, input: {} });
      return shellThreads(
        environmentId,
        result(
          await query(registry, atom, { signal, refresh: true, reportFailure: false }),
          signal,
        ),
        true,
      );
    },
    async transcript(environmentId, threadId, signal) {
      signal.throwIfAborted();
      signal = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
      const { registry, run, commands } = connected(environmentId);
      const request = { environmentId, input: { threadId } };
      const data = result(
        await run(registry, commands.threadTranscript, request, { signal, reportFailure: false }),
        signal,
      );
      if (data.threadId !== threadId || !Array.isArray(data.items))
        throw new Error("Invalid T3 transcript");
      return { title: text(data.title), items: rows(data.items) };
    },
    async openThread(environmentId, threadId) {
      const app = router();
      if (!app) throw new Error("T3 navigation unavailable");
      await app.navigate({
        to: "/threads/$environmentId/$threadId",
        params: { environmentId, threadId },
        replace: true,
      });
    },
    watchThread(environmentId, threadId, listener, hydrate = true) {
      if (!api || !native.environments.some((e) => e.id === environmentId && e.connected)) {
        listener(null, "disconnected");
        return () => {};
      }
      const { registry, details } = api;
      const atom = details.stateAtom({ environmentId, threadId });
      let hydrated = false;
      let oldest: unknown;
      let closed = false;
      const read = () => {
        if (closed || disposed) return;
        const value = obj(registry.get(atom));
        const projection = obj(obj(value?.data)?.value);
        if (!projection || obj(projection.thread)?.id !== threadId) {
          hydrated = false;
          listener(
            null,
            value?.status === "failed" || value?.status === "deleted" ? "error" : "loading",
          );
          return;
        }
        const live = value?.status === "live";
        const cursor = obj(value?.history)?.historyCursor;
        if (hydrate && live && (!hydrated || cursor !== oldest)) {
          // T3 loads older history over HTTP. Reconcile a new history window once, then
          // use the regular deltas instead of replaying the whole snapshot per token.
          if (!native.threads.some((t) => t.id === threadId && t.environmentId !== environmentId)) {
            store.hydrateProjection(projection);
          }
        }
        oldest = cursor;
        hydrated = live;
        listener(projection, live ? "live" : value?.status === "failed" ? "failed" : "snapshot");
      };
      const stop = registry.subscribe(atom, read);
      try {
        read();
      } catch (error) {
        stop();
        throw error;
      }
      return () => {
        closed = true;
        stop();
      };
    },
  };

  function followActive() {
    const ids = new Set([host.getActiveThreadId(), ...sideIds]);
    const targets = new Map<string, NativeThread>();
    for (const thread of native.threads) {
      if (!ids.has(thread.id) || thread.archived) continue;
      if (!native.environments.some((env) => env.id === thread.environmentId && env.connected))
        continue;
      targets.set(JSON.stringify([thread.environmentId, thread.id]), thread);
    }
    for (const [key, stop] of visibleThreads) {
      if (targets.has(key)) continue;
      stop();
      visibleThreads.delete(key);
    }
    for (const [key, thread] of targets) {
      if (!visibleThreads.has(key))
        visibleThreads.set(
          key,
          native.watchThread(thread.environmentId, thread.id, () => {}),
        );
    }
  }

  function schedule() {
    if (!disposed) frame ||= requestAnimationFrame(sync);
  }
  function sync() {
    if (disposed || !api) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const { registry, presentations, shell } = api;
    const current = registry.get(presentations);
    if (!(current instanceof Map)) return;
    for (const [id, stop] of subscriptions)
      if (!current.has(id)) {
        stop();
        subscriptions.delete(id);
        snapshots.delete(id);
      }
    const environments: NativeEnvironment[] = [];
    const threads: NativeThread[] = [];
    for (const [id, entry] of current) {
      if (typeof id !== "string" || !isPlainObject(entry)) continue;
      const config = obj(entry.serverConfig);
      const available = Array.isArray(config?.availableEditors) ? config.availableEditors : [];
      const editors =
        api.files &&
        api.editors?.filter(
          ({ id }) =>
            available.includes(id) &&
            (id !== "file-manager" || config?.shellRevealInFileManager === true),
        );
      const label =
        text(obj(obj(entry.entry)?.target)?.label) || text(obj(config?.environment)?.label) || id;
      environments.push({
        id,
        label,
        connected: obj(entry.connection)?.phase === "connected",
        providers: rows(config?.providers),
        sources: rows(config?.usageLimitSources),
        ...(editors?.length && { editors }),
      });
      const atom = shell.stateValueAtom(id);
      if (!subscriptions.has(id)) subscriptions.set(id, registry.subscribe(atom, schedule));
      const source = obj(obj(obj(registry.get(atom))?.snapshot)?.value);
      if (source && snapshots.get(id)?.source !== source)
        snapshots.set(id, { source, threads: shellThreads(id, source, false, metadata) });
      for (const thread of snapshots.get(id)?.threads ?? []) threads.push(thread);
    }
    native.environments = environments;
    native.threads = threads;
    native.ready = true;
    native.unavailable = false;
    followActive();
    changes.emit();
  }
  async function start() {
    try {
      const loaded = await load();
      if (disposed) return;
      api = loaded;
      stopEnvironments = api.registry.subscribe(api.presentations, schedule);
      sync();
    } catch {
      if (!disposed) {
        native.unavailable = true;
        changes.emit();
        console.warn("[T3HUD] Native data unavailable. Using observed RPCs.");
      }
    }
  }
  const off = host.onThreadChange(followActive);
  const dispose = () => {
    disposed = true;
    off();
    for (const stop of visibleThreads.values()) stop();
    visibleThreads.clear();
    stopEnvironments?.();
    cancelAnimationFrame(frame);
    for (const stop of subscriptions.values()) stop();
    subscriptions.clear();
    snapshots.clear();
    native.threads = [];
    native.environments = [];
    native.ready = false;
  };
  function setSideThreads(ids: string[]) {
    if (ids.length === sideIds.length && ids.every((id, i) => sideIds[i] === id)) return;
    sideIds = ids;
    followActive();
  }
  return { native, start, dispose, setSideThreads };
}
