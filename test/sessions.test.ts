import { describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import {
  exportSessionMarkdown,
  filterSessions,
  installSessions,
  nativeSessionRows,
  readSessionMarkdown,
  searchSessions,
  sessionMarkdown,
  validHistoryQuery,
} from "../src/core/sessions.ts";
import { TpsStore } from "../src/core/tps-engine.ts";

function setup() {
  const setItem = vi.fn();
  const host = createPluginHost({
    storage: { getItem: () => null, setItem },
    windowObj: null,
    documentObj: null,
  });
  const store = new TpsStore({ storage: host.storage });
  host.registerPlugin({
    id: "sessions",
    setup(ctx) {
      ctx.onRpcOutbound(store.handleOutboundMessage.bind(store));
      ctx.onRpcInbound(store.handleInboundMessage.bind(store));
      return installSessions(ctx, store);
    },
  });
  const chunk = (values: unknown[], connection?: object) =>
    host.emitInbound(JSON.stringify({ _tag: "Chunk", requestId: "1", values }), connection);
  const subscribe = (threadId: string, connection: object) =>
    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        id: "1",
        tag: "orchestration.subscribeThread",
        payload: { threadId },
      }),
      connection,
    );
  return { host, store, setItem, chunk, subscribe };
}
const snapshot = (id: string, text: string) => ({
  kind: "snapshot",
  projection: {
    thread: { id, title: `Chat ${id}` },
    messages: [{ id: "msg", role: "assistant", text }],
  },
});
const event = (type: string, payload: unknown) => ({
  kind: "event",
  event: { type, threadId: "alpha", payload },
});

describe("session tools", () => {
  it("searches compact shell snapshots, title updates, and existing session identities without writing storage", () => {
    const { chunk, store, setItem } = setup();
    store.sessionIds.set("alpha", {
      threadId: "alpha",
      sessionId: "Native-ID",
      providerThreadId: null,
      driver: null,
      updatedAtMs: 0,
    });
    chunk([
      {
        kind: "snapshot",
        ids: ["alpha", "beta"],
        snapshot: {
          threads: [{ id: 0, title: "Long Chat" }],
          archivedThreads: [{ id: 1, title: "中文标题" }],
        },
      },
    ]);
    expect(searchSessions(store, " CHAT ")).toEqual([
      { threadId: "alpha", sessionId: "Native-ID", loaded: false, title: "Long Chat" },
    ]);
    expect(searchSessions(store, "native")[0].threadId).toBe("alpha");
    expect(searchSessions(store, "中文")[0].threadId).toBe("beta");
    chunk([{ kind: "thread.patched", threadId: "beta", patch: { title: "Renamed" } }]);
    expect(searchSessions(store, "中文")).toHaveLength(0);
    expect(searchSessions(store, "BETA")[0].title).toBe("Renamed");
    expect(exportSessionMarkdown(store, "beta")).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("exports only observed chat text, ordered, localized and deduplicated across all three projections", () => {
    const { chunk, host, store, setItem } = setup();
    chunk([
      {
        kind: "snapshot",
        ids: ["alpha", "u", "a"],
        hasMoreHistory: true,
        projection: {
          thread: { id: 0, title: "Hello\nWorld" },
          messages: [
            {
              id: 2,
              role: "assistant",
              text: "**answer**",
              createdAt: 2,
              attachments: ["private"],
            },
            { id: "sys", role: "system", text: "private" },
            { id: "bot", role: "user", createdBy: "agent", text: "private" },
          ],
          runs: [{ id: "undo", status: "rolled_back" }],
          turnItems: [
            {
              id: "item-u",
              messageId: 1,
              type: "user_message",
              text: "question",
              startedAt: 1,
              context: "private",
            },
            { id: "item-a", type: "assistant_message", messageId: 2, text: "", textOmitted: true },
            { id: "tool", type: "command_execution", text: "private" },
            { id: "r", type: "reasoning", text: "private" },
            { id: "old", type: "user_message", runId: "undo", text: "private" },
          ],
          visibleTurnItems: [
            {
              item: {
                id: "item-u",
                messageId: 1,
                type: "user_message",
                text: "question",
                threadId: 0,
              },
            },
            { item: { id: "other", type: "user_message", threadId: "beta", text: "private" } },
            { item: { id: "end", type: "assistant_message", text: "More", startedAt: 3 } },
          ],
        },
      },
    ]);
    expect(sessionMarkdown(store)).toBe(
      "# Hello World\n\n> Partial transcript. Only loaded user and assistant text is included.\n\n## User\n\nquestion\n\n## Assistant\n\n**answer**\n\n## Assistant\n\nMore\n",
    );
    expect(setItem).not.toHaveBeenCalled();
    host.setLocalePreference("zh-TW");
    expect(sessionMarkdown(store)).toContain("## 使用者");
    host.setEnabled("sessions", false);
    expect(sessionMarkdown(store)).toBeNull();
  });

  it("routes deltas to known assistant messages per connection only, ignoring tools, gaps and replays", () => {
    const { host, chunk, store, subscribe } = setup();
    const a = {},
      b = {};
    subscribe("alpha", a);
    subscribe("beta", b);
    chunk([snapshot("alpha", "one")], a);
    chunk([snapshot("beta", "two")], b);
    const delta = { kind: "text-delta", target: "message", id: "msg", offset: 3, chunk: "!" };
    chunk([delta, delta, { ...delta, offset: 11, chunk: "private" }], a);
    chunk(
      [
        { ...delta, target: "plan" },
        { ...delta, target: "turn-item" },
      ],
      b,
    );
    expect(sessionMarkdown(store, "alpha")).toContain("one!\n");
    expect(sessionMarkdown(store, "beta")).toContain("two\n");
    host.emitOutbound(JSON.stringify({ _tag: "Interrupt", requestId: "1" }), b);
    chunk([delta], b);
    expect(sessionMarkdown(store, "beta")).toContain("two\n");
  });

  it("applies message-only updates, mirrored items, rollbacks and replacement snapshots", () => {
    const { chunk, store } = setup();
    chunk([event("message.updated", { id: "m", role: "assistant", text: "Hi", runId: "a" })]);
    chunk([
      event("turn-item.updated", {
        id: "i",
        messageId: "m",
        type: "assistant_message",
        textOmitted: true,
      }),
    ]);
    chunk([
      {
        kind: "text-delta",
        threadId: "alpha",
        target: "turn-item",
        id: "i",
        offset: 2,
        chunk: "!",
      },
    ]);
    expect(sessionMarkdown(store, "alpha")).toContain("Hi!");
    chunk([event("run.updated", { id: "a", status: "rolled_back" })]);
    expect(sessionMarkdown(store, "alpha")).toBeNull();
    chunk([snapshot("alpha", "First"), snapshot("alpha", "Second")]);
    expect(sessionMarkdown(store, "alpha")).not.toContain("First");
    chunk([event("thread.deleted", { id: "alpha" })]);
    expect(sessionMarkdown(store, "alpha")).toBeNull();
  });

  it("downloads a Markdown Blob for the selected thread and releases its object URL", async () => {
    const { chunk, store } = setup();
    chunk([snapshot("alpha", "current"), snapshot("../selected", "chosen")]);
    const anchor = { click: vi.fn(), href: "", download: "" };
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal("document", { createElement: () => anchor });
    vi.useFakeTimers();
    try {
      expect(exportSessionMarkdown(store, "../selected")).toBe(true);
      expect(anchor.download).toBe("t3-___selected.md");
      expect(anchor.href).toBe("blob:local");
      expect(anchor.click).toHaveBeenCalledOnce();
      const blob = create.mock.calls[0][0] as Blob;
      expect(await blob.text()).toBe(sessionMarkdown(store, "../selected"));
      vi.runAllTimers();
      expect(revoke).toHaveBeenCalledWith("blob:local");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("limits transcript size and evicts old text without losing searchable titles", () => {
    const { chunk, store } = setup();
    chunk([snapshot("alpha", "x".repeat(500_000))]);
    expect(sessionMarkdown(store, "alpha")!.length).toBeLessThan(400_000);
    for (let i = 0; i < 12; i++) chunk([snapshot(`new-${i}`, "Loaded")]);
    expect(sessionMarkdown(store, "alpha")).toBeNull();
    expect(searchSessions(store, "Chat alpha")[0].loaded).toBe(false);
    expect(searchSessions(store, "", "new-4")[0].threadId).toBe("new-4");
  });
});

const shellThread = (
  id: string,
  projectId: string,
  updatedAt: number,
  environmentId = "local",
) => ({
  id,
  projectId,
  updatedAt,
  environmentId,
  title: `Session ${id}`,
  project: `Project ${projectId}`,
  model: "model",
  provider: "provider",
  startedAt: null,
  status: "idle",
  busy: false,
  attention: false,
  archived: false,
  activeAgents: 0,
  backgroundTasks: 0,
});
const visible = (
  position: number,
  text: string,
  type = "assistant_message",
  sourceThreadId = "new",
) => ({
  position,
  visibility: sourceThreadId === "new" ? "local" : "inherited",
  sourceThreadId,
  sourceItemId: `item-${position}`,
  item: { id: `item-${position}`, threadId: sourceThreadId, type, text },
});

describe("native Sessions", () => {
  it("scopes metadata to one environment, prioritizes the current thread and filters by project and provider ID", () => {
    const { store, setItem } = setup();
    store.sessionIds.set("a", {
      threadId: "a",
      sessionId: "Native-123",
      providerThreadId: null,
      driver: null,
      updatedAtMs: 1,
    });
    const rows = nativeSessionRows(
      store,
      [
        shellThread("b", "1", 2),
        shellThread("a", "1", 1),
        shellThread("c", "2", 3),
        shellThread("x", "3", 5, "remote"),
      ],
      "local",
      "a",
    );
    expect(rows.map((r) => r.threadId)).toEqual(["a", "c", "b"]);
    expect(filterSessions(rows, " native-123 ", "1")).toEqual([rows[0]]);
    expect(filterSessions(rows, "Session C", "1")).toEqual([]);
    expect(filterSessions(rows, "project 2", "")).toEqual([rows[1]]);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("preserves ranked search hits outside the shell and avoids duplicate rows and ambiguous IDs", () => {
    const { store } = setup();
    store.sessionIds.set("a", {
      threadId: "a",
      sessionId: "ambiguous",
      providerThreadId: null,
      driver: null,
      updatedAtMs: 1,
    });
    const rows = nativeSessionRows(
      store,
      [shellThread("a", "1", 1), shellThread("a", "2", 2, "remote")],
      "local",
      "a",
      [
        { threadId: "old", title: "Older", projectId: "1", snippet: "body" },
        { threadId: "a", title: "", projectId: "1", snippet: "second" },
        { threadId: "old", title: "Older", projectId: "1", snippet: "duplicate" },
      ],
    );
    expect(rows).toMatchObject([
      { threadId: "old", project: "Project 1", snippet: "body" },
      { threadId: "a", title: "Session a", snippet: "second" },
    ]);
    expect(rows[1].sessionId).toBeUndefined();
    expect(nativeSessionRows(store, [shellThread("a", "1", 1)], "local", "a", [])).toEqual([]);
  });

  it("validates trimmed message search boundaries", () => {
    expect(["", " a ", " 中文 ", "x".repeat(200), "x".repeat(201)].map(validHistoryQuery)).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
  });

  it("exports only visible user and assistant text from an unopened thread in timeline order", async () => {
    const { store, setItem } = setup();
    const inherited = visible(1, "question", "user_message", "parent");
    const secret = visible(4, "private", "user_message");
    const transcript = vi.fn(async () => ({
      title: " #Title\nFoo",
      items: [
        visible(3, "answer"),
        { ...inherited, item: { ...inherited.item, attachments: ["private"], context: "private" } },
        inherited,
        { ...visible(2, "another", "user_message"), sourceItemId: inherited.sourceItemId },
        { ...secret, visibility: "synthetic" },
        { ...secret, visibility: "private" },
        visible(5, "private", "command_execution"),
        visible(6, "private", "reasoning"),
        ...[
          { createdBy: "agent" },
          { createdBy: "system" },
          { private: true },
          { hidden: true },
          { notification: true },
          { workflowScript: true },
          { idleCompaction: true },
          { delegatedCompletion: {} },
          { visibility: "private" },
        ].map((flags) => ({ ...secret, item: { ...secret.item, ...flags } })),
      ],
    }));
    const { signal } = new AbortController();
    const text = await readSessionMarkdown(store, { transcript }, "remote", "new", signal);
    expect(transcript).toHaveBeenCalledWith("remote", "new", signal);
    expect(text).toBe(
      "# \\#Title Foo\n\n## User\n\nquestion\n\n## User\n\nanother\n\n## Assistant\n\nanswer\n",
    );
    expect(sessionMarkdown(store, "new")).toBeNull();
    expect(searchSessions(store, "")).toEqual([]);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("retains long bodies and all messages beyond cache limits without replacing partial text", async () => {
    const { store, chunk, host } = setup();
    chunk([snapshot("new", "partial cache")]);
    host.setLocalePreference("ja");
    const body = "a".repeat(500_000) + "end";
    const items = [
      visible(0, body, "user_message"),
      ...Array.from({ length: 520 }, (_, i) => visible(i + 1, `answer-${i}`)),
    ];
    const text = await readSessionMarkdown(
      store,
      { transcript: async () => ({ title: "", items }) },
      "local",
      "new",
      new AbortController().signal,
    );
    expect(text?.startsWith(`# new\n\n## ユーザー\n\n${body}\n\n`)).toBe(true);
    expect(text?.match(/## アシスタント/g)).toHaveLength(520);
    expect(text?.endsWith("answer-519\n")).toBe(true);
    expect(sessionMarkdown(store, "new")).toContain("partial cache");
  });

  it("marks omitted native bodies and ignores private cache wrappers in snapshots and events", async () => {
    const { store, chunk } = setup();
    const missing = visible(2, "omitted");
    const transcript = async () => ({
      title: "Partial",
      items: [visible(1, "shown"), { ...missing, item: { ...missing.item, textOmitted: true } }],
    });
    const text = await readSessionMarkdown(
      store,
      { transcript },
      "local",
      "new",
      new AbortController().signal,
    );
    expect(text).toContain("> Partial transcript.");
    expect(text).not.toContain("omitted");
    const hidden = { ...visible(3, "private", "user_message", "alpha"), visibility: "private" };
    chunk([
      { kind: "snapshot", projection: { thread: { id: "alpha" }, visibleTurnItems: [hidden] } },
      event("turn-item.updated", { ...hidden, visibility: "synthetic" }),
    ]);
    expect(sessionMarkdown(store, "alpha")).toBeNull();
  });

  it("ignores late transcript replies and never falls back to cached text on failure", async () => {
    const { store, chunk } = setup();
    chunk([snapshot("new", "cached")]);
    const controller = new AbortController();
    const transcript = vi.fn(async () => ({ title: "new", items: [visible(1, "late")] }));
    const read = () =>
      readSessionMarkdown(store, { transcript }, "local", "new", controller.signal);
    const pending = read();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(read()).rejects.toMatchObject({ name: "AbortError" });
    expect(transcript).toHaveBeenCalledOnce();
    await expect(
      readSessionMarkdown(
        store,
        { transcript: async () => ({ title: "new", items: [] }) },
        "local",
        "new",
        new AbortController().signal,
      ),
    ).resolves.toBeNull();
    await expect(
      readSessionMarkdown(
        store,
        {
          transcript: async () => {
            throw new Error("offline");
          },
        },
        "local",
        "new",
        new AbortController().signal,
      ),
    ).rejects.toThrow("offline");
  });
});
