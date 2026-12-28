import { LOCALE_OPTIONS } from "../src/ui/i18n.ts";
import { describe, expect, it, vi } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { runSessionJob } from "../src/core/sessions-batch.ts";
import {
  findSessionMatches,
  sessionNavigator,
  type SessionText,
} from "../src/core/sessions-search.ts";
import { messages } from "../src/ui/sessions-labels.ts";
import {
  downloadSessions,
  exportSessionMarkdown,
  filterSessions,
  installSessions,
  nativeSessionRows,
  readSession,
  readSessionMarkdown,
  searchSessions,
  serializeSession,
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

describe("session transcript search and batch export", () => {
  const rows = ["current", "archived"].map((threadId) => ({ threadId, title: threadId }));
  const scan = { kind: "scan", query: "needle", scope: "all", exactCase: false } as const;
  const signal = new AbortController().signal;

  it("finds literal Unicode, inline code, fenced snippets and commands and reports the exact line", () => {
    const entries: SessionText[] = [
      { role: "user", text: "[A]+ [a]+ 你" },
      {
        role: "assistant",
        text: "See `[a]+`\r\n~~~ts\r\nconst x = '[a]+'\r\n~~~\n```bash\necho [a]+\n```\n$ echo [a]+\nTry `git show [a]+`",
      },
      { role: "command", text: "tool [a]+" },
    ];
    const search = (scope: Parameters<typeof findSessionMatches>[2]) =>
      findSessionMatches(entries, " [a]+ ", scope, false, 100);
    expect(search("all").count).toBe(8);
    expect(search("user").matches.map((m) => m.hit)).toEqual(["[A]+", "[a]+"]);
    expect(search("assistant").count).toBe(5);
    expect(search("code").matches.map((m) => m.line)).toEqual([1, 3, 6, 8, 9, 1]);
    expect(search("command").matches.map((m) => m.line)).toEqual([6, 8, 9, 1]);
    expect(search("command").matches.at(-1)).toMatchObject({
      role: "command",
      item: 3,
      kind: "command",
      before: "tool ",
    });
    expect(findSessionMatches(entries, "[a]+", "user", true, 1).count).toBe(1);
    expect(findSessionMatches(entries, "你", "all", false, 5).matches[0].hit).toBe("你");
    expect(findSessionMatches(entries, " ", "all", false, 20).matches).toEqual([]);
    expect(findSessionMatches(entries, "x".repeat(201), "all", false, 20).matches).toEqual([]);
  });

  it("keeps ranked native snippets and navigates in both directions across filtered threads", () => {
    const { store } = setup();
    const hits = ["old", "new", "old", "other"].map((threadId, index) => ({
      threadId,
      snippet: `${index} KEY!`,
      projectId: threadId === "other" ? "b" : "a",
      title: "",
    }));
    const results = filterSessions(nativeSessionRows(store, [], "env", null, hits, "key"), "", "a");
    expect(results.map((r) => r.matchCount)).toEqual([2, 1]);
    const nav = sessionNavigator(results);
    expect(nav.shown).toBe(3);
    expect(nav.at(nav.indexOf(results[0], 0) + 1)?.match).toEqual({
      before: "2 ",
      hit: "KEY",
      after: "!",
    });
    expect(nav.at(-1)?.row.threadId).toBe("new");
    expect(nav.at(3)?.row.threadId).toBe("old");
    expect(sessionNavigator([]).at(-1)).toBeUndefined();
  });

  it("scans only visible text and explicit public command inputs and never caches native content", async () => {
    const { store, setItem } = setup();
    const command = (n: number, input: unknown, flags = {}) => {
      const wrapper = visible(n, "needle private", "command_execution");
      return { ...wrapper, item: { ...wrapper.item, input, output: "needle private", ...flags } };
    };
    const transcript = vi.fn(async () => ({
      title: "safe",
      items: [
        visible(1, "a".repeat(500000) + "needle end"),
        visible(2, "needle private", "reasoning"),
        command(3, "git show Needle"),
        command(4, { command: "needle private" }),
        command(5, "needle private", { hidden: true }),
        command(6, "needle private", { inputOmitted: true }),
        { ...command(7, "needle private"), visibility: "private" },
        command(8, ["curl -H", "Authorization:", "needle private"].join(" ")),
        command(9, "API_KEY=needle-private npm test"),
        visible(
          10,
          [
            "safe",
            "-----BEGIN " + "PRIVATE KEY-----",
            "needle private",
            "-----END " + "PRIVATE KEY-----",
          ].join("\n"),
        ),
      ],
    }));
    const result = await runSessionJob(
      store,
      { transcript },
      "env",
      rows.slice(0, 1),
      scan,
      signal,
      vi.fn(),
    );
    expect(transcript).toHaveBeenCalledWith("env", "current", signal);
    expect(result.results[0].matches).toMatchObject([
      { role: "assistant", hit: "needle", after: " end" },
      { role: "command", hit: "Needle" },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/private|a{100}/i);
    expect(result.parts).toEqual([]);
    expect(result.state.partial).toBe(1);
    expect(searchSessions(store, "")).toEqual([]);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("searches loaded local bodies without querying T3 or filtering by title, counting excess hits", async () => {
    const { store, chunk } = setup();
    chunk([snapshot("current", "needle ".repeat(600)), snapshot("archived", "another Needle")]);
    const transcript = vi.fn();
    const result = await runSessionJob(store, { transcript }, "", rows, scan, signal, vi.fn());
    expect(transcript).not.toHaveBeenCalled();
    expect(result.state.partial).toBe(2);
    expect(result.results[0].matches).toHaveLength(250);
    expect(sessionNavigator(result.results)).toMatchObject({ shown: 251, total: 601 });
    expect(result.results[1].matches?.[0].before).toBe("another ");
  });

  it("assembles one JSON array across recent and archive selections, reports skipped reads and excludes tooling", async () => {
    const { store, setItem } = setup();
    const progress = vi.fn();
    const transcript = vi.fn(async (_env: string, threadId: string) => {
      if (threadId === "error") throw new Error("private failure");
      const cmd = visible(3, "private", "command_execution");
      return {
        title: threadId,
        items:
          threadId === "blank"
            ? []
            : [
                visible(1, `${threadId} question`, "user_message"),
                visible(2, "ok\nACCESS_TOKEN=private"),
                { ...cmd, item: { ...cmd.item, input: "private", output: "private" } },
                visible(4, "private", "reasoning"),
              ],
      };
    });
    const targets = [
      rows[0],
      { threadId: "error", title: "" },
      rows[1],
      rows[0],
      { threadId: "blank", title: "" },
    ];
    const result = await runSessionJob(
      store,
      { transcript },
      "env",
      targets,
      { kind: "export", format: "json" },
      signal,
      progress,
    );
    expect(transcript.mock.calls.map(([, id]) => id)).toEqual([
      "current",
      "error",
      "archived",
      "blank",
    ]);
    expect(progress.mock.calls.map(([state]) => state.done)).toEqual([1, 2, 3, 4]);
    expect(result.state).toEqual({ done: 4, total: 4, failed: 1, partial: 0, empty: 1 });
    expect(result.skipped).toEqual(["error", "blank"]);
    const body = await new Blob(result.parts).text();
    expect(body).not.toContain("private");
    expect(JSON.parse(body)).toEqual(
      rows.map(({ threadId }) => ({
        threadId,
        title: threadId,
        partial: false,
        messages: [
          { role: "user", text: `${threadId} question` },
          { role: "assistant", text: "ok\n[•••]" },
        ],
      })),
    );
    expect(setItem).not.toHaveBeenCalled();
  });

  it("combines partial Markdown documents, marks local JSON and skips an empty download", async () => {
    const { store, chunk } = setup();
    const transcript = vi.fn();
    const job = (format: "markdown" | "json") =>
      runSessionJob(store, { transcript }, "", rows, { kind: "export", format }, signal, vi.fn());
    expect((await job("json")).parts).toEqual([]);
    chunk([snapshot("current", "first"), snapshot("archived", "second")]);
    const md = await new Blob((await job("markdown")).parts).text();
    expect(md).toContain("first\n\n---\n\n# Chat archived");
    expect(md.match(/Partial transcript/g)).toHaveLength(2);
    expect(JSON.parse(await new Blob((await job("json")).parts).text())).toMatchObject([
      { partial: true },
      { partial: true },
    ]);
    expect(transcript).not.toHaveBeenCalled();
  });

  it("cancels before further reads and ignores late replies, even after the last item", async () => {
    const { store } = setup();
    const transcript = vi.fn(async () => ({ title: "", items: [visible(1, "needle")] }));
    const controller = new AbortController();
    const pending = runSessionJob(
      store,
      { transcript },
      "env",
      rows,
      scan,
      controller.signal,
      vi.fn(),
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(transcript).toHaveBeenCalledOnce();
    for (const length of [1, 2]) {
      transcript.mockClear();
      const controller = new AbortController();
      await expect(
        runSessionJob(
          store,
          { transcript },
          "env",
          rows.slice(0, length),
          { kind: "export", format: "json" },
          controller.signal,
          () => controller.abort(),
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(transcript).toHaveBeenCalledOnce();
    }
  });

  it("sanitizes the single JSON payload and releases its download URL even when clicking fails", async () => {
    const { store, chunk } = setup();
    chunk([
      {
        kind: "snapshot",
        projection: {
          thread: { id: "new" },
          messages: [
            { id: "bad", role: "assistant", type: "reasoning", text: "private" },
            { id: "visible", role: "user", text: "test" },
          ],
        },
      },
    ]);
    const doc = await readSession(store, { transcript: vi.fn() }, "", "new", signal);
    const body = serializeSession(store, doc, "json")!;
    expect(JSON.parse(body)).toEqual({
      threadId: "new",
      title: "new",
      partial: true,
      messages: [{ role: "user", text: "test" }],
    });
    const anchor = {
      click: vi.fn(() => {
        throw new Error("no downloads");
      }),
      download: "",
    };
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal("document", { createElement: () => anchor });
    vi.useFakeTimers();
    try {
      expect(downloadSessions("../new", [body], "json")).toBe(false);
      expect(anchor.download).toBe("t3-___new.json");
      expect((create.mock.calls[0][0] as Blob).type).toBe("application/json;charset=utf-8");
      vi.runAllTimers();
      expect(revoke).toHaveBeenCalledWith("blob:test");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("includes complete labels and interpolation slots across supported locales", () => {
    expect(Object.keys(messages)).toEqual(Object.keys(LOCALE_OPTIONS));
    const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const labels of Object.values(messages))
      for (const [key, text] of Object.entries(labels)) {
        expect(text?.trim()).toBeTruthy();
        expect(slots(text)).toEqual(slots(messages.en[key as keyof typeof labels]));
      }
  });
});
