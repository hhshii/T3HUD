import { throttle } from "es-toolkit/function/throttle";
import {
  channel,
  isActiveRun,
  isPlainObject,
  rpcValues,
  threadRequest,
  timestamp as stamp,
} from "./rpc.ts";
import type { NativeData, NativeThread } from "./native-types.ts";
import type { PluginContext, RpcMessage, TpsStoreLike } from "./types.ts";

const states = [
  "idle",
  "pending",
  "running",
  "waiting",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
] as const;
type ActivityState = (typeof states)[number];
const stateOf = (value: unknown) => states.find((s) => s === value);
const active = (s: ActivityState) => s === "pending" || s === "running" || s === "waiting";
const text = (value: unknown) => (typeof value === "string" && value.trim()) || null;
type Agent = { id: string; name: string; status: ActivityState; updated: number };
class Activity {
  subscriptions = new Map<string, number>();
  agents = new Map<string, Map<string, Agent>>();
  changes = channel<[]>();
  reset?: () => void;

  agent(thread: string, row: RpcMessage) {
    const id = text(row.id);
    const status = row.parked === true && row.status === "idle" ? "waiting" : stateOf(row.status);
    if (!id || !status || (row.threadId && row.threadId !== thread)) return;
    let agents = this.agents.get(thread);
    if (!agents) this.agents.set(thread, (agents = new Map()));
    const updated = stamp(row.updatedAt) ?? 0;
    if ((agents.get(id)?.updated ?? 0) > updated) return;
    // Keep display metadata only. Prompts, results and progress may contain transcript text.
    const name = text(row.title) ?? text(row.executedModel) ?? text(row.model) ?? id;
    agents.set(id, { id, name, status, updated });
  }
}
const monitors = new WeakMap<TpsStoreLike, Activity>();

export function installActivity(ctx: PluginContext, store: TpsStoreLike) {
  const monitor = new Activity();
  monitors.set(store, monitor);
  // The TPS store retains turns after an Interrupt. Only count subscriptions still open.
  let connections = new WeakMap<object, Map<string, string>>();
  const requests = (conn: object = store) => {
    let map = connections.get(conn);
    if (!map) connections.set(conn, (map = new Map()));
    return map;
  };
  const remove = (map: Map<string, string>, key: string) => {
    const id = map.get(key);
    if (!id) return;
    map.delete(key);
    const count = monitor.subscriptions.get(id)!;
    if (count > 1) monitor.subscriptions.set(id, count - 1);
    else monitor.subscriptions.delete(id);
    monitor.changes.emit();
  };
  const offOut = ctx.onRpcOutbound((_, messages, conn) => {
    if (!monitor.changes.active) return;
    for (const msg of messages ?? []) {
      if (msg._tag === "Interrupt") remove(requests(conn), String(msg.requestId));
      const id = threadRequest(msg);
      if (!id || msg.id == null || msg.tag === "orchestration.getThreadProjection") continue;
      const map = requests(conn),
        key = String(msg.id);
      remove(map, key);
      map.set(key, id);
      monitor.subscriptions.set(id, (monitor.subscriptions.get(id) ?? 0) + 1);
      monitor.changes.emit();
    }
  });
  const offClose = ctx.onRpcClose((conn) => {
    const map = connections.get(conn);
    if (map) for (const key of map.keys()) remove(map, key);
    connections.delete(conn);
  });
  const offIn = ctx.onRpcInbound((_, messages, conn) => {
    if (!messages || !monitor.changes.active) return;
    let changed = false;
    for (const msg of messages) {
      const key = String(msg.requestId);
      const thread = requests(conn).get(key);
      if (msg._tag === "Exit") remove(requests(conn), key);
      for (const frame of rpcValues(msg)) {
        if (!isPlainObject(frame) || frame.kind === "text-delta") continue;
        const event = isPlainObject(frame.event) ? frame.event : null;
        if (event?.type === "subagent.updated" && isPlainObject(event.payload)) {
          const id = text(event.threadId) ?? text(event.payload.threadId) ?? thread;
          if (!id) continue;
          monitor.agent(id, event.payload);
        } else {
          const p = isPlainObject(frame.projection) ? frame.projection : frame;
          if (!Array.isArray(p.subagents)) continue;
          const id = (isPlainObject(p.thread) && text(p.thread.id)) || thread;
          if (!id) continue;
          if (frame.kind === "snapshot") monitor.agents.delete(id);
          for (const row of p.subagents) if (isPlainObject(row)) monitor.agent(id, row);
        }
        changed = true;
      }
    }
    if (changed) monitor.changes.emit();
  });
  monitor.reset = () => {
    connections = new WeakMap();
    monitor.subscriptions.clear();
    monitor.agents.clear();
  };
  return () => {
    offIn();
    offOut();
    offClose();
    monitors.delete(store);
  };
}

export function subscribeActivity(store: TpsStoreLike, listener: () => void) {
  const offStore = store.subscribe(listener);
  const monitor = monitors.get(store);
  const offMonitor = monitor?.changes.on(listener);
  return () => {
    offStore();
    offMonitor?.();
    if (monitor && !monitor.changes.active) monitor.reset?.();
  };
}

export function readActivity(store: TpsStoreLike) {
  const monitor = monitors.get(store);
  const rows = Array.from(store.threads.values(), (thread) => {
    const { id, title, updated } = thread;
    const subscribed = monitor?.subscriptions.has(id) ?? false;
    const agents = Array.from(monitor?.agents.get(id)?.values() ?? []);
    agents.sort(
      (a, b) => Number(active(b.status)) - Number(active(a.status)) || b.updated - a.updated,
    );
    const activeAgents = agents.filter((a) => active(a.status)).length;
    const busy = subscribed && (thread.busy || activeAgents > 0);
    // The HUD's currentTurn can fall back to an older, faster turn or stored history.
    const summary = store.getThreadSummary(id);
    const latest = summary.currentTurn?.isRunning
      ? summary.currentTurn
      : thread.turns.size
        ? summary.turns[0]
        : null;
    const status = stateOf(latest?.status) ?? ("unknown" as const);
    const provider = thread.provider;
    const compact = thread.compactions.get(thread.activeProvider ?? provider?.id ?? "");
    const { contextMaxTokens, contextUsedTokens, contextBudget } = summary.session;
    return {
      id,
      title: title || id,
      updated,
      subscribed,
      busy,
      agents,
      activeAgents,
      status,
      model: latest?.rawModel ?? thread.model,
      hasSubagents: latest?.hasSubagents ?? false,
      tools: latest?.toolUses ?? null,
      activeTools: subscribed ? (latest?.activeToolCount ?? 0) : 0,
      wait: latest && (subscribed || !latest.isRunning) ? latest.toolWaitMs : null,
      used: contextUsedTokens,
      limit: contextMaxTokens,
      threshold: summary.session.contextAutoCompactTokens,
      budget: contextBudget,
      compact,
    };
  });
  return rows.sort(
    (a, b) =>
      Number(b.busy) - Number(a.busy) ||
      Number(b.subscribed) - Number(a.subscribed) ||
      (a.busy ? 0 : b.updated - a.updated),
  );
}

export const activityFilters = ["all", "running", "attention", "queued", "disconnected"] as const;
export type ActivityFilter = (typeof activityFilters)[number];

function runningWork(thread: NativeThread) {
  return (
    (thread.status !== "queued" && thread.busy) ||
    thread.activeAgents > 0 ||
    thread.backgroundTasks > 0
  );
}

export function isSessionRunning(
  native: Pick<NativeData, "threads" | "environments">,
  store: TpsStoreLike,
  id: string,
) {
  const matches = native.threads.filter((row) => row.id === id);
  const observed = store.threads.get(id)?.busy ?? false;
  if (matches.length !== 1) return observed;
  const [thread] = matches;
  if (
    thread.archived ||
    thread.status === "disconnected" ||
    !native.environments.some((env) => env.id === thread.environmentId && env.connected)
  )
    return false;
  // An idle shell can lag the first RPC. A terminal status supersedes cached turns.
  return runningWork(thread) || (thread.status === "idle" && observed);
}

const rowState = (status: unknown) => {
  switch (status) {
    case "preparing":
    case "starting":
    case "rolled_back":
    case "queued":
    case "disconnected":
      return status;
    default:
      return stateOf(status) ?? ("unknown" as const);
  }
};

export function activityIndex(native: Pick<NativeData, "threads" | "environments">) {
  const environments = new Map(native.environments.map((e) => [e.id, e]));
  return native.threads
    .filter((thread) => !thread.archived)
    .map((thread) => {
      const env = environments.get(thread.environmentId);
      const disconnected = env?.connected === false || thread.status === "disconnected";
      const queued = !disconnected && thread.status === "queued";
      const attention = !disconnected && thread.attention;
      const running = !disconnected && runningWork(thread);
      return {
        ...thread,
        title: thread.title || thread.id,
        key: JSON.stringify([thread.environmentId, thread.id]),
        environment: env?.label || thread.environmentId,
        state: disconnected ? ("disconnected" as const) : rowState(thread.status),
        running,
        attention,
        queued,
        disconnected,
        rank: attention ? 0 : running ? 1 : queued ? 2 : disconnected ? 3 : 4,
      };
    })
    .sort((a, b) => a.rank - b.rank || b.updatedAt - a.updatedAt);
}
export type ActivityRow = ReturnType<typeof activityIndex>[number];

export function filterActivity(rows: ActivityRow[], query: string, filter: ActivityFilter) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter !== "all" && !row[filter]) return false;
    if (!words.length) return true;
    const fields = [row.title, row.id, row.environment, row.project, row.model, row.provider]
      .join(" ")
      .toLowerCase();
    return words.every((word) => fields.includes(word));
  });
}

const object = (value: unknown) => (isPlainObject(value) ? value : null);
const list = (value: unknown): RpcMessage[] =>
  Array.isArray(value) ? value.filter(isPlainObject) : [];
const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const updated = (row: RpcMessage) =>
  stamp(row.updatedAt) ?? stamp(row.completedAt) ?? stamp(row.startedAt) ?? 0;
const live = (row: RpcMessage) => active(stateOf(row.status) ?? "idle") && row.completedAt == null;
const toolKinds = new Set([
  "file_change",
  "command_execution",
  "file_search",
  "web_search",
  "dynamic_tool",
  "dynamic_tool_call",
  "mcp_tool_call",
  "collab_agent_tool_call",
  "image_view",
  "subagent",
]);

function projectionItems(p: RpcMessage, threadId: string) {
  const items = new Map<string, RpcMessage>();
  // The local item is authoritative on ties. A fork may also contain inherited items.
  for (const rows of [p.visibleTurnItems, p.turnItems]) {
    if (!Array.isArray(rows)) continue;
    for (const raw of rows) {
      if (
        !isPlainObject(raw) ||
        raw.visibility === "inherited" ||
        raw.visibility === "synthetic" ||
        (raw.sourceThreadId && raw.sourceThreadId !== threadId)
      )
        continue;
      const item = object(raw.item) ?? raw;
      if (item.threadId && item.threadId !== threadId) continue;
      const id = text(raw.sourceItemId) ?? text(item.id);
      if (!id) continue;
      const prev = items.get(id);
      if (!prev || updated(prev) <= updated(item)) items.set(id, item);
    }
  }
  return items.values();
}

function contextDiagnostics(
  provider: RpcMessage | undefined,
  usage: RpcMessage | null,
  compactions: RpcMessage[],
) {
  const context = object(provider?.contextUsage);
  const providerAt = stamp(provider?.updatedAt) ?? 0;
  const usageAt = stamp(usage?.updatedAt) ?? 0;
  const [first, second] = !context || usageAt > providerAt ? [usage, context] : [context, usage];
  const reading = count(first?.usedTokens) === null ? second : first;
  const at = reading === usage ? usageAt : providerAt;
  const limit = count(first?.maxTokens) || count(second?.maxTokens) || null;
  const disabled = context?.compactsAutomatically === false;
  const threshold = disabled
    ? null
    : count(first?.autoCompactThreshold) || count(second?.autoCompactThreshold) || null;
  compactions.sort(
    (a, b) => (stamp(b.completedAt) ?? updated(b)) - (stamp(a.completedAt) ?? updated(a)),
  );
  const compact = compactions[0];
  const before = count(compact?.beforeTokenCount),
    after = count(compact?.afterTokenCount);
  const compactAt = stamp(compact?.completedAt) ?? stamp(compact?.updatedAt);
  const measured = count(reading?.usedTokens);
  const used =
    after !== null && (measured === null || (compactAt !== null && compactAt > at))
      ? after
      : measured;
  return {
    used,
    limit,
    threshold,
    disabled,
    left: used !== null && limit ? Math.max(0, limit - used) : null,
    remaining:
      used !== null && threshold && (!limit || threshold <= limit)
        ? Math.max(0, threshold - used)
        : null,
    cacheExpiresAt: stamp(usage?.promptCacheExpiresAt),
    compact: compact ? { before, after, at: compactAt, count: compactions.length } : null,
  };
}

function agentDetails(agent: RpcMessage) {
  const workflow = object(agent.workflow);
  const tasks = list(workflow?.agents).map((task) => ({
    label: text(task.label),
    phase: text(task.phaseTitle),
    model: text(task.model),
    status: rowState(task.state),
    child: text(task.childThreadId),
    duration: count(task.durationMs),
    tools: count(task.toolCalls),
    tokens: count(task.totalTokens),
  }));
  const status =
    agent.parked && agent.status === "idle" ? "waiting" : (stateOf(agent.status) ?? "idle");
  const model = text(agent.executedModel) ?? text(agent.model);
  return {
    id: text(agent.id),
    name: text(agent.title) ?? text(workflow?.name) ?? model ?? text(agent.id),
    status,
    model,
    active: active(status) && agent.completedAt == null,
    updated: updated(agent),
    startedAt: stamp(agent.startedAt),
    completedAt: stamp(agent.completedAt),
    progress: text(agent.progress)?.slice(0, 400),
    total: tasks.length,
    tasks,
    done: tasks.filter((task) => task.status === "completed" || task.status === "failed").length,
    child: text(object(agent.remoteChild)?.threadId) ?? text(agent.childThreadId),
    environment: text(object(agent.remoteChild)?.environmentId),
  };
}

const ongoing = (row: RpcMessage) => isActiveRun(row.status) && row.completedAt == null;

// Plans can be thin records with the actual content in a local turn item. Match by
// planId before ranking, so an old mirror cannot revive a superseded plan.
function taskPlans(
  records: RpcMessage[],
  mirrors: Map<string, RpcMessage>,
  runs: RpcMessage[],
  running: boolean | null,
) {
  const byRun = new Map(runs.filter((r) => text(r.id)).map((r) => [r.id, r]));
  const candidates: RpcMessage[] = [];
  for (const record of records) {
    const id = text(record.id);
    const item = id ? mirrors.get(id) : undefined;
    if (id) mirrors.delete(id);
    if (record.status === "superseded") continue;
    const mirror = item?.type === record.kind ? item : undefined;
    candidates.push({
      ...record,
      steps: record.detailInTurnItem
        ? (mirror?.steps ?? record.steps)
        : (record.steps ?? mirror?.steps),
      explanation: record.explanation ?? mirror?.explanation,
      markdown: record.detailInTurnItem
        ? (mirror?.markdown ?? record.markdown)
        : (record.markdown ?? mirror?.markdown),
    });
  }
  for (const item of mirrors.values()) candidates.push({ ...item, kind: item.type });
  const latest = (kind: string) => {
    let best: RpcMessage | undefined;
    let ordinal = -1;
    for (const plan of candidates) {
      if (plan.kind !== kind) continue;
      const run = byRun.get(plan.runId);
      if (run?.status === "rolled_back") continue;
      const rank = count(run?.ordinal) ?? -1;
      if (rank >= ordinal) {
        best = plan;
        ordinal = rank;
      }
    }
    return best;
  };
  const todo = latest("todo_list");
  const reporter = byRun.get(todo?.reportedByRunId ?? todo?.runId);
  const moving = running !== false && (!reporter || ongoing(reporter) || !todo?.reportedByRunId);
  const steps = list(todo?.steps).flatMap((step) => {
    const label = text(step.text);
    if (!label) return [];
    const state = step.status === "running" && !moving ? "pending" : step.status;
    const status: "running" | "pending" | "completed" | "unknown" =
      state === "running" || state === "pending" || state === "completed" ? state : "unknown";
    return [{ label, status, duration: count(step.durationMs) }];
  });
  const proposal = latest("proposed_plan");
  const markdown = text(proposal?.markdown);
  return {
    steps,
    partial:
      !!todo &&
      (!Array.isArray(todo.steps) ||
        steps.length !== todo.steps.length ||
        steps.some((s) => s.status === "unknown")),
    done: steps.filter((step) => step.status === "completed").length,
    explanation: text(todo?.explanation)?.slice(0, 500),
    proposal: markdown
      ? { preview: markdown.slice(0, 4000), truncated: markdown.length > 4000 }
      : null,
  };
}

function taskActivity(
  runs: RpcMessage[],
  turn: RpcMessage | undefined,
  items: RpcMessage[],
  background: RpcMessage[],
  pending: number,
  agents: boolean,
) {
  // A later queued request must not replace the run currently executing.
  let run: RpcMessage | undefined;
  for (const row of runs) {
    if (run) {
      const order =
        Number(ongoing(row)) - Number(ongoing(run)) ||
        (count(row.ordinal) ?? 0) - (count(run.ordinal) ?? 0) ||
        updated(row) - updated(run);
      if (order < 0) continue;
    }
    run = row;
  }
  const source = run ?? turn;
  const running = source ? ongoing(source) : items.length > 0;
  const current = running
    ? items.filter((item) => {
        if (run?.id && item.runId) return item.runId === run.id;
        return !turn || !item.providerTurnId || item.providerTurnId === turn.id;
      })
    : [];
  const tools = current
    .filter((item) => toolKinds.has(String(item.type)) && item.type !== "subagent")
    .map((item) => ({
      name: text(item.toolName) ?? String(item.type),
      startedAt: stamp(item.startedAt),
    }));
  const tasks = background.map((task) => ({
    name: text(task.description) ?? text(task.taskId) ?? text(task.kind),
    attention: task.needsUserAction === true,
    child: text(task.childThreadId),
  }));
  const status = rowState(source?.status);
  function phase():
    | typeof status
    | "attention"
    | "compacting"
    | "usingTools"
    | "planning"
    | "reasoning"
    | "responding"
    | "agents"
    | "backgroundWork" {
    if (pending || tasks.some((task) => task.attention)) return "attention";
    if (current.some((item) => item.type === "compaction")) return "compacting";
    if (tools.length) return "usingTools";
    if (current.some((item) => item.type === "proposed_plan" || item.type === "todo_list"))
      return "planning";
    if (current.some((item) => item.type === "reasoning")) return "reasoning";
    if (current.some((item) => item.type === "assistant_message")) return "responding";
    if (agents) return "agents";
    if (tasks.length && !running) return "backgroundWork";
    return status;
  }
  return {
    status,
    phase: phase(),
    active: running,
    startedAt: stamp(source?.workStartedAt) ?? stamp(source?.startedAt),
    completedAt: stamp(source?.completedAt),
    tools,
    tasks,
  };
}

// Keep raw messages, prompts, inputs and results out of component state. This runs only
// for the watched projection, never once per thread in the global list or per clock tick.
export function inspectActivity(p: RpcMessage, threadId: string) {
  const thread = object(p.thread);
  if (thread?.id && thread.id !== threadId) return null;
  const turns = list(p.providerTurns).filter((r) => text(r.id));
  const local = (row: RpcMessage) => !row.threadId || row.threadId === threadId;
  const runs = list(p.runs).filter(local);
  const plans = new Map<string, RpcMessage>();
  const activeItems: RpcMessage[] = [];
  const agentItems = new Map<string, RpcMessage>();
  const providers = list(p.providerThreads).filter(
    (r) => !r.appThreadId || r.appThreadId === threadId,
  );
  const providerId =
    text(thread?.activeProviderThreadId) ??
    text(
      providers.sort(
        (a, b) =>
          (count(b.lastRunOrdinal) ?? 0) - (count(a.lastRunOrdinal) ?? 0) ||
          updated(b) - updated(a),
      )[0]?.id,
    );
  const current = turns
    .filter((r) => !r.promptDropped && (!providerId || r.providerThreadId === providerId))
    .sort(
      (a, b) =>
        Number(live(b)) - Number(live(a)) ||
        (count(b.ordinal) ?? 0) - (count(a.ordinal) ?? 0) ||
        updated(b) - updated(a),
    );
  const pid = providerId ?? text(current[0]?.providerThreadId);
  const byId = new Map(turns.map((r) => [r.id, r]));
  const recent = current.slice(0, 20);
  const inspected = new Set(recent.map((r) => r.id));
  const compactions: RpcMessage[] = [];
  const visible = { user: 0, assistant: 0, tools: 0, omitted: 0 };
  const calls = new Map<
    string,
    { name: string; startedAt: number | null; completedAt: number | null; active: boolean }[]
  >();
  const pending = new Map<
    string,
    "input" | "approval" | "secret" | "link" | "handoff" | "feedback"
  >();
  const requestTypes = {
    secret_request: "secret",
    link_request: "link",
    handoff_request: "handoff",
    feedback_request: "feedback",
  } as const;
  for (const item of projectionItems(p, threadId)) {
    const type = text(item.type);
    if (!type) continue;
    const tid = text(item.providerTurnId);
    const owner = byId.get(tid);
    if (owner?.promptDropped) continue;
    if (type === "todo_list" || type === "proposed_plan") {
      const id = text(item.planId) ?? String(item.id);
      const prior = plans.get(id);
      if (!prior || updated(prior) <= updated(item)) plans.set(id, item);
    }
    if (type === "subagent" && !item.toolNonExecutionKind) {
      const id = text(item.subagentId) ?? String(item.id);
      const previous = agentItems.get(id);
      if (!previous || updated(item) >= updated(previous)) agentItems.set(id, { ...item, id });
    }
    const itemProvider = text(item.providerThreadId) ?? text(owner?.providerThreadId);
    if (
      (toolKinds.has(type) ||
        type === "todo_list" ||
        type === "proposed_plan" ||
        type === "compaction" ||
        type === "reasoning" ||
        type === "assistant_message") &&
      live(item) &&
      !item.toolNonExecutionKind &&
      (!owner || live(owner)) &&
      (!itemProvider || !pid || itemProvider === pid)
    )
      activeItems.push(item);
    if (type === "user_message" || type === "assistant_message") {
      if (item.textOmitted) visible.omitted++;
      else if (typeof item.text === "string") {
        if (type === "user_message") visible.user += item.text.length;
        else visible.assistant += item.text.length;
      }
    } else if (toolKinds.has(type) && !item.toolNonExecutionKind) {
      if (item.outputOmitted) visible.omitted++;
      else if (typeof item.output === "string") visible.tools += item.output.length;
    }
    if (
      type === "compaction" &&
      item.status === "completed" &&
      (text(item.providerThreadId) ?? text(owner?.providerThreadId)) === pid
    )
      compactions.push(item);
    if (type === "user_input_request" || type === "approval_request") {
      if (live(item) && !item.questionAnswer)
        pending.set(
          String(item.requestId ?? item.id),
          type === "user_input_request" ? "input" : "approval",
        );
    } else if (Object.hasOwn(requestTypes, type)) {
      const kind = requestTypes[type as keyof typeof requestTypes];
      if (item[`${kind}Status`] === "pending") pending.set(String(item.id), kind);
    }
    if (!tid || !inspected.has(tid) || item.toolNonExecutionKind || !toolKinds.has(type)) continue;
    const group = calls.get(tid) ?? [];
    if (!group.length) calls.set(tid, group);
    group.push({
      name: text(item.toolName) ?? type,
      startedAt: stamp(item.startedAt),
      completedAt: stamp(item.completedAt),
      active: live(item) && !!owner && live(owner),
    });
  }
  for (const request of list(p.runtimeRequests)) {
    const id = text(request.id);
    if (!id) continue;
    if (
      request.status !== "pending" ||
      request.kind === "auth_refresh" ||
      request.kind === "dynamic_tool_call"
    )
      pending.delete(id);
    else pending.set(id, request.kind === "user_input" ? "input" : "approval");
  }
  for (const agent of list(p.subagents).filter(local)) {
    const id = text(agent.id);
    if (id) agentItems.set(id, { ...agentItems.get(id), ...agent });
  }
  const agents = Array.from(agentItems.values(), agentDetails).sort(
    (a, b) => Number(b.active) - Number(a.active) || b.updated - a.updated,
  );
  const task = taskActivity(
    runs,
    current[0],
    activeItems,
    providers.flatMap((row) =>
      list(row.pendingBackgroundTasks).filter(
        (task) => (!task.sourceThreadId || task.sourceThreadId === threadId) && text(task.taskId),
      ),
    ),
    pending.size,
    agents.some((a) => a.active),
  );
  let latest: RpcMessage | null = null;
  for (const turn of current) {
    if (pid && turn.providerThreadId !== pid) continue;
    const usage = object(turn.tokenUsage);
    if (usage && (!latest || updated(usage) > updated(latest))) latest = usage;
  }
  return {
    visible,
    context: contextDiagnostics(
      providers.find((r) => r.id === pid),
      latest,
      compactions,
    ),
    agents,
    pending: [...new Set(pending.values())],
    pendingCount: pending.size,
    queued: runs.filter((r) => r.status === "queued").length,
    task: {
      ...task,
      ...taskPlans(
        list(p.plans).filter(local),
        plans,
        runs,
        task.status === "unknown" ? null : task.active,
      ),
    },
    turns: recent.map((turn) => {
      const exact = object(turn.turnTokenUsage);
      const main = exact?.usageStatus === "unavailable" ? null : exact;
      const usage = main ?? object(turn.tokenUsage);
      const id = String(turn.id);
      return {
        id,
        ordinal: count(turn.ordinal),
        status: stateOf(turn.status) ?? ("unknown" as const),
        model:
          text(turn.model) ??
          ((Array.isArray(exact?.models) && exact.models.filter(text).join(", ")) || null),
        startedAt: stamp(turn.startedAt),
        completedAt: stamp(turn.completedAt),
        active: live(turn),
        contextUsed: count(object(turn.tokenUsage)?.usedTokens),
        input: count(usage?.inputTokens),
        output: count(usage?.outputTokens),
        cached: count(usage?.cachedInputTokens),
        written: count(main?.cacheCreationTokens),
        reasoning: count(main?.reasoningTokens) ?? count(usage?.reasoningOutputTokens),
        partial: exact?.usageStatus === "partial",
        source: main
          ? ("main" as const)
          : usage &&
              [usage.inputTokens, usage.outputTokens, usage.cachedInputTokens].some(
                (v) => count(v) !== null,
              )
            ? ("reading" as const)
            : ("missing" as const),
        calls: calls.get(id) ?? [],
      };
    }),
  };
}

export type Inspection = NonNullable<ReturnType<typeof inspectActivity>>;
type ActivityUpdate = [Inspection | null, string];
type ActivitySource = Pick<NativeData, "watchThread">;
const watches = new WeakMap<ActivitySource, Map<string, ReturnType<typeof createWatch>>>();

// The thread card, composer popover and settings inspector can coexist. Share their
// throttled read, replay only sanitized data, and release it with the last reader.
export function watchActivity(
  native: ActivitySource,
  environmentId: string,
  id: string,
  onUpdate: (...args: ActivityUpdate) => void,
  hydrate = true,
) {
  let pool = watches.get(native);
  if (!pool) watches.set(native, (pool = new Map()));
  const key = JSON.stringify([environmentId, id]);
  let watch = pool.get(key);
  if (!watch) {
    watch = createWatch(native, environmentId, id, hydrate);
    pool.set(key, watch);
  }
  const off = watch.updates.on(onUpdate);
  if (watch.latest) onUpdate(...watch.latest);
  return () => {
    off();
    if (!watch.updates.active && pool.get(key) === watch) {
      pool.delete(key);
      watch.close();
    }
  };
}

function createWatch(native: ActivitySource, environmentId: string, id: string, hydrate: boolean) {
  const updates = channel<ActivityUpdate>();
  let latest: ActivityUpdate | undefined;
  function onUpdate(...args: ActivityUpdate) {
    latest = args;
    updates.emit(...args);
  }
  let closed = false;
  const refresh = throttle((projection: RpcMessage, status: string) => {
    const inspection = inspectActivity(projection, id);
    if (inspection) onUpdate(inspection, status);
  }, 500);
  const receive: Parameters<NativeData["watchThread"]>[2] = (projection, status) => {
    if (closed) return;
    if (projection) refresh(projection, status);
    else {
      // A pending trailing delta must never turn a disconnected snapshot live again.
      refresh.cancel();
      onUpdate(null, status);
    }
  };
  const stop = hydrate
    ? native.watchThread(environmentId, id, receive)
    : native.watchThread(environmentId, id, receive, false);
  return {
    updates,
    get latest() {
      return latest;
    },
    close() {
      closed = true;
      refresh.cancel();
      stop();
    },
  };
}

export function elapsed(
  item: { startedAt: number | null; completedAt: number | null; active: boolean },
  now: number | null,
) {
  const end = item.completedAt ?? (item.active ? now : null);
  return end !== null && item.startedAt !== null && end >= item.startedAt
    ? end - item.startedAt
    : null;
}

export function toolActivity(turn: Inspection["turns"][number], now: number | null) {
  const types = new Map<
    string,
    { name: string; calls: number; active: number; timed: number; duration: number }
  >();
  for (const call of turn.calls) {
    const group = types.get(call.name) ?? {
      name: call.name,
      calls: 0,
      active: 0,
      timed: 0,
      duration: 0,
    };
    group.calls++;
    if (call.active && now !== null) group.active++;
    const ms = elapsed(call, now);
    if (ms !== null) {
      group.duration += ms;
      group.timed++;
    }
    types.set(call.name, group);
  }
  return [...types.values()].sort(
    (a, b) => b.active - a.active || b.duration - a.duration || b.calls - a.calls,
  );
}
