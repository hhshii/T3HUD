import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NativeThread } from "../core/native-types.ts";
import { readSessionId } from "../core/native.ts";
import { runSessionJob, type SessionJob, type SessionProgress } from "../core/sessions-batch.ts";
import { sessionNavigator, type SearchScope, type SessionMatch } from "../core/sessions-search.ts";
import {
  downloadSessions,
  filterSessions,
  nativeSessionRows,
  onSessionsChange,
  readSession,
  searchSessions,
  serializeSession,
  type SessionFormat,
  validHistoryQuery,
  type SessionRow,
} from "../core/sessions.ts";
import type { Hud } from "./App.tsx";
import { messages, type Translate } from "./sessions-labels.ts";
import { copyTextToClipboard } from "./SessionContextMenu.tsx";
import { throttle } from "./throttle.ts";
import "./sessions.css";

type Mode = "recent" | "archived";
const PAGE = 40;
const PREVIEW = 12000;

export function SessionTools(hud: Hud) {
  const { host, native, store } = hud;
  const t = useMemo(() => host.createTranslator(messages), [host]);
  const [source, setSource] = useState<string>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const update = throttle(() => refresh((n) => n + 1), 300);
    const off = onSessionsChange(store, update);
    const thread = host.host.onThreadChange(update);
    const unsubscribe = native.subscribe(update);
    update();
    return () => {
      unsubscribe();
      off?.();
      thread();
      update.cancel();
    };
  }, [host, store, native]);
  const environments = native.ready ? native.environments.filter((e) => e.connected) : [];
  const active = native.threads.find(
    (thread) => thread.id === (hud.focusThreadId ?? host.getActiveThreadId()),
  );
  const environmentId =
    source === undefined
      ? (environments.find((env) => env.id === active?.environmentId)?.id ??
        environments[0]?.id ??
        "")
      : (environments.find((e) => e.id === source)?.id ?? "");
  return (
    <section class="t3p-sessions" aria-label={t("title")}>
      <header>
        <strong>{t("title")}</strong>
        {environments.length > 0 ? (
          <select
            aria-label={t("source")}
            value={environmentId}
            onChange={(e) => setSource(e.currentTarget.value)}
          >
            {environments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label || e.id}
              </option>
            ))}
            <option value="">{t("cache")}</option>
          </select>
        ) : (
          <span>{t("cache")}</span>
        )}
      </header>
      <SessionBrowser
        key={environmentId}
        hud={hud}
        t={t}
        environmentId={environmentId}
        revision={revision}
      />
    </section>
  );
}

interface Props {
  hud: Hud;
  t: Translate;
  environmentId: string;
}

function Snippet({ match }: { match: SessionMatch }) {
  return (
    <>
      {match.before}
      {match.hit && <mark>{match.hit}</mark>}
      {match.after}
    </>
  );
}

function SessionBrowser({ hud, t, environmentId, revision }: Props & { revision: number }) {
  const { host, native, store } = hud;
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [mode, setMode] = useState<Mode>("recent");
  const [archives, setArchives] = useState<NativeThread[]>([]);
  const [hits, setHits] = useState<SessionRow[]>();
  const [scope, setScope] = useState<SearchScope>("all");
  const [exactCase, setExactCase] = useState(false);
  const [selected, setSelected] = useState("");
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [checked, setChecked] = useState(new Map<string, SessionRow>());
  const [format, setFormat] = useState<SessionFormat>("markdown");
  const [progress, setProgress] = useState<SessionProgress>();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [status, setStatus] = useState<
    "cancelled" | "downloaded" | "downloadError" | "noText" | "limit"
  >();
  const [failed, setFailed] = useState<"archives" | "search" | "job">();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const activeRow = useRef<HTMLLabelElement>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const current = hud.focusThreadId ?? host.getActiveThreadId() ?? store.activeThreadId;
  const locale = host.getLocale();
  const date = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );
  const rows = useMemo<SessionRow[]>(() => {
    if (!environmentId) return searchSessions(store, "", current);
    const threads =
      mode === "archived"
        ? [...archives, ...native.threads.filter((t) => t.environmentId !== environmentId)]
        : native.threads.filter((t) => !t.archived || t.environmentId !== environmentId);
    return nativeSessionRows(store, threads, environmentId, current);
  }, [store, native, current, revision, environmentId, mode, archives]);
  const projects = useMemo(() => {
    const names = new Map<string, string>();
    for (const thread of native.threads) {
      if (thread.environmentId === environmentId && thread.projectId)
        names.set(thread.projectId, thread.project || thread.projectId);
    }
    for (const row of [...rows, ...(hits ?? [])])
      if (row.projectId)
        names.set(row.projectId, row.project || names.get(row.projectId) || row.projectId);
    if (project && !names.has(project)) names.set(project, project);
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [native, environmentId, project, rows, hits]);
  const available = (row: SessionRow) => !!environmentId || !!row.loaded;
  const results = useMemo(
    () => filterSessions(hits ?? rows, hits ? "" : query, project),
    [rows, hits, query, project],
  );
  const selectable = results.filter(available);
  const candidates = checked.size
    ? [...checked.values()]
    : filterSessions(rows, "", project).filter(available);
  const target = results.find((r) => r.threadId === selected) ?? results[0];
  const matches = useMemo(() => sessionNavigator(results), [results]);
  const matchIndex = matches.indexOf(target, offset);
  const valid = validHistoryQuery(query);
  const canScan = query.trim().length > 0 && query.trim().length <= 200;
  const listKey = JSON.stringify([mode, query, project, !!hits]);
  useLayoutEffect(() => {
    if (selected && hits) {
      const row = activeRow.current;
      const list = row?.closest(".t3p-session-list");
      if (!row || !list) return;
      const box = row.getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (box.top < bounds.top) list.scrollTop += box.top - bounds.top;
      else if (box.bottom > bounds.bottom) list.scrollTop += box.bottom - bounds.bottom;
    }
  }, [selected, hits]);

  function focus(threadId = "", index = 0) {
    setSelected(threadId);
    setOffset(index);
  }
  function step(delta: number) {
    const next = matches.at(matchIndex + delta);
    if (!next) return;
    setLimit(Math.max(limit, next.rowIndex + 1));
    focus(next.row.threadId, next.index);
  }
  function clearFeedback() {
    setStatus(undefined);
    setProgress(undefined);
    setSkipped([]);
    setFailed(undefined);
  }
  function resetList() {
    clearFeedback();
    setHits(undefined);
    focus();
    setLimit(PAGE);
  }
  function toggle(rows: SessionRow[], add: boolean) {
    const next = new Map(checked);
    for (const row of rows) {
      // Batch selection survives tab changes but never retains prior search snippets.
      if (add)
        next.set(row.threadId, {
          threadId: row.threadId,
          title: row.title,
          projectId: row.projectId,
          project: row.project,
          model: row.model,
          updatedAt: row.updatedAt,
          loaded: row.loaded,
        });
      else next.delete(row.threadId);
    }
    setChecked(next);
  }
  function cancel() {
    request.current?.abort();
    request.current = null;
    setStatus("cancelled");
    setBusy(false);
  }
  async function run(action: "archives" | "search" | SessionJob) {
    if (request.current) return;
    if (typeof action === "string" || action.kind === "scan") resetList();
    else clearFeedback();
    setBusy(true);
    request.current = new AbortController();
    const { signal } = request.current;
    try {
      if (action === "archives") {
        const threads = await native.archives(environmentId, signal);
        if (!signal.aborted) {
          setArchives(threads);
          setMode("archived");
        }
      } else if (action === "search") {
        const found = await native.search(environmentId, query.trim(), signal);
        if (!signal.aborted) {
          setHits(
            nativeSessionRows(
              store,
              [...native.threads, ...archives],
              environmentId,
              current,
              found,
              query,
            ),
          );
          if (found.length >= 50) setStatus("limit");
        }
      } else {
        setProgress({ done: 0, total: candidates.length, failed: 0, partial: 0, empty: 0 });
        const result = await runSessionJob(
          store,
          native,
          environmentId,
          candidates,
          action,
          signal,
          setProgress,
        );
        if (signal.aborted) return;
        setSkipped(result.skipped);
        if (action.kind === "scan") {
          if (checked.size) setProject("");
          setHits(result.results);
        } else if (!result.parts.length) setStatus("noText");
        else
          setStatus(
            downloadSessions("sessions", result.parts, action.format)
              ? "downloaded"
              : "downloadError",
          );
      }
    } catch {
      if (!signal.aborted) setFailed(typeof action === "string" ? action : "job");
    } finally {
      if (!signal.aborted) {
        setBusy(false);
        request.current = null;
      }
    }
  }
  function scan() {
    if (canScan && candidates.length && !busy) void run({ kind: "scan", query, scope, exactCase });
  }

  return (
    <>
      {environmentId && (
        <div class="t3p-session-toolbar">
          {(["recent", "archived"] as const).map((key) => (
            <button
              key={key}
              type="button"
              disabled={busy}
              aria-pressed={mode === key && !hits}
              onClick={() => {
                resetList();
                setQuery("");
                if (key === "archived") void run("archives");
                else setMode(key);
              }}
            >
              {t(key)}
            </button>
          ))}
          {projects.length > 0 && (
            <select
              disabled={busy}
              value={project}
              aria-label={t("project")}
              onChange={(e) => {
                setProject(e.currentTarget.value);
                focus();
                setLimit(PAGE);
              }}
            >
              <option value="">{t("project")}</option>
              {projects.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      <form
        class="t3p-session-toolbar"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (environmentId && scope === "all" && !exactCase) {
            if (valid && !busy) void run("search");
          } else scan();
        }}
      >
        <input
          type="search"
          aria-label={t("search")}
          autoComplete="off"
          placeholder={t("search")}
          value={query}
          disabled={busy}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            resetList();
          }}
        />
        {environmentId && (
          <button
            type="button"
            title={t("range")}
            disabled={!valid || busy || scope !== "all" || exactCase}
            onClick={() => run("search")}
          >
            {t("history")}
          </button>
        )}
        {hits && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setQuery("");
              resetList();
            }}
          >
            {t("reset")}
          </button>
        )}
      </form>
      {query.trim() && (
        <>
          <div class="t3p-session-toolbar t3p-session-scan">
            <select
              disabled={busy}
              aria-label={t("scope")}
              value={scope}
              onChange={(e) => {
                setScope(e.currentTarget.value as SearchScope);
                resetList();
              }}
            >
              {(["all", "user", "assistant", "code", "command"] as const).map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={exactCase}
                onChange={(e) => {
                  setExactCase(e.currentTarget.checked);
                  resetList();
                }}
              />
              {t("exactCase")}
            </label>
            <button type="button" disabled={busy || !canScan || !candidates.length} onClick={scan}>
              {t(checked.size ? "scanSelected" : "scan", { n: candidates.length })}
            </button>
          </div>
          <p>{!canScan ? t("scanRange") : environmentId ? t("scanHelp") : t("partial")}</p>
        </>
      )}
      {(selectable.length > 0 || checked.size > 0) && (
        <div class="t3p-session-toolbar t3p-session-selection">
          {selectable.length > 0 && (
            <button
              type="button"
              disabled={busy || selectable.every((r) => checked.has(r.threadId))}
              onClick={() => toggle(selectable, true)}
            >
              {t("selectAll", { n: selectable.length })}
            </button>
          )}
          {checked.size > 0 && (
            <>
              <details class="t3p-session-checked">
                <summary>{t("selected", { n: checked.size })}</summary>
                <div>
                  {[...checked.values()].map((row) => (
                    <label key={row.threadId} title={row.threadId}>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked
                        onChange={() => toggle([row], false)}
                      />
                      <span dir="auto">{row.title || row.threadId}</span>
                    </label>
                  ))}
                </div>
              </details>
              <button type="button" disabled={busy} onClick={() => setChecked(new Map())}>
                {t("clear")}
              </button>
              <select
                aria-label={t("format")}
                disabled={busy}
                value={format}
                onChange={(e) => setFormat(e.currentTarget.value as SessionFormat)}
              >
                <option value="markdown">Markdown</option>
                <option value="json">JSON</option>
              </select>
              <button type="button" disabled={busy} onClick={() => run({ kind: "export", format })}>
                {t("batch")}
              </button>
              <p>{t("disclosure")}</p>
            </>
          )}
        </div>
      )}
      {(busy || progress || status) && (
        <div class="t3p-session-toolbar" role="status">
          {progress ? (
            <>
              <progress aria-label={t("loading")} value={progress.done} max={progress.total} />
              {progress.done} / {progress.total}
              {progress.failed > 0 && <span>{t("failed", { n: progress.failed })}</span>}
              {progress.empty > 0 && <span>{t("emptyCount", { n: progress.empty })}</span>}
              {progress.partial > 0 && <span>{t("partialCount", { n: progress.partial })}</span>}
            </>
          ) : (
            busy && t("loading")
          )}
          {busy && (
            <button type="button" onClick={cancel}>
              {t("cancel")}
            </button>
          )}
          {status && <span>{t(status)}</span>}
        </div>
      )}
      {skipped.length > 0 && (
        <details>
          <summary>
            {t("skipped")} ({skipped.length})
          </summary>
          <p>{skipped.join(" · ")}</p>
        </details>
      )}
      {failed && (
        <div class="t3p-session-toolbar" role="alert">
          {t(failed === "job" ? "readError" : "listError")}
          {failed !== "job" && (
            <button type="button" onClick={() => run(failed)}>
              {t("retry")}
            </button>
          )}
        </div>
      )}
      {matches.shown > 0 && (
        <div class="t3p-session-toolbar t3p-session-nav">
          <strong>{t("matches")}</strong>
          <button type="button" disabled={matches.shown < 2} onClick={() => step(-1)}>
            {t("previous")}
          </button>
          <span aria-live="polite">
            {matchIndex + 1} / {matches.shown}
          </span>
          <button type="button" disabled={matches.shown < 2} onClick={() => step(1)}>
            {t("next")}
          </button>
          {matches.total > matches.shown && (
            <p>{t("capped", { shown: matches.shown, n: matches.total })}</p>
          )}
        </div>
      )}
      {!target ? (
        !busy && !failed && <p role="status">{t(query.trim() || project ? "none" : "empty")}</p>
      ) : (
        <div class="t3p-session-body">
          <div class="t3p-session-list" key={listKey} role="group" aria-label={t("title")}>
            {results.slice(0, limit).map((row) => {
              const match = row.matches?.[row === target ? offset : 0];
              return (
                <div key={row.threadId} class="t3p-session-row">
                  <input
                    type="checkbox"
                    aria-label={t("select", { title: row.title || row.threadId })}
                    disabled={!available(row) || busy}
                    checked={checked.has(row.threadId)}
                    onChange={(e) => toggle([row], e.currentTarget.checked)}
                  />
                  <label ref={row === target ? activeRow : undefined}>
                    <input
                      type="radio"
                      name="t3p-session"
                      checked={row === target}
                      onChange={() => focus(row.threadId)}
                    />
                    <span dir="auto" title={row.title || row.threadId}>
                      {row.title || row.threadId}
                    </span>
                    <small>
                      {[
                        row.threadId === current && t("current"),
                        row.matchCount && t("matchCount", { n: row.matchCount }),
                        row.project,
                        row.updatedAt && date.format(row.updatedAt),
                        !row.project && !row.updatedAt && row.threadId,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    {match && (
                      <p dir="auto">
                        <Snippet match={match} />
                      </p>
                    )}
                  </label>
                </div>
              );
            })}
            {results.length > limit && (
              <button type="button" onClick={() => setLimit(limit + PAGE)}>
                {t("more")} ({results.length - limit})
              </button>
            )}
          </div>
          <SessionDetail
            key={JSON.stringify([listKey, target.threadId])}
            hud={hud}
            t={t}
            environmentId={environmentId}
            row={target}
            match={target.matches?.[offset]}
            pin={() => setSelected(target.threadId)}
          />
        </div>
      )}
    </>
  );
}

function SessionDetail({
  hud,
  t,
  environmentId,
  row,
  match,
  pin,
}: Props & { row: SessionRow; match?: SessionMatch; pin: () => void }) {
  const { threadId } = row;
  const [resolvedId, resolveId] = useState<string | null>(null);
  const sessionId = resolvedId ?? row.sessionId;
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const lifetime = useMemo(() => new AbortController(), []);
  useLayoutEffect(() => () => lifetime.abort(), [lifetime]);
  const { signal } = lifetime;
  async function act(
    action: "thread" | "session" | "open" | "preview" | "export" | "json" | "markdown" | "lookup",
  ) {
    if (busy || signal.aborted) return;
    pin();
    setStatus("");
    setBusy(true);
    try {
      if (action === "lookup") {
        const found = await readSessionId(hud.native, environmentId, threadId, signal);
        if (!signal.aborted) {
          resolveId(found);
          if (!found) setStatus(t("noSession"));
        }
        return;
      }
      if (action === "open") {
        await hud.native.openThread(environmentId, threadId);
        return;
      }
      if (action === "preview" && preview) {
        setPreview("");
        return;
      }
      const text =
        action === "thread"
          ? threadId
          : action === "session"
            ? sessionId
            : serializeSession(
                hud.store,
                await readSession(hud.store, hud.native, environmentId, threadId, signal),
                action === "json" ? "json" : "markdown",
              );
      if (signal.aborted) return;
      if (!text) setStatus(t("noText"));
      else if (action === "preview") setPreview(structuredClone(text.slice(0, PREVIEW + 1)));
      else if (action === "export" || action === "json")
        setStatus(
          t(
            downloadSessions(threadId, [text], action === "json" ? "json" : "markdown")
              ? "downloaded"
              : "downloadError",
          ),
        );
      else {
        const ok = await copyTextToClipboard(text);
        if (!signal.aborted) setStatus(ok ? t("copied") : hud.t("copyFailed"));
      }
    } catch {
      if (!signal.aborted) setStatus(t(action === "open" ? "openError" : "readError"));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const disabled = busy || (!environmentId && !row.loaded);
  return (
    <div class="t3p-session-detail">
      <header>
        <strong dir="auto">{row.title || threadId}</strong>
        {environmentId && (
          <button type="button" disabled={busy} onClick={() => act("open")}>
            {t("open")}
          </button>
        )}
      </header>
      {(row.project || row.model) && <p>{[row.project, row.model].filter(Boolean).join(" · ")}</p>}
      {match && (
        <div class="t3p-session-excerpt">
          <p>
            {[
              match.role && t(match.role),
              match.kind && match.kind !== match.role && t(match.kind),
              match.item && t("location", { item: match.item, line: match.line }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <pre dir="auto" tabIndex={0}>
            <Snippet match={match} />
          </pre>
        </div>
      )}
      <dl>
        {(["thread", "session"] as const).map((kind) => {
          const value = kind === "thread" ? threadId : sessionId;
          return (
            value && (
              <div key={kind}>
                <dt>{t(kind)}</dt>
                <dd>{value}</dd>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={hud.t(kind === "thread" ? "copyThreadId" : "copySessionId")}
                  onClick={() => act(kind)}
                >
                  {t("copy")}
                </button>
              </div>
            )
          );
        })}
      </dl>
      {!sessionId && environmentId && (
        <button type="button" disabled={busy} onClick={() => act("lookup")}>
          {t("lookup")}
        </button>
      )}
      <p>{t(environmentId ? "native" : row.loaded ? "partial" : "unloaded")}</p>
      <div class="t3p-session-toolbar">
        {(["preview", "markdown", "export", "json"] as const).map((action) => (
          <button key={action} type="button" disabled={disabled} onClick={() => act(action)}>
            {t(action === "preview" && preview ? "hide" : action)}
          </button>
        ))}
      </div>
      <p role="status">{busy ? t("loading") : status}</p>
      {preview && (
        <>
          {preview.length > PREVIEW && <p>{t("shortened")}</p>}
          <pre tabIndex={0} dir="auto">
            {preview.slice(0, PREVIEW)}
          </pre>
        </>
      )}
    </div>
  );
}
