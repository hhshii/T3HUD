import { describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import {
  exportSessionMarkdown,
  installSessions,
  searchSessions,
  sessionMarkdown,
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
