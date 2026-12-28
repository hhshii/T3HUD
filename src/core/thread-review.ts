import { isPlainObject, safeCall } from "./rpc.ts";
import { messageRole, serializeSession, visibleTranscript } from "./sessions.ts";
import { publicText } from "./sessions-search.ts";
import type { NativeThread } from "./native-types.ts";
import type { RpcMessage, StorageLike, TpsStoreLike } from "./types.ts";

export interface FileTarget {
  path: string;
  line?: number;
  column?: number;
}
export interface ReviewedFile extends FileTarget {
  diff?: string;
  operation?: string;
}
export interface ReviewedCommand {
  input: string;
  exitCode?: number;
  failed: boolean;
}
export interface CodeBlock {
  language: string;
  body: string;
}
export interface Round {
  number: number;
  id: string;
  ids: string[];
  question: string;
  answer: string;
  commands: ReviewedCommand[];
  files: ReviewedFile[];
  code: CodeBlock[];
}
const text = (value: unknown) => (typeof value === "string" ? value : "");
const safeNumber = (s?: string) => {
  const value = Number(s);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
};

// Parse only local path links. Resolve their directory against the specific thread at open time.
export function fileTarget(raw: string): FileTarget | undefined {
  let path = raw.trim();
  if (/^file:\/\/\//i.test(path)) path = path.slice(7);
  path = safeCall(() => decodeURIComponent(path)) ?? path;
  if (path.length > 4096 || /\p{Cc}/u.test(path)) return;
  const location = /(?:#L|:)(\d+)(?:(?:C|:)(\d+))?(?:-L?\d+)?$/i.exec(path);
  if (location) path = path.slice(0, location.index);
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return;
  if (!path || path.startsWith("#") || /[?#]/.test(path) || publicText(path) !== path) return;
  return { path, line: safeNumber(location?.[1]), column: safeNumber(location?.[2]) };
}

export function workspaceFile(thread: NativeThread, file: FileTarget) {
  const base = thread.worktreePath || thread.workspaceRoot;
  if (!base) return;
  const root = base.replaceAll("\\", "/").replace(/\/+$/, "");
  const value = file.path.replaceAll("\\", "/").replace(/^(\.\/)+/, "");
  if (!value || value.split("/").includes("..") || value.startsWith("//")) return;
  const absolute = /^(?:\/|[a-z]:\/)/i.test(value) ? value : root + "/" + value;
  if (!absolute.startsWith(root + "/")) return;
  return { ...file, path: base.includes("\\") ? absolute.replaceAll("/", "\\") : absolute };
}

function recordFile(files: ReviewedFile[], file: ReviewedFile) {
  const previous = files.find((f) => f.path === file.path && f.line === file.line);
  if (!previous) files.push(file);
  else if (file.diff || file.operation) {
    previous.operation = file.operation ?? previous.operation;
    if (file.diff) previous.diff = previous.diff ? previous.diff + "\n" + file.diff : file.diff;
  }
}

function extractAnswer(round: Round) {
  const code: string[] = [];
  let fence = "";
  let language = "";
  for (const line of round.answer.split(/\r?\n/)) {
    if (fence) {
      if (line.trim().startsWith(fence) && [...line.trim()].every((c) => c === fence[0])) {
        if (code.length) round.code.push({ language, body: code.join("\n") });
        fence = "";
        code.length = 0;
      } else code.push(line);
      continue;
    }
    const start = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
    if (start) {
      [, fence, language] = start;
      continue;
    }
    for (const match of line.matchAll(/\]\((?:<([^>]+)>|([^\s)]+))\)/g)) {
      const file = fileTarget(match[1] || match[2]);
      if (file) recordFile(round.files, file);
    }
  }
}

function addChange(round: Round, item: RpcMessage) {
  const changes = Array.isArray(item.changes) ? item.changes.filter(isPlainObject) : [];
  const files = changes.length ? changes : [{ path: item.fileName, operation: item.operation }];
  const patch = files.length === 1 ? publicText(text(item.diffStr)) : "";
  for (const change of files) {
    const file = fileTarget(text(change.path));
    if (!file) continue;
    const line = safeNumber(/^@@ -\d+(?:,\d+)? \+(\d+)/m.exec(patch)?.[1]);
    recordFile(round.files, {
      ...file,
      line: file.line ?? line,
      diff: patch,
      operation: text(change.operation),
    });
  }
}

export function reviewTranscript(threadId: string, items: RpcMessage[]) {
  const rounds: Round[] = [];
  const runs = new Map<string, Round>();
  const seen = new Set<string>();
  const finals = new Set<Round>();
  let latest: Round | undefined;
  for (const { row, wrapper, key } of visibleTranscript(items, threadId)) {
    if (seen.has(key) || row.toolNonExecutionKind) continue;
    seen.add(key);
    const role = messageRole(row, true);
    const messageId = text(row.messageId) || text(row.id);
    const run = text(row.runId);
    if (row.type === "user_message" && role !== "user") {
      latest = undefined;
      continue;
    }
    const omitted = wrapper.textOmitted || row.textOmitted;
    if (role === "user" && messageId) {
      latest = {
        number: rounds.length + 1,
        id: messageId,
        ids: [messageId],
        question: omitted ? "" : publicText(text(row.text)),
        answer: "",
        commands: [],
        files: [],
        code: [],
      };
      rounds.push(latest);
      if (run) runs.set(run, latest);
      continue;
    }
    if (omitted) continue;
    const round = (run && runs.get(run)) || latest;
    if (!round) continue;
    if (role === "assistant") {
      if (messageId) round.ids.push(messageId);
      if (
        row.streaming ||
        row.phase === "commentary" ||
        row.phase === "partial_answer" ||
        !text(row.text).trim()
      )
        continue;
      if (row.phase === "final_answer") finals.add(round);
      else if (finals.has(round)) continue;
      round.answer = publicText(text(row.text));
    } else if (row.type === "command_execution" && !row.inputOmitted && !wrapper.inputOmitted) {
      const input = publicText(text(row.input));
      if (!input.trim()) continue;
      const exitCode = typeof row.exitCode === "number" ? row.exitCode : undefined;
      const failed =
        row.status === "failed" ||
        row.outputIndicatesFailure === true ||
        (exitCode !== undefined && exitCode !== 0);
      round.commands.push({ input, exitCode, failed });
    } else if (row.type === "file_change") addChange(round, row);
  }
  for (const round of rounds) extractAnswer(round);
  return rounds;
}

export function handoffDetails(rounds: Round[], thread?: NativeThread) {
  const files = new Map<string, string>();
  const commands = new Map<string, ReviewedCommand>();
  for (const round of rounds) {
    for (const file of round.files) {
      const key = thread ? (workspaceFile(thread, file)?.path ?? file.path) : file.path;
      if (!files.has(key) || file.operation) files.set(key, file.path);
    }
    for (const command of round.commands) {
      // Only the last observed outcome of a repeated command describes the handoff.
      commands.delete(command.input);
      commands.set(command.input, command);
    }
  }
  return {
    files: [...files.values()],
    failed: [...commands.values()].filter((c) => c.failed).map((c) => c.input),
    answer: rounds.findLast((round) => round.answer),
  };
}

export function roundMarkdown(store: TpsStoreLike, threadId: string, title: string, round: Round) {
  return (
    serializeSession(
      store,
      {
        title: publicText(title),
        threadId,
        partial: false,
        messages: [
          { role: "user", text: round.question },
          ...(round.answer ? [{ role: "assistant" as const, text: round.answer }] : []),
        ],
      },
      "markdown",
    ) ?? ""
  );
}

export type ThreadRef = Pick<NativeThread, "environmentId" | "id">;
export type Bookmark = ThreadRef & { messageId: string; number: number; label: string };
export const bookmarkKey = "t3hud.bookmarks.v1";

export function readBookmarks(storage?: StorageLike | null): Bookmark[] {
  const raw: unknown = JSON.parse(storage?.getItem(bookmarkKey) ?? "[]");
  if (!Array.isArray(raw)) throw new Error("Invalid bookmarks");
  return raw.flatMap((item) => {
    if (!isPlainObject(item)) return [];
    const { id, environmentId, messageId, number, label } = item;
    if (
      typeof id !== "string" ||
      typeof environmentId !== "string" ||
      typeof messageId !== "string" ||
      !id ||
      !environmentId ||
      !messageId ||
      typeof number !== "number" ||
      !Number.isSafeInteger(number) ||
      number < 1 ||
      typeof label !== "string"
    )
      return [];
    return [{ id, environmentId, messageId, number, label: label.slice(0, 120) }];
  });
}
export function sameThread(a: ThreadRef, b: ThreadRef) {
  return a.id === b.id && a.environmentId === b.environmentId;
}
export function saveBookmark(
  storage: StorageLike | null | undefined,
  entry: Bookmark,
  remove = false,
) {
  if (!storage) throw new Error("Local storage unavailable");
  const list = readBookmarks(storage).filter(
    (m) => !(sameThread(m, entry) && m.messageId === entry.messageId),
  );
  if (!remove) {
    const { id, environmentId, messageId, number, label } = entry;
    list.unshift({ id, environmentId, messageId, number, label: label.trim().slice(0, 120) });
  }
  storage.setItem(bookmarkKey, JSON.stringify(list));
  return list;
}
