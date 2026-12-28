import { render } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { activityIndex } from "../core/activity.ts";
import { safeCall } from "../core/rpc.ts";
import { downloadMarkdown, validHistoryQuery } from "../core/sessions.ts";
import { publicText } from "../core/sessions-search.ts";
import {
  bookmarkKey,
  handoffDetails,
  readBookmarks,
  reviewTranscript,
  roundMarkdown,
  sameThread,
  saveBookmark,
  workspaceFile,
  type Bookmark,
  type FileTarget,
  type ReviewedFile,
  type Round,
  type ThreadRef,
} from "../core/thread-review.ts";
import type { Hud } from "./App.tsx";
import { activityMessages } from "./ActivityPanel.tsx";
import { Icon } from "./EcgIcon.tsx";
import { reviewLabels } from "./review-labels.ts";
import { messages } from "./sessions-labels.ts";
import { copyTextToClipboard } from "./SessionContextMenu.tsx";
import { jumpToRound } from "./thread-navigation.ts";
import { IndexedSearch } from "./WorkspaceTools.tsx";
import { throttle } from "./throttle.ts";
import "./thread-review.css";

type Tab = "rounds" | "code" | "command" | "files" | "saved" | "threads" | "handoff";
type Request = { thread?: ThreadRef; messageId?: string; file?: FileTarget; tab?: Tab };
export type OpenReview = (request: Request) => void;
interface Props extends Request {
  hud: Hud;
  show: OpenReview;
  close: () => void;
}
type Result = {
  round: Round;
  title: string;
  body: string;
  detail?: string;
  file?: ReviewedFile;
  failed?: boolean;
};

function itemsFor(rounds: Round[], tab: Tab, target?: FileTarget, messageId?: string): Result[] {
  const items: Result[] = [];
  for (const round of rounds.toReversed()) {
    if (tab === "rounds" || tab === "handoff")
      items.push({ round, title: round.question, body: round.answer });
    if (tab === "code")
      for (const block of round.code) {
        items.push({
          round,
          title: block.body.trimStart().split("\n", 1)[0],
          body: block.body,
          detail: block.language,
        });
      }
    if (tab === "command")
      for (const cmd of round.commands.toReversed()) {
        items.push({
          round,
          title: cmd.input,
          body: cmd.input,
          failed: cmd.failed,
          detail: cmd.exitCode === undefined ? "" : "exit " + cmd.exitCode,
        });
      }
    if (tab === "files")
      for (const file of round.files) {
        items.push({
          round,
          title: file.path,
          body: file.diff ?? "",
          detail: file.operation,
          file,
        });
      }
  }
  if (tab === "files" && target && messageId) {
    const round = rounds.find((item) => item.ids.includes(messageId));
    if (
      round &&
      !items.some(
        (e) => e.round === round && e.file?.path === target.path && e.file.line === target.line,
      )
    )
      items.unshift({ round, title: target.path, body: "", file: target });
  }
  return items;
}

function hit(text: string, term: string) {
  const needle = term.trim().toLowerCase();
  const offset = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (offset < 0) return text;
  return (
    <>
      {text.slice(0, offset)}
      <mark>{text.slice(offset, offset + needle.length)}</mark>
      {text.slice(offset + needle.length)}
    </>
  );
}

function ThreadReview({ hud, thread, messageId, file, tab: initial, show, close }: Props) {
  const { host, native, store } = hud;
  const t = useMemo(() => host.createTranslator(reviewLabels), [host]);
  const s = useMemo(() => host.createTranslator(messages), [host]);
  const a = useMemo(() => host.createTranslator(activityMessages), [host]);
  const [tab, setTab] = useState<Tab>(initial ?? (file ? "files" : thread ? "rounds" : "threads"));
  const [query, setQuery] = useState("");
  const [failedOnly, filterFailures] = useState(false);
  const [start, setStart] = useState<number>();
  const [index, select] = useState(0);
  const [limit, setLimit] = useState(80);
  const [revision, refresh] = useState(0);
  const [snapshot, setSnapshot] = useState<{ title: string; rounds: Round[] } | null>();
  const [bookmarks, setBookmarks] = useState(
    () => safeCall(() => readBookmarks(host.storage)) ?? [],
  );
  const [feedback, notify] = useState("");
  const [busy, setBusy] = useState(false);
  const [threads, setThreads] = useState(() => activityIndex(native));
  const [source, setSource] = useState(
    thread?.environmentId ??
      native.threads.find((row) => row.id === host.getActiveThreadId())?.environmentId,
  );
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const action = useRef<AbortController | null>(null);
  const current = thread && threads.find((row) => sameThread(row, thread));
  const connections = native.environments.filter((env) => env.connected);
  const environment = connections.find((env) => env.id === source) ?? connections[0];
  const indexedSearch = tab === "threads" && environment && validHistoryQuery(query);
  const title = publicText(current?.title || snapshot?.title || thread?.id || t("title"));
  const isList = tab === "threads" || tab === "saved";
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = (value: string) => {
    if (!terms.length) return true;
    const lower = value.toLowerCase();
    return terms.every((term) => lower.includes(term));
  };

  useEffect(() => {
    const update = throttle(() => setThreads(activityIndex(native)), 350);
    const off = native.subscribe(update);
    const onStorage = (event: StorageEvent) => {
      if (event.key === bookmarkKey || !event.key)
        setBookmarks(safeCall(() => readBookmarks(host.storage)) ?? []);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      action.current?.abort();
      off();
      update.cancel();
      window.removeEventListener("storage", onStorage);
    };
  }, [host, native]);
  useEffect(() => {
    if (!thread) return;
    const request = new AbortController();
    setSnapshot(undefined);
    const load = async () => {
      try {
        const { title, items } = await native.transcript(
          thread.environmentId,
          thread.id,
          request.signal,
        );
        if (request.signal.aborted) return;
        setSnapshot({ title: publicText(title), rounds: reviewTranscript(thread.id, items) });
      } catch {
        if (!request.signal.aborted) setSnapshot(null);
      }
    };
    void load();
    return () => request.abort();
  }, [native, thread, revision]);

  const rounds = snapshot?.rounds;
  const results = useMemo(() => {
    const items = itemsFor(rounds ?? [], tab, file, messageId);
    if (tab === "command" && failedOnly) return items.filter((e) => e.failed);
    return items;
  }, [rounds, tab, file, messageId, failedOnly]);
  const filtered = useMemo(
    () =>
      query.trim()
        ? results.filter((e) => matches([e.title, e.body, e.detail].join(" ")))
        : results,
    [results, query],
  );
  const saved =
    tab !== "saved"
      ? []
      : bookmarks
          .map((mark) => ({ mark, row: threads.find((row) => sameThread(row, mark)) }))
          .filter(({ mark, row }) =>
            matches([mark.label, mark.number, row?.title, row?.project].join(" ")),
          );
  const peers =
    tab !== "threads"
      ? []
      : threads.filter((row) =>
          matches([row.title, row.project, row.branch, row.environment, row.model].join(" ")),
        );
  const count = tab === "saved" ? saved.length : tab === "threads" ? peers.length : filtered.length;
  const active = Math.min(index, Math.max(0, count - 1));
  const selected = filtered[active];
  const round = selected?.round;
  const from = Math.min(start ?? Math.max(1, (round?.number ?? 1) - 2), round?.number ?? 1);
  const handoff = useMemo(() => {
    if (tab !== "handoff" || !round || !rounds) return "";
    const range = rounds.slice(from - 1, round.number);
    const details = handoffDetails(range, current);
    const context = [current?.project, current?.branch].filter(Boolean).join(" · ");
    const parts = [
      "# " + title,
      context && publicText(context),
      "## " + s("user"),
      ...range.map((item) => a("turn", { n: item.number }) + " · " + item.question),
      "## " +
        s("assistant") +
        (details.answer ? " · " + a("turn", { n: details.answer.number }) : ""),
      details.answer?.answer ?? t("emptyAnswer"),
      details.files.length &&
        "## " + t("files") + "\n\n" + details.files.map((p) => "- " + p).join("\n"),
      details.failed.length &&
        "## " + s("command") + " · " + t("failed") + "\n\n" + details.failed.join("\n\n"),
    ];
    return parts.filter(Boolean).join("\n\n") + "\n";
  }, [tab, round, rounds, from, current, title, t, s, a]);
  const mark =
    thread &&
    round &&
    bookmarks.find((entry) => sameThread(entry, thread) && entry.messageId === round.id);
  const target = selected?.file;
  const path = current && target && workspaceFile(current, target);
  const editors = native.environments.find(
    (env) => env.connected && env.id === thread?.environmentId,
  )?.editors;
  const tabs: [Tab, string][] = [
    ["rounds", t("rounds")],
    ["code", s("code")],
    ["command", s("command")],
    ["files", t("files")],
    ["handoff", t("handoffTab")],
    ["saved", t("saved")],
    ["threads", s("title")],
  ];
  const turn = (n: number) => a("turn", { n });
  function reset() {
    select(0);
    setLimit(80);
    notify("");
  }
  function switchTab(next: Tab) {
    setTab(next);
    setQuery("");
    filterFailures(false);
    reset();
    if (
      (next === "handoff" || tab === "handoff") &&
      round &&
      rounds &&
      (next === "rounds" || next === "handoff")
    ) {
      const offset = rounds.length - round.number;
      select(offset);
      setLimit(Math.max(80, offset + 1));
      setStart(undefined);
    }
    search.current?.focus();
  }
  useLayoutEffect(() => {
    search.current?.focus();
    if (!rounds || (!messageId && !file)) return;
    const offset = results.findIndex(
      (result) =>
        (!messageId || result.round.ids.includes(messageId)) &&
        (!file || (result.file?.path === file.path && result.file.line === file.line)),
    );
    if (offset < 0) {
      notify(t("jumpFailed"));
      return;
    }
    select(offset);
    setLimit(Math.max(80, offset + 1));
  }, [rounds]);
  useLayoutEffect(() => {
    list.current
      ?.querySelector<HTMLElement>('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest" });
    if (preview.current) preview.current.scrollTop = 0;
  }, [active, tab, rounds, query, failedOnly]);

  function bookmark(entry: Bookmark, remove = false) {
    try {
      setBookmarks(saveBookmark(host.storage, entry, remove));
      notify(remove ? t("remove") : t("saved"));
    } catch {
      notify(t("saveError"));
    }
  }
  const copy = async (value: string) =>
    notify((await copyTextToClipboard(value)) ? s("copied") : hud.t("copyFailed"));
  async function run(job: (signal: AbortSignal) => Promise<boolean>, failure: string) {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    notify("");
    try {
      const success = await job(controller.signal);
      if (controller.signal.aborted) return;
      if (!success) notify(failure);
      else close();
    } catch {
      if (!controller.signal.aborted) notify(failure);
    } finally {
      action.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const jump = () => {
    if (thread && rounds && round)
      void run((signal) => jumpToRound(native, thread, rounds, round, signal), t("jumpFailed"));
  };
  function choose(i: number) {
    if (busy) return;
    if (tab === "threads") show({ thread: peers[i] });
    else if (tab === "saved") show({ thread: saved[i].mark, messageId: saved[i].mark.messageId });
    else {
      select(i);
      notify("");
    }
  }
  function onKey(event: KeyboardEvent) {
    if (event.isComposing || busy || !count) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (isList) choose(active);
      else if (tab === "handoff") void copy(handoff);
      else if ((event.ctrlKey || event.metaKey) && selected?.body) void copy(selected.body);
      else jump();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const next = Math.max(0, Math.min(count - 1, active + (event.key === "ArrowDown" ? 1 : -1)));
    if (next >= limit) setLimit(limit + 80);
    select(next);
    notify("");
  }
  const markdown = () =>
    thread && round
      ? roundMarkdown(store, thread.id, title + " · " + turn(round.number), round)
      : "";
  return (
    <div
      class="t3p-review-content"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !e.isComposing) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header>
        <Icon name="list" size={17} />
        <strong title={title}>{title}</strong>
        {thread && (
          <button
            type="button"
            disabled={busy}
            title={t("refresh")}
            aria-label={t("refresh")}
            onClick={() => {
              reset();
              refresh((v) => v + 1);
            }}
          >
            <Icon name="refresh" size={15} />
          </button>
        )}
        <button type="button" onClick={close} title={t("close")} aria-label={t("close")}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <nav aria-label={t("title")}>
        {tabs.map(([key, label]) => (
          <button
            type="button"
            key={key}
            disabled={busy || (!thread && key !== "threads" && key !== "saved")}
            aria-pressed={tab === key}
            onClick={() => switchTab(key)}
          >
            {label}
            {key === "saved" && bookmarks.length > 0 && <small>{bookmarks.length}</small>}
          </button>
        ))}
      </nav>
      <div class="t3p-review-filter">
        <Icon name="search" size={15} />
        <input
          type="search"
          ref={search}
          value={query}
          autoComplete="off"
          maxLength={200}
          disabled={busy}
          placeholder={tab === "threads" ? a("search") : t("search")}
          aria-label={t("search")}
          onKeyDown={onKey}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            reset();
          }}
        />
        {tab === "command" && (
          <label>
            <input
              type="checkbox"
              checked={failedOnly}
              onChange={(e) => {
                filterFailures(e.currentTarget.checked);
                reset();
              }}
            />
            {t("failures")}
          </label>
        )}
        {tab === "threads" && connections.length > 1 && (
          <select
            aria-label={s("source")}
            value={environment?.id}
            onChange={(e) => setSource(e.currentTarget.value)}
          >
            {connections.map((env) => (
              <option key={env.id} value={env.id}>
                {env.label || env.id}
              </option>
            ))}
          </select>
        )}
        {count > 0 && <span>{active + 1 + " / " + count}</span>}
      </div>
      {indexedSearch && (
        <IndexedSearch
          key={JSON.stringify([environment.id, query])}
          hud={hud}
          query={query.trim()}
          environmentId={environment.id}
          review={show}
          inDialog
        />
      )}
      {!isList && !snapshot ? (
        <div class="t3p-review-empty" role="status">
          {snapshot === null ? (
            <>
              {s("readError")}{" "}
              <button type="button" onClick={() => refresh((v) => v + 1)}>
                {s("retry")}
              </button>
            </>
          ) : (
            s("loading")
          )}
        </div>
      ) : !count ? (
        indexedSearch ? null : (
          <p class="t3p-review-empty">
            {tab === "saved" && !bookmarks.length ? t("emptySaved") : t("noMatch")}
          </p>
        )
      ) : (
        <div class="t3p-review-main" data-list={isList || undefined}>
          <div ref={list} class="t3p-review-list">
            {tab === "threads"
              ? peers.slice(0, limit).map((peer, i) => (
                  <div key={peer.key} class="t3p-review-peer">
                    <button
                      type="button"
                      aria-current={i === active ? "true" : undefined}
                      disabled={peer.disconnected || busy}
                      onClick={() => choose(i)}
                    >
                      <strong>{hit(publicText(peer.title), query)}</strong>
                      <small>
                        {[peer.environment, peer.project, peer.branch, peer.model]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </button>
                    <span data-attention={peer.attention || undefined}>
                      {a(peer.attention ? "attention" : peer.running ? "running" : peer.state)}
                    </span>
                    <button
                      type="button"
                      disabled={busy || peer.disconnected}
                      onClick={() =>
                        void run(async () => {
                          await native.openThread(peer.environmentId, peer.id);
                          return true;
                        }, s("openError"))
                      }
                    >
                      {a("open")} ↗
                    </button>
                  </div>
                ))
              : tab === "saved"
                ? saved.slice(0, limit).map(({ mark, row }, i) => (
                    <div
                      key={JSON.stringify([mark.environmentId, mark.id, mark.messageId])}
                      class="t3p-review-peer"
                    >
                      <button
                        type="button"
                        aria-current={i === active ? "true" : undefined}
                        disabled={busy}
                        onClick={() => choose(i)}
                      >
                        <strong>{hit(mark.label || row?.title || mark.id, query)}</strong>
                        <small>
                          {[
                            row?.environment,
                            row?.project,
                            mark.label && row?.title,
                            turn(mark.number),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </button>
                      <button type="button" onClick={() => bookmark(mark, true)}>
                        {t("remove")}
                      </button>
                    </div>
                  ))
                : filtered.slice(0, limit).map((item, i) => (
                    <button
                      type="button"
                      key={i}
                      aria-current={i === active ? "true" : undefined}
                      onClick={() => choose(i)}
                      onDblClick={jump}
                    >
                      <small>
                        {turn(item.round.number)} {item.failed && <b>{t("failed")}</b>}{" "}
                        {item.detail}
                      </small>
                      <strong>
                        {hit(item.title.trim().slice(0, 240) || turn(item.round.number), query)}
                      </strong>
                    </button>
                  ))}
            {count > limit && (
              <button type="button" onClick={() => setLimit((n) => n + 80)}>
                {s("more")}
              </button>
            )}
          </div>
          {selected && round && thread && (
            <div class="t3p-review-detail" key={tab + active} ref={preview}>
              <div class="t3p-review-topline">
                <span>{turn(round.number)}</span>
                <button
                  type="button"
                  onClick={() =>
                    bookmark(
                      {
                        id: thread.id,
                        environmentId: thread.environmentId,
                        messageId: round.id,
                        number: round.number,
                        label: "",
                      },
                      !!mark,
                    )
                  }
                >
                  <Icon name="bookmark" size={14} />
                  {mark ? t("remove") : t("save")}
                </button>
              </div>
              {mark && (
                <form
                  key={mark.messageId}
                  onSubmit={(e) => {
                    e.preventDefault();
                    bookmark({
                      ...mark,
                      label: String(new FormData(e.currentTarget).get("label") ?? ""),
                    });
                  }}
                >
                  <input
                    name="label"
                    aria-label={t("label")}
                    placeholder={t("label")}
                    maxLength={120}
                    defaultValue={mark.label}
                  />
                  <button type="submit">{t("name")}</button>
                </form>
              )}
              {tab === "handoff" ? (
                <>
                  <div class="t3p-review-range">
                    <label>
                      {t("from")}
                      <select
                        value={from}
                        onChange={(e) => {
                          setStart(Number(e.currentTarget.value));
                          notify("");
                        }}
                      >
                        {rounds?.slice(0, round.number).map((r) => (
                          <option key={r.id} value={r.number}>
                            {r.number}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("through")}
                      <select
                        value={round.number}
                        onChange={(e) => {
                          const end = Number(e.currentTarget.value);
                          setQuery("");
                          const offset = (rounds?.length ?? end) - end;
                          setLimit(Math.max(80, offset + 1));
                          choose(offset);
                          if (end < from) setStart(end);
                        }}
                      >
                        {rounds?.map((r) => (
                          <option key={r.id} value={r.number}>
                            {r.number}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <pre>{handoff}</pre>
                </>
              ) : tab === "rounds" ? (
                <>
                  <div class="t3p-review-question">{hit(round.question, query)}</div>
                  <pre>{hit(round.answer || t("emptyAnswer"), query)}</pre>
                </>
              ) : (
                <>
                  <div class="t3p-review-question">{hit(round.question, query)}</div>
                  {target && (
                    <>
                      <code>
                        {target.path}
                        {target.line ? ":" + target.line : ""}
                      </code>
                      {path && native.openFile && !!editors?.length && (
                        <div class="t3p-review-editors">
                          {editors.map(({ id, label }) => (
                            <button
                              type="button"
                              key={id}
                              disabled={busy}
                              onClick={() =>
                                void run(async (signal) => {
                                  await native.openFile!(thread.environmentId, id, path, signal);
                                  return true;
                                }, t("fileError"))
                              }
                            >
                              {id === "file-manager" ? t("reveal") : label} ↗
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  {selected.body && <pre class="t3p-review-code">{hit(selected.body, query)}</pre>}
                </>
              )}
            </div>
          )}
        </div>
      )}
      <footer>
        <span role="status">{busy ? s("loading") : feedback}</span>
        {selected && round && thread && (
          <>
            {(tab === "rounds" || tab === "handoff") && (
              <>
                {tab === "rounds" ? (
                  <button type="button" title={t("copyTurn")} onClick={() => void copy(markdown())}>
                    {t("copyTurn")}
                  </button>
                ) : (
                  <button type="button" onClick={() => void copy(handoff)}>
                    {t("handoff")}
                  </button>
                )}
                <button
                  type="button"
                  title={s("export")}
                  aria-label={s("export")}
                  onClick={() =>
                    notify(
                      downloadMarkdown(
                        handoff ? "handoff-" + from + "-" + round.number : "turn-" + round.number,
                        handoff || markdown(),
                      )
                        ? s("downloaded")
                        : s("downloadError"),
                    )
                  }
                >
                  <Icon name="download" size={15} />
                </button>
              </>
            )}
            {target && (
              <button type="button" onClick={() => void copy(path?.path ?? target.path)}>
                {t("path")}
              </button>
            )}
            {tab !== "handoff" && selected.body && (
              <button type="button" onClick={() => void copy(selected.body)}>
                {tab === "rounds" ? t("copyAnswer") : s("copy")}
              </button>
            )}
            <button type="button" class="t3p-review-go" disabled={busy} onClick={jump}>
              {t("jump")} ↗
            </button>
          </>
        )}
      </footer>
    </div>
  );
}

export function installReview(hud: Hud) {
  const dialog = document.createElement("dialog");
  dialog.className = "t3p-review";
  let revision = 0;
  const close = () => dialog.close();
  const show: OpenReview = (request) => {
    dialog.setAttribute("aria-label", hud.host.createTranslator(reviewLabels)("title"));
    if (!dialog.isConnected) document.body.append(dialog);
    render(
      <ThreadReview key={++revision} hud={hud} {...request} show={show} close={close} />,
      dialog,
    );
    if (!dialog.open) dialog.showModal();
    dialog.querySelector("input")?.focus();
  };
  dialog.addEventListener("close", () => {
    if (!dialog.open) render(null, dialog);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  return {
    show,
    dispose() {
      if (dialog.open) close();
      render(null, dialog);
      dialog.remove();
    },
  };
}
