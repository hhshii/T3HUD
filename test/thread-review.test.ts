import { describe, expect, it } from "vite-plus/test";
import { shellThreads } from "../src/core/native.ts";
import {
  fileTarget,
  handoffDetails,
  readBookmarks,
  reviewTranscript,
  saveBookmark,
  workspaceFile,
} from "../src/core/thread-review.ts";
import type { RpcMessage } from "../src/core/types.ts";

const fixture = shellThreads("local", {
  projects: [{ id: "project", workspaceRoot: "/projects/sample" }],
  threads: [{ id: "thread", projectId: "project" }],
})[0];

function entry(position: number, type: string, fields: RpcMessage = {}) {
  const id = "item-" + position;
  return {
    sourceThreadId: "thread",
    sourceItemId: id,
    position,
    visibility: "local",
    item: { id, type, messageId: "message-" + position, runId: "one", ...fields },
  };
}

describe("thread navigator", () => {
  it("keeps interleaved answers with the right question and drops progress, hidden text and tool output", () => {
    const rows = [
      entry(1, "user_message", { text: "Review" }),
      entry(2, "assistant_message", { phase: "commentary", text: "private progress" }),
      entry(3, "user_message", { text: "Follow-up", runId: "two" }),
      entry(4, "assistant_message", { phase: "final_answer", text: "First answer" }),
      entry(5, "assistant_message", { text: "extra message" }),
      entry(6, "command_execution", { input: "npm test", output: "private output", exitCode: 1 }),
      entry(7, "assistant_message", { runId: "two", streaming: true, text: "private unfinished" }),
      entry(8, "reasoning", { text: "private thinking" }),
      entry(9, "user_message", { text: "private request", hidden: true }),
      entry(10, "command_execution", { input: "private command", inputOmitted: true }),
      entry(11, "file_change", { fileName: "private name", toolNonExecutionKind: "example" }),
      entry(12, "command_execution", { input: "private command", private: true }),
      entry(13, "assistant_message", { text: "private answer", textOmitted: true }),
    ];
    const turns = reviewTranscript("thread", [...rows.toReversed(), rows[5]]);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({
      id: "message-1",
      number: 1,
      question: "Review",
      answer: "First answer",
      commands: [{ input: "npm test", failed: true, exitCode: 1 }],
    });
    expect(turns[1]).toMatchObject({ id: "message-3", answer: "", commands: [] });
    expect(JSON.stringify(turns)).not.toContain("private");
  });
  it("extracts fenced code, file references and patch lines while keeping sensitive content out of copies", () => {
    const answer = [
      "Use [main](<src/Main%20View.ts:21:3>) and [link](https://example.org).",
      "````ts",
      "const a = 4;",
      "```",
      "````",
      "~~~sh",
      "npm run build",
      "~~~",
      "API_KEY=hidden-token",
    ].join("\n");
    const [turn] = reviewTranscript("thread", [
      entry(1, "user_message", { text: "Find it" }),
      entry(2, "file_change", {
        fileName: "main.ts",
        operation: "edit",
        diffStr: "@@ -3,2 +9,1 @@\n+const n=1\n+api_key=hidden-token",
      }),
      entry(3, "command_execution", {
        input: "REPO_TOKEN=hidden-token npm run test",
        status: "failed",
      }),
      entry(4, "assistant_message", { text: answer }),
    ]);
    expect(turn.code).toEqual([
      { language: "ts", body: "const a = 4;\n```" },
      { language: "sh", body: "npm run build" },
    ]);
    expect(turn.files).toMatchObject([
      { path: "main.ts", line: 9, operation: "edit" },
      { path: "src/Main View.ts", line: 21, column: 3 },
    ]);
    expect(JSON.stringify(turn)).not.toContain("hidden-token");
  });
  it("includes file moves and deduplicates paths and recovered checks across handoff turns", () => {
    const rounds = reviewTranscript("thread", [
      entry(1, "user_message", { text: "Move" }),
      entry(2, "file_change", {
        fileName: "2 files",
        changes: [
          { path: "new.ts", operation: "move" },
          { path: "test.ts", operation: "edit" },
        ],
      }),
      entry(3, "command_execution", { input: "npm test", exitCode: 1 }),
      entry(4, "assistant_message", { text: "[file](/projects/sample/new.ts:42)" }),
      entry(5, "user_message", { text: "Retry" }),
      entry(6, "command_execution", { input: "npm test", exitCode: 0 }),
      entry(7, "command_execution", { input: "npm run lint", outputIndicatesFailure: true }),
    ]);
    const details = handoffDetails(rounds, fixture);
    expect(details.files).toEqual(["new.ts", "test.ts"]);
    expect(details.answer?.number).toBe(1);
    expect(details.failed).toEqual(["npm run lint"]);
    expect(handoffDetails(rounds.slice(0, 1)).failed).toEqual(["npm test"]);
  });
  it("resolves exact file links in the active worktree and rejects outside paths and URL schemes", () => {
    const worktree = { ...fixture, worktreePath: "/trees/app" };
    expect(workspaceFile(worktree, fileTarget("demo.ts:2")!)).toMatchObject({
      path: "/trees/app/demo.ts",
      line: 2,
    });
    expect(workspaceFile(worktree, fileTarget("file:///trees/app/src/a.ts#L8C2")!)).toMatchObject({
      path: "/trees/app/src/a.ts",
      line: 8,
      column: 2,
    });
    for (const value of [
      "https://example.org",
      "javascript:alert(1)",
      "//host/file",
      "a%00b",
      "%0Afile",
    ])
      expect(fileTarget(value)).toBeUndefined();
    for (const value of [
      "/projects/sample/a",
      "/trees/app-2/a",
      "../a",
      "%2e%2e/secret",
      "..\\file.ts",
    ])
      expect(workspaceFile(worktree, fileTarget(value)!)).toBeUndefined();
  });
  it("remembers only scoped identifiers, the ordinal and the user's label", () => {
    let value: string | null = null;
    const store = {
      getItem: () => value,
      setItem: (_key: string, next: string) => {
        value = next;
      },
    };
    const mark = {
      id: "thread",
      environmentId: "local",
      number: 8,
      messageId: "m",
      label: "Test",
      question: "hidden text",
      answer: "hidden text",
    };
    saveBookmark(store, mark);
    saveBookmark(store, { ...mark, environmentId: "remote" });
    saveBookmark(store, { ...mark, label: "Renamed" });
    expect(readBookmarks(store).map((e) => e.label)).toEqual(["Renamed", "Test"]);
    expect(value).not.toContain("hidden text");
    expect(saveBookmark(store, mark, true)).toMatchObject([{ environmentId: "remote" }]);
    expect(() => saveBookmark(null, mark)).toThrow();
  });
});
