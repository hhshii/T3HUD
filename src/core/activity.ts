import { channel, isPlainObject, rpcValues, threadRequest } from "./rpc.ts";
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
const time = (value: unknown) =>
  typeof value === "number" ? value : Date.parse(text(value) ?? "");
type Agent = { id: string; name: string; status: ActivityState; updated: number };
class Activity {
  subscriptions = new Map<string, number>();
  agents = new Map<string, Map<string, Agent>>();
  changes = channel<[]>();

  agent(thread: string, row: RpcMessage) {
    const id = text(row.id);
    const status = row.parked === true && row.status === "idle" ? "waiting" : stateOf(row.status);
    if (!id || !status || (row.threadId && row.threadId !== thread)) return;
    let agents = this.agents.get(thread);
    if (!agents) this.agents.set(thread, (agents = new Map()));
    const updated = time(row.updatedAt) || 0;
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
  const connections = new WeakMap<object, Map<string, string>>();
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
    if (!messages) return;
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
  return () => {
    offIn();
    offOut();
    offClose();
    monitors.delete(store);
  };
}

export function subscribeActivity(store: TpsStoreLike, listener: () => void) {
  const offStore = store.subscribe(listener);
  const offMonitor = monitors.get(store)?.changes.on(listener);
  return () => {
    offStore();
    offMonitor?.();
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
    const busy = subscribed && (thread.active.size > 0 || activeAgents > 0);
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
