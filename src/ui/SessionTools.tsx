import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NativeData, NativeThread } from "../core/native-types.ts";
import { readSessionId } from "../core/native.ts";
import type { TranslatorFn } from "../core/types.ts";
import {
  downloadMarkdown,
  filterSessions,
  nativeSessionRows,
  onSessionsChange,
  readSessionMarkdown,
  searchSessions,
  sessionMarkdown,
  validHistoryQuery,
  type SessionRow,
} from "../core/sessions.ts";
import type { Hud } from "./App.tsx";
import { translations } from "./i18n.ts";
import { copyTextToClipboard } from "./SessionContextMenu.tsx";
import { throttle } from "./throttle.ts";
import "./sessions.css";

const copy = {
  title: "Sessions|会话|對話|セッション|세션",
  source: "Source|数据来源|資料來源|データソース|데이터 출처",
  cache: "Local cache|本地缓存|本機快取|ローカルキャッシュ|로컬 캐시",
  recent: "Recent|最近会话|最近對話|最近のセッション|최근 세션",
  archived: "Archived|已归档|已封存|アーカイブ|보관됨",
  project: "All projects|所有项目|所有專案|すべてのプロジェクト|모든 프로젝트",
  search:
    "Filter by title, session ID or thread ID|按标题、会话 ID 或线程 ID 筛选|依標題、對話 ID 或討論串 ID 篩選|タイトル、セッション ID、スレッド ID で絞り込み|제목, 세션 ID 또는 스레드 ID로 필터링",
  history: "Search messages|搜索消息正文|搜尋訊息內容|メッセージを検索|메시지 검색",
  range:
    "Enter 2–200 characters to search messages.|请输入 2–200 个字符搜索消息正文。|請輸入 2–200 個字元搜尋訊息內容。|メッセージ検索には 2～200 文字を入力してください。|메시지를 검색하려면 2~200자를 입력하세요.",
  matches: "Message matches|正文匹配|訊息符合項目|メッセージの検索結果|메시지 검색 결과",
  limit:
    "T3 returns up to 50 matches. Narrow your query for more specific results.|T3 最多返回 50 条匹配，请尝试更具体的关键词。|T3 最多傳回 50 筆結果，請使用更具體的關鍵字。|T3 の検索は最大 50 件です。検索語を絞り込んでください。|T3는 최대 50개 결과를 반환합니다. 더 구체적인 검색어를 입력하세요.",
  current: "Current|当前|目前|現在|현재",
  more: "Show more|显示更多|顯示更多|さらに表示|더 보기",
  none: "No matching sessions.|没有匹配的会话。|沒有符合的對話。|一致するセッションがありません。|일치하는 세션이 없습니다.",
  empty:
    "No sessions in this view.|这里还没有会话。|這裡還沒有對話。|ここにはセッションがありません。|이 보기에는 세션이 없습니다.",
  loading: "Loading…|加载中…|載入中…|読み込み中…|불러오는 중…",
  retry: "Retry|重试|重試|再試行|다시 시도",
  listError:
    "Couldn’t load sessions. Check your connection.|无法加载会话，请检查连接。|無法載入對話，請檢查連線。|セッションを読み込めません。接続を確認してください。|세션을 불러올 수 없습니다. 연결을 확인하세요.",
  thread: "Thread ID|线程 ID|討論串 ID|スレッド ID|스레드 ID",
  session: "Session ID|会话 ID|對話 ID|セッション ID|세션 ID",
  lookup:
    "Retrieve session ID|读取 Session ID|讀取 Session ID|セッション ID を取得|세션 ID 가져오기",
  noSession:
    "No provider session ID reported.|服务商尚未提供 Session ID。|供應商尚未提供 Session ID。|セッション ID は未報告です。|제공업체 세션 ID가 없습니다.",
  copy: "Copy|复制|複製|コピー|복사",
  copied: "Copied|已复制|已複製|コピーしました|복사됨",
  open: "Open in T3|在 T3 中打开|在 T3 開啟|T3 で開く|T3에서 열기",
  openError:
    "Couldn’t open this session in T3.|无法在 T3 中打开此会话。|無法在 T3 開啟此對話。|T3 でこのセッションを開けません。|T3에서 이 세션을 열 수 없습니다.",
  preview: "Preview text|预览文本|預覽文字|テキストをプレビュー|텍스트 미리보기",
  hide: "Hide preview|收起预览|收合預覽|プレビューを閉じる|미리보기 닫기",
  shortened:
    "Preview shortened. Copy or download for all available text.|预览已截短，复制或下载可获取所有可用文本。|預覽已截短，複製或下載可取得所有可用文字。|プレビューは一部です。全文はコピーまたはダウンロードできます。|미리보기는 일부만 표시됩니다. 복사하거나 다운로드하면 전체 텍스트를 볼 수 있습니다.",
  markdown: "Copy Markdown|复制 Markdown|複製 Markdown|Markdown をコピー|Markdown 복사",
  export: "Download Markdown|下载 Markdown|下載 Markdown|Markdown をダウンロード|Markdown 다운로드",
  downloaded: "Download started|已开始下载|已開始下載|ダウンロードを開始しました|다운로드 시작됨",
  native:
    "Reads user and assistant text from T3 on request.|按需从 T3 读取用户与助手文本。|按需從 T3 讀取使用者與助理文字。|操作時に T3 からユーザーとアシスタントの本文を取得します。|요청 시 T3에서 사용자와 어시스턴트의 텍스트를 불러옵니다.",
  partial:
    "Partial cache. Earlier messages may be missing.|仅有部分缓存，可能缺少早期消息。|僅有部分快取，可能缺少較早的訊息。|キャッシュの一部です。以前のメッセージが含まれない場合があります。|일부 캐시입니다. 이전 메시지가 누락될 수 있습니다.",
  unloaded:
    "No cached text. Open this session in T3 first.|暂无缓存文本，请先在 T3 打开此会话。|尚無快取文字，請先在 T3 開啟此對話。|キャッシュがありません。まず T3 で開いてください。|캐시된 텍스트가 없습니다. 먼저 T3에서 세션을 여세요.",
  noText:
    "No user or assistant text to export.|没有可导出的用户或助手文本。|沒有可匯出的使用者或助理文字。|書き出せる会話の本文がありません。|내보낼 사용자 또는 어시스턴트 텍스트가 없습니다.",
  readError:
    "Couldn’t read the conversation. Retry or select the local cache.|读取会话失败，请重试或切换到本地缓存。|讀取對話失敗，請重試或切換到本機快取。|会話を取得できません。再試行するかローカルキャッシュを選択してください。|대화를 읽을 수 없습니다. 다시 시도하거나 로컬 캐시를 선택하세요.",
  downloadError:
    "Couldn’t start download. Try copying Markdown.|无法下载，请尝试复制 Markdown。|無法下載，請嘗試複製 Markdown。|ダウンロードできません。Markdown のコピーをお試しください。|다운로드할 수 없습니다. Markdown 복사를 시도하세요.",
};
const messages = translations(copy);
type Translate = TranslatorFn<keyof typeof copy>;
type Mode = "recent" | "archived" | "matches";
type Hits = Awaited<ReturnType<NativeData["search"]>>;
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

function SessionBrowser({ hud, t, environmentId, revision }: Props & { revision: number }) {
  const { host, native, store } = hud;
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [mode, setMode] = useState<Mode>("recent");
  const [selected, setSelected] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [remote, setRemote] = useState<{
    archives?: NativeThread[];
    hits?: Hits;
    failed?: boolean;
  }>({});
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const current = hud.focusThreadId ?? host.getActiveThreadId() ?? store.activeThreadId;
  const locale = host.getLocale();
  const date = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );
  const rows = useMemo<SessionRow[]>(() => {
    if (!environmentId) return searchSessions(store, "", current);
    if (mode === "matches" && !remote.hits) return [];
    const threads =
      mode === "archived" ? (remote.archives ?? []) : native.threads.filter((t) => !t.archived);
    return nativeSessionRows(store, threads, environmentId, current, remote.hits);
  }, [store, native, current, revision, environmentId, mode, remote]);
  const projects = useMemo(() => {
    const names = new Map<string, string>();
    for (const thread of native.threads) {
      if (thread.environmentId === environmentId && thread.projectId)
        names.set(thread.projectId, thread.project || thread.projectId);
    }
    for (const row of rows)
      if (row.projectId)
        names.set(row.projectId, row.project || names.get(row.projectId) || row.projectId);
    if (project && !names.has(project)) names.set(project, project);
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [native, environmentId, project, rows]);
  const results = useMemo(
    () => filterSessions(rows, mode === "matches" ? "" : query, project),
    [rows, mode, query, project],
  );
  const target = results.find((r) => r.threadId === selected) ?? results[0];
  const pending = mode !== "recent" && !remote.archives && !remote.hits && !remote.failed;
  const valid = validHistoryQuery(query);
  const listKey = JSON.stringify([mode, query, project]);

  function resetList() {
    setSelected("");
    setLimit(PAGE);
  }
  async function load(next: Mode) {
    if (next === "matches" && !valid) return;
    request.current?.abort();
    setRemote({});
    setMode(next);
    resetList();
    if (next !== "matches") setQuery("");
    if (next === "recent") return;
    request.current = new AbortController();
    const { signal } = request.current;
    try {
      const data =
        next === "matches"
          ? { hits: await native.search(environmentId, query.trim(), signal) }
          : { archives: await native.archives(environmentId, signal) };
      if (!signal.aborted) setRemote(data);
    } catch {
      if (!signal.aborted) setRemote({ failed: true });
    }
  }

  return (
    <>
      {environmentId && (
        <div class="t3p-session-toolbar">
          {(["recent", "archived"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => load(key)}>
              {t(key)}
            </button>
          ))}
          {mode === "matches" && <strong>{t("matches")}</strong>}
          {projects.length > 0 && (
            <select
              value={project}
              aria-label={t("project")}
              onChange={(e) => {
                setProject(e.currentTarget.value);
                resetList();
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
          if (environmentId && valid && !pending) void load("matches");
        }}
      >
        <input
          type="search"
          aria-label={t("search")}
          autoComplete="off"
          placeholder={t("search")}
          value={query}
          onInput={(e) => {
            if (mode === "matches") void load("recent");
            setQuery(e.currentTarget.value);
            resetList();
          }}
        />
        {environmentId && (
          <button
            type="submit"
            aria-label={t("history")}
            title={t("range")}
            disabled={!valid || pending}
          >
            {t("history")}
          </button>
        )}
      </form>
      {environmentId && query.trim() && !valid && <p>{t("range")}</p>}
      {remote.hits && remote.hits.length >= 50 && <p>{t("limit")}</p>}
      {pending ? (
        <p role="status">{t("loading")}</p>
      ) : remote.failed ? (
        <div class="t3p-session-toolbar" role="alert">
          {t("listError")}
          <button type="button" onClick={() => load(mode)}>
            {t("retry")}
          </button>
        </div>
      ) : !target ? (
        <p role="status">{t(query.trim() || project ? "none" : "empty")}</p>
      ) : (
        <div class="t3p-session-body">
          <div class="t3p-session-list" key={listKey} role="group" aria-label={t("title")}>
            {results.slice(0, limit).map((row) => (
              <label key={row.threadId}>
                <input
                  type="radio"
                  name="t3p-session"
                  checked={row === target}
                  onClick={() => setSelected(row.threadId)}
                  onChange={() => setSelected(row.threadId)}
                />
                <span dir="auto" title={row.title || row.threadId}>
                  {row.title || row.threadId}
                </span>
                <small>
                  {[
                    row.threadId === current && t("current"),
                    row.project,
                    row.updatedAt && date.format(row.updatedAt),
                    !row.project && !row.updatedAt && row.threadId,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {row.snippet && <p dir="auto">{row.snippet}</p>}
              </label>
            ))}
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
  pin,
}: Props & { row: SessionRow; pin: () => void }) {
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
    action: "thread" | "session" | "open" | "preview" | "export" | "markdown" | "lookup",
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
            : environmentId
              ? await readSessionMarkdown(hud.store, hud.native, environmentId, threadId, signal)
              : sessionMarkdown(hud.store, threadId);
      if (signal.aborted) return;
      if (!text) setStatus(t("noText"));
      else if (action === "preview") setPreview(structuredClone(text.slice(0, PREVIEW + 1)));
      else if (action === "export")
        setStatus(t(downloadMarkdown(threadId, text) ? "downloaded" : "downloadError"));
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
        {(["preview", "markdown", "export"] as const).map((action) => (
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
