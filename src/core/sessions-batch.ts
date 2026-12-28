import type { NativeData } from "./native-types.ts";
import type { TpsStoreLike } from "./types.ts";
import { readSession, serializeSession, type SessionFormat, type SessionRow } from "./sessions.ts";
import { findSessionMatches, type SearchScope } from "./sessions-search.ts";

export type SessionJob =
  | { kind: "scan"; query: string; scope: SearchScope; exactCase: boolean }
  | { kind: "export"; format: SessionFormat };

export interface SessionProgress {
  done: number;
  total: number;
  partial: number;
  empty: number;
  failed: number;
}

// Keep a small amount of context even for very broad searches. Count every match,
// but never hold whole documents in the result list or rerun queries during navigation.
const PER_THREAD = 250;
const SNIPPETS = 5000;

export async function runSessionJob(
  store: TpsStoreLike,
  native: Pick<NativeData, "transcript">,
  environmentId: string,
  rows: SessionRow[],
  job: SessionJob,
  signal: AbortSignal,
  progress: (value: SessionProgress) => void,
) {
  signal.throwIfAborted();
  const candidates = new Map(rows.map((row) => [row.threadId, row]));
  const state = { done: 0, total: candidates.size, failed: 0, partial: 0, empty: 0 };
  const skipped: string[] = [];
  const results: SessionRow[] = [];
  const parts: BlobPart[] = [];
  const json = job.kind === "export" && job.format === "json";
  let budget = SNIPPETS;
  let lastYield = Date.now();
  for (const [threadId, row] of candidates) {
    signal.throwIfAborted();
    try {
      const doc = await readSession(
        store,
        native,
        environmentId,
        threadId,
        signal,
        job.kind === "scan",
      );
      signal.throwIfAborted();
      if (!doc?.messages.length) {
        state.empty++;
        skipped.push(threadId);
      } else {
        if (doc.partial) state.partial++;
        if (job.kind === "scan") {
          const { matches, count } = findSessionMatches(
            doc.messages,
            job.query,
            job.scope,
            job.exactCase,
            Math.max(1, Math.min(PER_THREAD, budget)),
          );
          if (count) {
            results.push({ ...row, title: row.title || doc.title, matches, matchCount: count });
            budget -= matches.length;
          }
        } else {
          const body = serializeSession(store, doc, job.format);
          if (!body) throw new Error("Unavailable session");
          // Encode per document so large batches never need a single joined JS string.
          const separator = parts.length ? (json ? ",\n" : "\n---\n\n") : json ? "[\n" : "";
          parts.push(new Blob([separator, body]));
        }
      }
    } catch {
      signal.throwIfAborted();
      state.failed++;
      skipped.push(threadId);
    }
    state.done++;
    progress({ ...state });
    if (Date.now() - lastYield >= 24) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYield = Date.now();
    }
  }
  signal.throwIfAborted();
  if (json && parts.length) parts.push("\n]\n");
  return { results, parts, skipped, state };
}
