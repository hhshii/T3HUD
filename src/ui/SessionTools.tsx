import { translations } from "./i18n.ts";
import { useEffect, useMemo, useState } from "preact/hooks";
import { exportSessionMarkdown, onSessionsChange, searchSessions } from "../core/sessions.ts";
import type { Hud } from "./App.tsx";
import { throttle } from "./throttle.ts";
import "./sessions.css";

const copy = {
  title: "Sessions|会话|對話|セッション|세션",
  search:
    "Search by title, session ID or thread ID|搜索标题、会话 ID 或线程 ID|搜尋標題、對話 ID 或討論串 ID|タイトル、セッション ID、スレッド ID で検索|제목, 세션 ID 또는 스레드 ID 검색",
  current: "Current|当前|目前|現在|현재",
  select: "Select a session|选择会话|選擇對話|セッションを選択|세션 선택",
  none: "No matching sessions.|没有匹配的会话。|沒有符合的對話。|一致するセッションがありません。|일치하는 세션이 없습니다.",
  empty:
    "Open a chat in T3 to see it here.|在 T3 中打开会话后即可在此查看。|在 T3 開啟對話後即可在此查看。|T3 でチャットを開くとここに表示されます。|T3에서 대화를 열면 여기에 표시됩니다.",
  thread: "Thread ID|线程 ID|討論串 ID|スレッド ID|스레드 ID",
  session: "Session ID|会话 ID|對話 ID|セッション ID|세션 ID",
  export: "Export Markdown|导出 Markdown|匯出 Markdown|Markdown で書き出す|Markdown 내보내기",
  partial:
    "Only loaded user and assistant text is exported. Earlier messages may be missing.|仅导出已加载的用户与助手文本，可能缺少早期消息。|僅匯出已載入的使用者與助理文字，可能缺少較早的訊息。|読み込み済みのユーザーとアシスタントのテキストのみを書き出します。以前のメッセージが含まれない場合があります。|불러온 사용자와 어시스턴트 텍스트만 내보냅니다. 이전 메시지가 누락될 수 있습니다.",
  unloaded:
    "No text loaded. Open this chat in T3 before exporting.|暂无文本，请先在 T3 打开此会话再导出。|尚無文字，請先在 T3 開啟此對話再匯出。|本文が未読み込みです。まず T3 でこのチャットを開いてください。|불러온 텍스트가 없습니다. T3에서 이 대화를 먼저 여세요.",
  error:
    "Could not start download. Reopen the chat and retry.|无法开始下载，请重新打开会话后重试。|無法開始下載，請重新開啟對話後重試。|ダウンロードできません。チャットを開き直して再試行してください。|다운로드를 시작할 수 없습니다. 대화를 다시 열고 재시도하세요.",
};
const messages = translations(copy);

export function SessionTools({ host, store }: Hud) {
  const t = useMemo(() => host.createTranslator(messages), [host]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [failed, setFailed] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const update = throttle(() => refresh((n) => n + 1), 300);
    const off = onSessionsChange(store, update);
    const thread = host.host.onThreadChange(update);
    return () => {
      off?.();
      thread();
      update.cancel();
    };
  }, [host, store]);
  const current = host.getActiveThreadId() || store.activeThreadId;
  const results = useMemo(
    () => searchSessions(store, query, current),
    [store, query, current, revision],
  );
  const target = results.find((r) => r.threadId === selected) ?? results[0];
  return (
    <section class="t3p-sessions" aria-label={t("title")}>
      <header>
        <strong>{t("title")}</strong>
        <button
          type="button"
          disabled={!target?.loaded}
          onClick={() => {
            setFailed(exportSessionMarkdown(store, target.threadId) ? "" : target.threadId);
          }}
        >
          {t("export")}
        </button>
      </header>
      <input
        type="search"
        aria-label={t("search")}
        placeholder={t("search")}
        value={query}
        onInput={(e) => {
          setQuery(e.currentTarget.value);
          setSelected("");
          setFailed("");
        }}
      />
      {target && (
        <>
          <select
            aria-label={t("select")}
            value={target.threadId}
            onChange={(e) => {
              setSelected(e.currentTarget.value);
              setFailed("");
            }}
          >
            {results.map((row) => (
              <option value={row.threadId} key={row.threadId}>
                {row.threadId === current ? `${t("current")} · ` : ""}
                {row.title ? `${row.title} · ` : ""}
                {row.threadId.slice(0, 12)}
              </option>
            ))}
          </select>
          <dl>
            <dt>{t("thread")}</dt>
            <dd>{target.threadId}</dd>
            {target.sessionId && (
              <>
                <dt>{t("session")}</dt>
                <dd>{target.sessionId}</dd>
              </>
            )}
          </dl>
        </>
      )}
      <p role="status">
        {!target
          ? t(query.trim() ? "none" : "empty")
          : failed === target.threadId
            ? t("error")
            : t(target.loaded ? "partial" : "unloaded")}
      </p>
    </section>
  );
}
