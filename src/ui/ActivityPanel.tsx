import { translations } from "./i18n.ts";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  activityFilters,
  activityIndex,
  filterActivity,
  watchActivity,
  elapsed,
  toolActivity,
  readActivity,
  subscribeActivity,
  type ActivityFilter,
  type ActivityRow,
  type Inspection,
} from "../core/activity.ts";
import type { TranslatorFn } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import { throttle } from "./throttle.ts";
import "./activity.css";

const labels = {
  title: "Agent activity|代理监控|代理監控|エージェントの状況|에이전트 활동",
  overview: "Task overview|任务概览|工作概覽|タスク概要|작업 개요",
  partialList:
    "Incomplete checklist data|清单数据不完整|清單資料不完整|チェックリストの一部が不明です|체크리스트 정보가 불완전합니다",
  unspecified: "Unknown status|状态未知|狀態不明|状態不明|상태 알 수 없음",
  checklist: "Checklist|任务清单|工作清單|チェックリスト|체크리스트",
  noChecklist:
    "No checklist reported.|暂无任务清单。|尚無工作清單。|チェックリストはありません。|보고된 체크리스트가 없습니다.",
  proposal: "Proposed plan|计划提案|計畫提案|提案された計画|제안된 계획",
  compacting: "Compacting|压缩上下文|壓縮上下文|コンテキスト圧縮中|컨텍스트 압축 중",
  usingTools: "Using tools|调用工具|呼叫工具|ツール実行中|도구 사용 중",
  planning: "Planning|制定计划|擬定計畫|計画中|계획 중",
  reasoning: "Thinking|思考中|思考中|思考中|생각 중",
  responding: "Responding|回复中|回覆中|応答中|답변 중",
  backgroundWork: "Background tasks|后台任务|背景工作|バックグラウンドタスク|백그라운드 작업",
  activeTools: "Active tools|运行中的工具|執行中的工具|実行中のツール|실행 중인 도구",
  workflow: "Workflow|工作流|工作流程|ワークフロー|워크플로",
  tokens: "{n} tokens|{n} Token|{n} Token|{n} トークン|토큰 {n}개",
  all: "All|全部|全部|すべて|전체",
  search:
    "Search threads, projects or models|搜索会话、项目或模型|搜尋對話、專案或模型|スレッド、プロジェクト、モデルを検索|스레드, 프로젝트 또는 모델 검색",
  empty:
    "No matching threads.|没有匹配的会话。|沒有符合的對話。|一致するスレッドがありません。|일치하는 스레드가 없습니다.",
  more: "Show more|显示更多|顯示更多|さらに表示|더 보기",
  open: "Open thread|打开会话|開啟對話|スレッドを開く|스레드 열기",
  openError:
    "Could not open thread.|无法打开会话。|無法開啟對話。|スレッドを開けません。|스레드를 열 수 없습니다.",
  loading: "Loading activity…|正在加载活动…|正在載入活動…|読み込み中…|활동을 불러오는 중…",
  error:
    "Could not load activity.|无法加载活动。|無法載入活動。|読み込みに失敗しました。|활동을 불러올 수 없습니다.",
  retry: "Retry|重试|重試|再試行|다시 시도",
  disconnected: "Disconnected|已断开|已中斷連線|未接続|연결 끊김",
  attention: "Needs attention|待处理|待處理|要対応|확인 필요",
  queued: "Queued|已排队|已排隊|キュー待ち|대기열",
  preparing: "Preparing|准备中|準備中|準備中|준비 중",
  starting: "Starting|启动中|啟動中|起動中|시작 중",
  rolled_back: "Rolled back|已回滚|已回復|ロールバック済み|롤백됨",
  background:
    "Background tasks {n}|后台任务 {n} 个|背景工作 {n} 個|バックグラウンドタスク {n} 件|백그라운드 작업 {n}개",
  turn: "Turn {n}|第 {n} 轮|第 {n} 回合|ターン {n}|{n}번째 턴",
  latest: "Latest|最新|最新|最新|최근",
  model: "Model|模型|模型|モデル|모델",
  turnContext:
    "Context at this turn|本轮上下文用量|本回合上下文用量|このターンのコンテキスト使用量|이 턴의 컨텍스트 사용량",
  cacheRate: "Cache hit rate|缓存命中率|快取命中率|キャッシュ命中率|캐시 적중률",
  expires: "Cache expiry|缓存到期时间|快取到期時間|キャッシュ有効期限|캐시 만료 시간",
  textVolume:
    "Loaded text · characters|已载入文本 · 字符数|已載入文字 · 字元數|読み込み済みの文字数|로드된 텍스트 · 글자 수",
  userText: "User|用户消息|使用者訊息|ユーザー|사용자",
  assistantText: "Assistant|助手消息|助理訊息|アシスタント|어시스턴트",
  toolText: "Tool output|工具输出|工具輸出|ツール出力|도구 출력",
  omitted: "Omitted items|省略的条目|省略的項目|省略項目|생략된 항목",
  growth: "Change since previous turn|较上轮变化|較上回合變化|前のターンとの差|이전 턴 대비 변화",
  main: "Main agent · tokens|主代理 · Token|主代理 · Token|メインエージェント · トークン|기본 에이전트 · 토큰",
  reading:
    "Provider reading · tokens|服务商读数 · Token|供應商讀數 · Token|プロバイダー報告 · トークン|제공업체 보고 · 토큰",
  missingUsage:
    "Token usage unavailable|暂无 Token 用量|尚無 Token 用量|トークン使用量なし|토큰 사용량 없음",
  input: "User input|等待输入|等待輸入|入力待ち|입력 대기",
  approval: "Approval|等待审批|等待核准|承認待ち|승인 대기",
  secret: "Secret request|等待凭据|等待憑證|認証情報待ち|인증 정보 요청",
  link: "Link request|等待连接|等待連線|接続要求|연결 요청",
  handoff: "Handoff|等待移交|等待移交|引き継ぎ|인계 요청",
  feedback: "Feedback|等待反馈|等待回饋|フィードバック|피드백",
  calls: "Calls|次数|次數|回数|호출 수",
  totalTime: "Sum of durations|累计耗时|累計耗時|合計時間|누적 시간",
  tool: "Tool|工具|工具|ツール|도구",
  timing:
    "Times include parallel calls. A dash means timing data is incomplete.|累计耗时包含并行调用，横线表示计时数据不完整。|累計耗時包含並行呼叫，橫線表示計時資料不完整。|並列呼び出しも合算します。時間データが不完全な場合は横線で示します。|병렬 호출 시간을 합산합니다. 시간 정보가 불완전하면 대시로 표시합니다.",
  disabled: "Auto-compact disabled|自动压缩已关闭|自動壓縮已關閉|自動圧縮は無効です|자동 압축 꺼짐",
  compactions: "Compactions|压缩次数|壓縮次數|圧縮回数|압축 횟수",
  local:
    "Global activity unavailable. Showing loaded threads.|全局活动暂不可用，仅显示已加载的会话。|全域活動暫時無法使用，僅顯示已載入的對話。|全体の状況を取得できません。読み込み済みのスレッドを表示します。|전체 활동을 가져올 수 없어 로드된 스레드만 표시합니다.",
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
export const activityMessages = translations(labels);

type Translate = TranslatorFn<Label>;
const number = new Intl.NumberFormat().format;
const format = (n: number | null) => (n === null ? "—" : number(n));
function metric(label: string, value: string | number | null) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{typeof value === "number" ? number(value) : (value ?? "—")}</dd>
    </div>
  );
}

function Context({ context: c, t }: { context: Inspection["context"]; t: Translate }) {
  const percent =
    c.used !== null && c.limit ? `${Number(((100 * c.used) / c.limit).toFixed(1))}%` : null;
  return (
    <section>
      <div class="t3p-activity-head">
        <h4>{t("context")}</h4>
        <strong>{percent}</strong>
      </div>
      {c.used === null && <p>{t("missing")}</p>}
      {c.limit !== null && c.used !== null && (
        <progress
          class="t3p-context-meter"
          aria-label={t("context")}
          max={c.limit}
          value={c.used}
        />
      )}
      <dl>
        {metric(t("used"), c.used)}
        {metric(t("limit"), c.limit)}
        {c.left !== null && metric(t("left"), c.left)}
        {c.threshold && metric(t("auto"), c.threshold)}
        {c.remaining !== null && metric(t("remaining"), c.remaining)}
        {c.cacheExpiresAt !== null &&
          metric(t("expires"), new Date(c.cacheExpiresAt).toLocaleString())}
        {c.compact && metric(t("compactions"), c.compact.count)}
        {c.compact &&
          metric(t("compact"), `${format(c.compact.before)} → ${format(c.compact.after)}`)}
      </dl>
      {c.disabled && <p>{t("disabled")}</p>}
      {c.compact?.at && <p>{new Date(c.compact.at).toLocaleString()}</p>}
      <p>{t("breakdown")}</p>
    </section>
  );
}

function TurnDetails({
  inspection,
  now,
  hud,
  t,
}: {
  inspection: Inspection;
  now: number | null;
  hud: Hud;
  t: Translate;
}) {
  const { engine, t: common } = hud;
  const [chosen, choose] = useState("");
  const { turns } = inspection;
  const turn = turns.find((r) => r.id === chosen) ?? turns[0];
  if (!turn) return <p>{t("unknown")}</p>;
  const previous = turns[turns.indexOf(turn) + 1];
  const delta =
    previous?.contextUsed != null &&
    turn.contextUsed !== null &&
    turn.ordinal !== null &&
    previous.ordinal === turn.ordinal - 1
      ? turn.contextUsed - previous.contextUsed
      : null;
  const tools = toolActivity(turn, now);
  const duration = elapsed(turn, now);
  const timed = tools.every((r) => r.timed === r.calls);
  const wait =
    timed && turn.startedAt !== null && duration !== null
      ? engine.sumMergedIntervals(
          turn.calls.map((call) => ({ startMs: call.startedAt!, endMs: call.completedAt ?? now! })),
          turn.startedAt,
          turn.startedAt + duration,
        )
      : null;
  return (
    <section>
      <div class="t3p-activity-head">
        <select
          aria-label={common("turnStatsTitle")}
          value={turn.id === chosen ? chosen : ""}
          onChange={(e) => choose(e.currentTarget.value)}
        >
          {turns.map((r, i) => (
            <option key={r.id} value={i ? r.id : ""}>
              {i ? "" : `${t("latest")} · `}
              {t("turn", { n: r.ordinal ?? r.id })}
            </option>
          ))}
        </select>
        <strong>
          {t(turn.status)} · {engine.formatTtft(duration)}
        </strong>
      </div>
      <dl>
        {turn.model && metric(t("model"), turn.model)}
        {turn.contextUsed !== null && metric(t("turnContext"), turn.contextUsed)}
        {delta !== null && metric(t("growth"), (delta > 0 ? "+" : "") + number(delta))}
      </dl>
      <h4>
        {turn.source === "missing" ? t("missingUsage") : t(turn.source)}
        {turn.partial && ` · ${common("sessionPartial")}`}
      </h4>
      {turn.source !== "missing" && (
        <dl class="t3p-activity-pairs">
          {metric(common("turnInputTokens"), turn.input)}
          {metric(common("turnOutputTokens"), turn.output)}
          {turn.reasoning !== null && metric(common("turnReasoningTokens"), turn.reasoning)}
          {metric(common("turnCacheRead"), turn.cached)}
          {metric(common("turnCacheWrite"), turn.written)}
          {!!turn.input &&
            turn.cached !== null &&
            turn.cached <= turn.input &&
            metric(t("cacheRate"), `${Number(((100 * turn.cached) / turn.input).toFixed(1))}%`)}
        </dl>
      )}
      <div class="t3p-activity-head">
        <h4>{t("tools", { n: turn.calls.length })}</h4>
        {wait !== null && !!tools.length && (
          <span>{t("wait", { duration: engine.formatTtft(wait) })}</span>
        )}
      </div>
      {!!tools.length && (
        <>
          <table>
            <thead>
              <tr>
                <th>{t("tool")}</th>
                <th>{t("calls")}</th>
                <th>{t("running")}</th>
                <th>{t("totalTime")}</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td>{r.calls}</td>
                  <td>{now === null ? "—" : r.active}</td>
                  <td>{r.calls === r.timed ? engine.formatTtft(r.duration) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>{t("timing")}</p>
        </>
      )}
    </section>
  );
}

export function ContextDetails({ inspection, t }: { inspection: Inspection; t: Translate }) {
  return (
    <>
      <Context t={t} context={inspection.context} />
      {Object.values(inspection.visible).some(Boolean) && (
        <details>
          <summary>{t("textVolume")}</summary>
          <dl>
            {metric(t("userText"), inspection.visible.user)}
            {metric(t("assistantText"), inspection.visible.assistant)}
            {metric(t("toolText"), inspection.visible.tools)}
            {!!inspection.visible.omitted && metric(t("omitted"), inspection.visible.omitted)}
          </dl>
        </details>
      )}
    </>
  );
}

export function AgentDetails({
  agents,
  now,
  engine,
  t,
  environmentId,
  open,
}: {
  agents: Inspection["agents"];
  now: number | null;
  engine: Hud["engine"];
  t: Translate;
  environmentId: string;
  open: (thread: string, env: string) => Promise<void>;
}) {
  if (!agents.length) return null;
  const busy = agents.filter((a) => a.active).length;
  function link(name: string | null, child: string | null, env: string | null) {
    return child ? (
      <button type="button" onClick={() => void open(child, env ?? environmentId)}>
        {name || t("open")} ↗
      </button>
    ) : (
      <strong>{name ?? "—"}</strong>
    );
  }
  return (
    <details open={now !== null && busy > 0}>
      <summary>
        {t("agents")} ({agents.length})
        {now !== null && !!busy && ` · ${t("agentsBusy", { n: busy })}`}
      </summary>
      <div class="t3p-activity-agents">
        {agents.map((a) => (
          <div key={a.id ?? undefined}>
            <div class="t3p-activity-head">
              {link(a.name, a.child, a.environment)}
              <span>
                {t(a.status)} · {engine.formatTtft(elapsed(a, now))}
              </span>
            </div>
            <p>{[a.model !== a.name && a.model, a.progress].filter(Boolean).join(" · ")}</p>
            {!!a.tasks.length && (
              <details>
                <summary>
                  {t("workflow")} · {a.done}/{a.total}
                </summary>
                {a.tasks.map((task, i) => (
                  <div key={i}>
                    <div class="t3p-activity-head">
                      {link(task.label, task.child, a.environment)}
                      <span>{t(task.status)}</span>
                    </div>
                    <p>
                      {[
                        task.phase,
                        task.model,
                        task.duration !== null && engine.formatDuration(task.duration),
                        task.tools !== null && t("tools", { n: task.tools }),
                        task.tokens !== null && t("tokens", { n: number(task.tokens) }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                ))}
              </details>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}

function ThreadInspector({ hud, t, row }: { hud: Hud; t: Translate; row: ActivityRow }) {
  const { native, engine } = hud;
  const { id, environmentId, disconnected } = row;
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [status, setStatus] = useState("loading");
  const [attempt, retry] = useState(0);
  const [openError, setOpenError] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    if (disconnected) return;
    setStatus("loading");
    return watchActivity(native, environmentId, id, (view, state) => {
      setStatus(state);
      if (view) setInspection(view);
    });
  }, [native, environmentId, id, disconnected, attempt]);
  const offline = disconnected || status === "disconnected";
  const failed = status === "error" || status === "failed";
  const now = !offline && status === "live" ? Date.now() : null;
  const runStart = row.busy && !row.queued ? row.startedAt : null;
  const ticking =
    now !== null &&
    (runStart !== null ||
      inspection?.turns.some((r) => r.active) ||
      inspection?.agents.some((a) => a.active));
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => tick((i) => i + 1), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  async function open(thread = id, env = environmentId) {
    setOpenError(false);
    try {
      await native.openThread(env, thread);
    } catch {
      setOpenError(true);
    }
  }
  return (
    <article class="t3p-activity-inspector">
      <div class="t3p-activity-head">
        <h3>{row.title}</h3>
        <button type="button" onClick={() => void open()}>
          {t("open")} ↗
        </button>
      </div>
      <p>{[row.environment, row.project, row.provider, row.model].filter(Boolean).join(" · ")}</p>
      {!offline && (
        <p>
          {[
            t(row.state),
            now !== null &&
              runStart !== null &&
              now >= runStart &&
              engine.formatDuration(now - runStart),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {openError && <p role="alert">{t("openError")}</p>}
      {now === null && (
        <div class="t3p-activity-head" role="status">
          <span>
            {t(
              offline
                ? "disconnected"
                : failed
                  ? "error"
                  : status === "snapshot"
                    ? "snapshot"
                    : "loading",
            )}
            {inspection && status !== "snapshot" && ` · ${t("snapshot")}`}
          </span>
          {!disconnected && (failed || offline) && (
            <button type="button" onClick={() => retry((n) => n + 1)}>
              {t("retry")}
            </button>
          )}
        </div>
      )}
      {inspection && (
        <>
          {(row.attention || !!inspection.pendingCount || !!inspection.queued) && (
            <div class="t3p-activity-alert">
              {(row.attention || !!inspection.pendingCount) && (
                <strong>
                  {t("attention")} {inspection.pendingCount || ""}
                </strong>
              )}
              {inspection.pending.length > 0 && (
                <span>{inspection.pending.map((kind) => t(kind)).join(" · ")}</span>
              )}
              {!!inspection.queued && (
                <span>
                  {t("queued")} {inspection.queued}
                </span>
              )}
            </div>
          )}
          <AgentDetails
            agents={inspection.agents}
            now={now}
            engine={engine}
            t={t}
            environmentId={environmentId}
            open={open}
          />
          <ContextDetails t={t} inspection={inspection} />
          <TurnDetails inspection={inspection} now={now} hud={hud} t={t} />
        </>
      )}
    </article>
  );
}

function LocalActivity({ hud, t }: { hud: Hud; t: Translate }) {
  const [, update] = useState(0);
  useEffect(() => {
    const refresh = throttle(() => update((n) => n + 1), 500);
    const stop = subscribeActivity(hud.store, refresh);
    return () => {
      stop();
      refresh.cancel();
    };
  }, [hud.store]);
  return (
    <>
      <p>{t("local")}</p>
      {readActivity(hud.store).map((r) => (
        <details key={r.id}>
          <summary>
            {r.title} · {!r.subscribed && `${t("snapshot")} · `}
            {t(r.status)}
          </summary>
          <p>
            {[
              r.model,
              r.tools !== null && t("tools", { n: r.tools }),
              r.wait !== null && t("wait", { duration: hud.engine.formatTtft(r.wait) }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <dl>{r.agents.map((a) => metric(a.name, t(a.status)))}</dl>
          <Context
            t={t}
            context={{
              used: r.used,
              limit: r.limit,
              threshold: r.threshold,
              disabled: false,
              cacheExpiresAt: null,
              remaining: r.budget?.compactFirst ? r.budget.remaining : null,
              left: r.used !== null && r.limit ? Math.max(0, r.limit - r.used) : null,
              compact: null,
            }}
          />
          {r.compact && (
            <dl>
              {metric(t("compact"), `${format(r.compact.before)} → ${format(r.compact.after)}`)}
            </dl>
          )}
        </details>
      ))}
    </>
  );
}

export function ActivityPanel(hud: Hud) {
  const { native, host, store } = hud;
  const t = useMemo(() => host.createTranslator(activityMessages), [host]);
  const [selected, select] = useState("");
  const [query, search] = useState("");
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [limit, show] = useState(40);
  const [revision, update] = useState(0);
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const visibility = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  useEffect(() => {
    if (!visible) return;
    const refresh = throttle(() => update((n) => n + 1), 500);
    const stop = native.subscribe(refresh);
    const locale = host.host.onLocaleChange(refresh);
    const thread = host.host.onThreadChange(refresh);
    refresh();
    return () => {
      stop();
      locale();
      thread();
      refresh.cancel();
    };
  }, [host, native, visible]);
  const index = useMemo(() => activityIndex(native), [native, revision]);
  const rows = useMemo(() => filterActivity(index, query, filter), [index, query, filter]);
  const activeId = hud.focusThreadId ?? host.getActiveThreadId() ?? store.activeThreadId;
  const current =
    rows.find((r) => r.key === selected) ?? rows.find((r) => r.id === activeId) ?? rows[0];
  const shown = rows.slice(0, limit);
  if (current && !shown.includes(current)) shown.unshift(current);
  function reset() {
    select("");
    show(40);
  }
  if (!visible) return null;
  return (
    <section class="t3p-activity" aria-label={t("title")}>
      <div class="t3p-activity-head">
        <h3>{t("title")}</h3>
        {(native.ready || !!index.length) && (
          <input
            type="search"
            aria-label={t("search")}
            placeholder={t("search")}
            value={query}
            onInput={(e) => {
              search(e.currentTarget.value);
              reset();
            }}
          />
        )}
      </div>
      {!native.ready && !index.length ? (
        <LocalActivity t={t} hud={hud} />
      ) : (
        <>
          <div class="t3p-activity-filters" role="group" aria-label={t("title")}>
            {activityFilters.map((f) => (
              <button
                type="button"
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  reset();
                }}
              >
                {t(f)}{" "}
                <strong>{f === "all" ? index.length : index.filter((r) => r[f]).length}</strong>
              </button>
            ))}
          </div>
          {native.environments.some((e) => !e.connected) && (
            <p>
              {t("disconnected")} ·{" "}
              {native.environments
                .filter((e) => !e.connected)
                .map((e) => e.label)
                .join(", ")}
            </p>
          )}
          {current ? (
            <div class="t3p-activity-layout">
              <div class="t3p-activity-list" key={`${filter} ${query}`}>
                {shown.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    aria-pressed={r.key === current.key}
                    onClick={() => select(r.key)}
                  >
                    <strong title={r.title}>{r.title}</strong>
                    <span>
                      {[
                        t(r.state),
                        r.attention && t("attention"),
                        !r.disconnected &&
                          r.activeAgents > 0 &&
                          t("agentsBusy", { n: r.activeAgents }),
                        !r.disconnected &&
                          r.backgroundTasks > 0 &&
                          t("background", { n: r.backgroundTasks }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <small>{[r.environment, r.project, r.model].filter(Boolean).join(" · ")}</small>
                  </button>
                ))}
                {rows.length > shown.length && (
                  <button type="button" onClick={() => show((n) => n + 40)}>
                    {t("more")} ({rows.length - shown.length})
                  </button>
                )}
              </div>
              <ThreadInspector key={current.key} row={current} hud={hud} t={t} />
            </div>
          ) : (
            <p role="status">{t("empty")}</p>
          )}
        </>
      )}
    </section>
  );
}
