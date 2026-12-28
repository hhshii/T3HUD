import { translations } from "./i18n.ts";
import { useEffect, useMemo, useState } from "preact/hooks";
import { readActivity, subscribeActivity } from "../core/activity.ts";
import type { Hud } from "./App.tsx";
import { throttle } from "./throttle.ts";
import "./activity.css";

const labels = {
  title: "Agent activity|代理监控|代理監控|エージェントの状況|에이전트 활동",
  counts:
    "{active} active · {loaded} loaded|{active} 个活跃 · 已加载 {loaded} 个|{active} 個運作中 · 已載入 {loaded} 個|実行中 {active} · 読み込み済み {loaded}|활성 {active}개 · 로드됨 {loaded}개",
  empty:
    "Open a thread to see its activity and context.|打开会话后可查看活动和上下文。|開啟對話後可查看活動與上下文。|スレッドを開くと活動とコンテキストが表示されます。|스레드를 열면 활동과 컨텍스트가 표시됩니다.",
  scope:
    "Latest turn in each loaded thread. Select a thread to inspect its context.|显示每个已加载会话的最新一轮。选择会话查看上下文。|顯示各已載入對話的最新一輪。選取對話查看上下文。|読み込んだ各スレッドの最新ターンです。スレッドを選ぶとコンテキストが表示されます。|로드된 스레드별 최근 턴입니다. 스레드를 선택해 컨텍스트를 확인하세요.",
  snapshot: "Snapshot|快照|快照|スナップショット|스냅샷",
  unknown: "No turn data|暂无轮次数据|尚無回合資料|ターンデータなし|턴 데이터 없음",
  idle: "Idle|空闲|閒置|待機中|대기 중",
  running: "Running|运行中|執行中|実行中|실행 중",
  pending: "Pending|排队中|排隊中|開始待ち|시작 대기 중",
  waiting: "Waiting|等待中|等待中|応答待ち|응답 대기 중",
  completed: "Completed|已完成|已完成|完了|완료",
  failed: "Failed|失败|失敗|失敗|실패",
  cancelled: "Cancelled|已取消|已取消|キャンセル済み|취소됨",
  interrupted: "Interrupted|已中断|已中斷|中断|중단됨",
  tools: "Tool calls {n}|工具调用 {n} 次|工具呼叫 {n} 次|ツール呼び出し {n} 回|도구 호출 {n}회",
  activeTools:
    "Active tools {n}|等待 {n} 个工具|等待 {n} 個工具|ツール待ち {n} 件|도구 {n}개 대기 중",
  wait: "Tool wait {duration}|工具等待 {duration}|工具等待 {duration}|ツール待機 {duration}|도구 대기 {duration}",
  agents: "Subagents|子代理|子代理|サブエージェント|서브에이전트",
  agentsBusy:
    "Active subagents {n}|活跃子代理 {n} 个|執行中的子代理 {n} 個|稼働中のサブエージェント {n} 件|활성 서브에이전트 {n}개",
  context: "Context · tokens|上下文 · Token|上下文 · Token|コンテキスト · トークン|컨텍스트 · 토큰",
  used: "Used|已用|已用|使用済み|사용량",
  limit: "Window size|窗口大小|視窗大小|ウィンドウサイズ|창 크기",
  auto: "Auto-compact threshold|自动压缩阈值|自動壓縮門檻|自動圧縮のしきい値|자동 압축 임계값",
  remaining: "Until auto-compact|距自动压缩|距自動壓縮|自動圧縮まで|자동 압축까지",
  left: "Remaining in window|窗口剩余|視窗剩餘|残り容量|창 잔여량",
  compact:
    "Last compaction · before → after|最近压缩 · 压缩前 → 压缩后|最近壓縮 · 壓縮前 → 壓縮後|直近の圧縮 · 前 → 後|최근 압축 · 전 → 후",
  missing:
    "No context usage reported.|暂无上下文用量数据。|尚無上下文用量資料。|コンテキスト使用量は未報告です。|보고된 컨텍스트 사용량이 없습니다.",
  breakdown:
    "T3 doesn’t report separate token counts for system instructions, history and tools.|T3 未分别提供系统指令、历史消息和工具的 Token 数。|T3 未分別提供系統指令、歷史訊息與工具的 Token 數。|T3 はシステム指示、履歴、ツール別のトークン数を提供していません。|T3는 시스템 지침, 대화 기록, 도구별 토큰 수를 제공하지 않습니다.",
};
type Label = keyof typeof labels;
const messages = translations(labels);

export function ActivityPanel({ store, host, engine }: Hud) {
  const t = useMemo(() => host.createTranslator(messages), [host]);
  const [selected, select] = useState<string | null>(null);
  const [, update] = useState(0);
  const rows = readActivity(store);
  const ticking = rows.some((r) => r.activeTools > 0);
  useEffect(() => {
    const refresh = throttle(() => {
      if (!document.hidden) update((i) => i + 1);
    }, 500);
    const off = subscribeActivity(store, refresh);
    const offLocale = host.host.onLocaleChange(refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = ticking ? window.setInterval(refresh, 1000) : undefined;
    refresh();
    return () => {
      off();
      offLocale();
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(timer);
      refresh.cancel();
    };
  }, [store, host, ticking]);
  const current = rows.find((r) => r.id === (selected ?? store.activeThreadId)) ?? rows[0];
  const number = (n: number | null) => (n === null ? "—" : n.toLocaleString());
  const budget = current?.budget;
  const compact = current?.compact;
  const metric = (label: Label, value: string | number | null) =>
    value !== null && (
      <div>
        <dt>{t(label)}</dt>
        <dd>{typeof value === "number" ? number(value) : value}</dd>
      </div>
    );
  return (
    <section class="t3p-activity" aria-label={t("title")}>
      <div class="t3p-activity-head">
        <h3>{t("title")}</h3>
        {!!rows.length && (
          <span>
            {t("counts", { active: rows.filter((r) => r.busy).length, loaded: rows.length })}
          </span>
        )}
      </div>
      <p>{t(rows.length ? "scope" : "empty")}</p>
      {current && (
        <>
          <div class="t3p-activity-list">
            {rows.map((r) => (
              <button
                type="button"
                key={r.id}
                aria-pressed={current.id === r.id}
                onClick={() => select(r.id)}
              >
                <span class="t3p-activity-head">
                  <strong title={r.title}>{r.title}</strong>
                  <span>
                    {!r.subscribed && `${t("snapshot")} · `}
                    {r.activeTools ? t("activeTools", { n: r.activeTools }) : t(r.status)}
                  </span>
                </span>
                <span class="t3p-activity-meta">
                  {[
                    r.model && engine.formatModelName(r.model),
                    r.tools !== null && t("tools", { n: r.tools }),
                    r.wait !== null &&
                      r.wait > 0 &&
                      t("wait", { duration: engine.formatDuration(r.wait) }),
                    r.subscribed && r.activeAgents
                      ? t("agentsBusy", { n: r.activeAgents })
                      : r.agents.length
                        ? `${t("agents")} ${r.agents.length}`
                        : r.hasSubagents && t("agents"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            ))}
          </div>
          {!!current.agents.length && (
            <details key={current.id} open={current.busy && current.activeAgents > 0}>
              <summary>
                {t("agents")} ({current.agents.length})
              </summary>
              <dl>
                {current.agents.map((a) => (
                  <div key={a.id}>
                    <dt>{a.name}</dt>
                    <dd>{t(a.status)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          <div class="t3p-activity-head">
            <h4>{t("context")}</h4>
            <span title={current.title}>{current.title}</span>
          </div>
          {current.used === null && <p>{t("missing")}</p>}
          <dl>
            {metric("used", current.used)}
            {metric("limit", current.limit)}
            {metric("auto", current.threshold)}
            {budget && metric(budget.compactFirst ? "remaining" : "left", budget.remaining)}
            {compact && metric("compact", `${number(compact.before)} → ${number(compact.after)}`)}
          </dl>
          <p>{t("breakdown")}</p>
        </>
      )}
    </section>
  );
}
