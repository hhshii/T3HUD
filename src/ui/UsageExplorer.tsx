import { useMemo, useState } from "preact/hooks";
import type { NativeData } from "../core/native-types.ts";
import { formatTtft } from "../core/tps-engine.ts";
import {
  activityCalendar,
  filterRequests,
  localUsageCsv,
  modelHealth,
  summarizeTurns,
  type Group,
  type UsageFilter,
  type UsageRequest,
} from "../core/usage.ts";
import type { UsageFormat } from "./UsageDashboard.tsx";

export const explorerLabels = {
  requests:
    "Request records · turns|请求记录 · 按轮次|請求紀錄 · 按回合|リクエスト記録・ターン別|요청 기록 · 턴별",
  all: "All|全部|全部|すべて|전체",
  reset: "Reset filters|重置筛选|重設篩選|絞り込みを解除|필터 초기화",
  search:
    "Title, session, thread or turn ID|标题、Session、会话或轮次 ID|標題、Session、對話或回合 ID|会話名・セッション・スレッド・ターン ID|제목, 세션, 스레드 또는 턴 ID",
  status: "Status|状态|狀態|状態|상태",
  session: "Chat|会话|對話|会話|대화",
  finished: "Completed|已完成|已完成|完了|완료",
  interrupted: "Interrupted|已中断|已中斷|中断|중단",
  failedTurn: "Failed|失败|失敗|失敗|실패",
  cancelledTurn: "Cancelled|已取消|已取消|キャンセル|취소",
  drops: "Cache drops|缓存下降|快取下降|キャッシュ低下|캐시 하락",
  rule: "A drop is a fall of ≥20 percentage points in cache hit rate between consecutive complete turns in the same chat, provider and model. Provider falls back to the chat setting.|相同会话、服务商和模型的相邻完整轮次，缓存命中率下降至少 20 个百分点时标记。缺少服务商时采用会话设置。|相同對話、供應商和模型的相鄰完整回合，快取命中率下降至少 20 個百分點時標記。未提供供應商時採用對話設定。|同じ会話・プロバイダー・モデルの連続した完全なターンでヒット率が20ポイント以上下がると表示。プロバイダー不明時は会話の設定を使用します。|같은 대화, 제공업체, 모델의 연속된 전체 턴 간 캐시 적중률이 20%p 이상 하락하면 표시합니다. 제공업체 정보가 없으면 대화 설정을 사용합니다.",
  health: "Model health|模型健康度|模型健康度|モデルの状態|모델 상태",
  completion: "Completed / known|完成 / 状态已知|完成 / 狀態已知|完了 / 状態判明|완료 / 상태 확인",
  latency: "Duration|总耗时|總耗時|所要時間|소요 시간",
  avgTtft: "Avg. TTFT|平均首字时间|平均首字時間|平均 TTFT|평균 TTFT",
  avgLatency: "Avg. duration|平均耗时|平均耗時|平均所要時間|평균 소요 시간",
  samples:
    "Parentheses show sample counts. Missing values are excluded. Cache rate is weighted by reported input tokens.|括号内为样本数，缺失值不参与计算。命中率按有缓存数据的输入 Token 加权。|括號內為樣本數，缺失值不參與計算。命中率按有快取資料的輸入 Token 加權。|括弧内はサンプル数。欠損値を除き、ヒット率は入力トークン数で加重します。|괄호 안은 표본 수입니다. 누락값은 제외하며 적중률은 입력 토큰 수로 가중합니다.",
  calendar: "Turn activity|轮次活动日历|回合活動日曆|ターンの活動日|턴 활동 달력",
  activeDays: "Active days|活跃天数|活躍天數|活動日数|활동 일수",
  streak: "Longest streak (days)|最长连续天数|最長連續天數|最長連続日数|최장 연속 일수",
  peak: "Peak turns/day|单日最多轮次|單日最多回合|最多ターン数／日|일일 최대 턴 수",
  openChat: "Open chat|打开会话|開啟對話|会話を開く|대화 열기",
  openFailed:
    "Could not open this chat.|无法打开该会话。|無法開啟此對話。|会話を開けませんでした。|대화를 열 수 없습니다.",
  previous: "Previous|上一页|上一頁|前へ|이전",
  next: "Next|下一页|下一頁|次へ|다음",
};

function statusLabel(t: UsageFormat["t"], status: string | null) {
  switch (status) {
    case "completed":
      return t("finished");
    case "failed":
      return t("failedTurn");
    case "interrupted":
      return t("interrupted");
    case "cancelled":
    case "canceled":
      return t("cancelledTurn");
    default:
      return status ?? t("unknown");
  }
}

type ExplorerProps = {
  requests: UsageRequest[];
  native: NativeData;
  format: UsageFormat;
  sinceDay: string;
  untilDay: string;
  download: (csv: string) => void;
};

function Calendar({
  calendar,
  format,
  selected,
  select,
}: {
  calendar: ReturnType<typeof activityCalendar>;
  format: UsageFormat;
  selected?: string;
  select: (day?: string) => void;
}) {
  const { t, number, locale } = format;
  const { days, active, peak, longest, offset } = calendar;
  const [hover, inspect] = useState<string>();
  const current =
    days.find((d) => d.day === (hover ?? selected)) ?? days.find((d) => d.turns === peak)!;
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const label = (d: typeof current) =>
    `${d.day} · ${t("turns")} ${number(d.turns)} · ${t("tokens")} ${d.missing === d.turns ? "—" : (d.partial ? "≈" : "") + number(d.tokens)}`;
  return (
    <section class="t3p-usage-calendar" aria-label={t("calendar")}>
      <div>
        <header>
          <strong>{t("calendar")}</strong>
          <span>
            {days[0].day} – {days[days.length - 1].day}
          </span>
        </header>
        <div class="t3p-usage-readout">{label(current)}</div>
        <div class="t3p-usage-week" onMouseLeave={() => inspect(undefined)}>
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i}>{weekday.format(Date.UTC(2024, 0, 1 + i))}</span>
          ))}
          {days.map((d, i) => {
            const level = d.turns ? Math.ceil((4 * d.turns) / peak) : 0;
            return (
              <button
                type="button"
                key={d.day}
                title={label(d)}
                aria-label={label(d)}
                aria-pressed={selected === d.day}
                data-level={level}
                style={{ gridColumnStart: i === 0 ? offset + 1 : undefined }}
                onMouseEnter={() => inspect(d.day)}
                onFocus={() => inspect(d.day)}
                onBlur={() => inspect(undefined)}
                onClick={() => select(selected === d.day ? undefined : d.day)}
              >
                <span>
                  <time dateTime={d.day}>{d.day.slice(8)}</time>
                  <b>{d.turns ? format.compact(d.turns) : "–"}</b>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <dl>
        {(
          [
            ["activeDays", active],
            ["streak", longest],
            ["peak", peak],
          ] as const
        ).map(([k, n]) => (
          <div key={k}>
            <dt>{t(k)}</dt>
            <dd>{number(n)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Health({ details, format }: { details: UsageRequest[]; format: UsageFormat }) {
  const { t, number, percent } = format;
  const rows = useMemo(() => modelHealth(details), [details]);
  const columns = [
    "model",
    "turns",
    "completion",
    "avgTtft",
    "avgLatency",
    "tokens",
    "read",
    "cache",
    "drops",
    "limited",
  ] as const;
  return (
    <>
      <p>{t("samples")}</p>
      <div class="t3p-usage-scroll">
        <table aria-label={t("health")}>
          <thead>
            <tr>
              {columns.map((k) => (
                <th key={k} scope="col">
                  {t(k)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">
                  {row.model ?? t("unknown")}
                  <small>{row.provider ?? t("unknown")}</small>
                </th>
                <td>{number(row.turns)}</td>
                <td>
                  {row.knownStatus ? `${number(row.completed)} / ${number(row.knownStatus)}` : "—"}
                </td>
                {[row.ttft, row.latency, row.tokens, row.cache].map((m, i) => (
                  <td key={i}>
                    {m.samples ? (
                      <>
                        {i < 2 ? formatTtft(m.mean) : number(m.sum)}{" "}
                        <span>({number(m.samples)})</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                ))}
                <td>{row.cacheRate === null ? "—" : percent(row.cacheRate)}</td>
                <td>{number(row.drops)}</td>
                <td>{number(row.partial)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const pageSize = 50;
function RequestTable({
  requests,
  native,
  format,
}: Pick<ExplorerProps, "requests" | "native" | "format">) {
  const { t, locale, number, percent } = format;
  const [page, setPage] = useState(0);
  const [failed, fail] = useState(false);
  const pages = Math.ceil(requests.length / pageSize);
  const current = Math.min(page, pages - 1);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" });
  const columns = [
    "session",
    "completed",
    "status",
    "model",
    "latency",
    "turnInput",
    "read",
    "cache",
    "drops",
    "output",
    "tokens",
  ] as const;
  const environments = new Map(native.environments.map((e) => [e.id, e]));
  return (
    <>
      <header>
        <strong>
          {t("requests")} · {number(requests.length)}
        </strong>
        {pages > 1 && (
          <>
            <button type="button" disabled={!current} onClick={() => setPage(current - 1)}>
              {t("previous")}
            </button>
            <span>
              {current + 1} / {pages}
            </span>
            <button
              type="button"
              disabled={current === pages - 1}
              onClick={() => setPage(current + 1)}
            >
              {t("next")}
            </button>
          </>
        )}
      </header>
      {failed && <p role="alert">{t("openFailed")}</p>}
      <div class="t3p-usage-scroll" key={current}>
        <table aria-label={t("requests")}>
          <thead>
            <tr>
              {columns.map((k) => (
                <th scope="col" key={k}>
                  {t(k)}
                  {k === "model" && " · TTFT"}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {requests.slice(current * pageSize, (current + 1) * pageSize).map((r) => {
              const env = r.environmentId && environments.get(r.environmentId);
              const title = `${r.title}\n${r.threadId}\n${r.turnId}`;
              return (
                <tr key={JSON.stringify([r.thread, r.turnId])}>
                  <th scope="row" title={title}>
                    {env && env.connected ? (
                      <button
                        type="button"
                        aria-label={`${t("openChat")} · ${r.title}`}
                        onClick={() => {
                          fail(false);
                          void native.openThread(env.id, r.threadId).catch(() => fail(true));
                        }}
                      >
                        {r.title}
                      </button>
                    ) : (
                      r.title
                    )}
                    <small>
                      {env && `${env.label || env.id} · `}
                      {r.project ?? t("unknown")}
                    </small>
                  </th>
                  <td title={r.turnId}>{date.format(r.at)}</td>
                  <td>{statusLabel(t, r.status)}</td>
                  <td>
                    {r.model ?? t("unknown")} · {formatTtft(r.ttftMs)}
                    <small>{r.provider ?? t("unknown")}</small>
                  </td>
                  <td>{formatTtft(r.latencyMs)}</td>
                  <td>{r.input === null ? "—" : number(r.input)}</td>
                  <td>{r.cache === null ? "—" : number(r.cache)}</td>
                  <td>{r.cacheRate === null ? "—" : percent(r.cacheRate)}</td>
                  <td>
                    {r.cacheDrop === null
                      ? "—"
                      : `${percent((r.cacheRate ?? 0) + r.cacheDrop)} → ${percent(r.cacheRate ?? 0)}`}
                  </td>
                  <td>{r.output === null ? "—" : number(r.output)}</td>
                  <td>{r.tokens === null ? "—" : (r.partial ? "≈" : "") + number(r.tokens)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function UsageExplorer({
  requests,
  native,
  format,
  sinceDay,
  untilDay,
  download,
}: ExplorerProps) {
  const { t, number } = format;
  const [filter, setFilter] = useState<UsageFilter>({});
  const [selected, select] = useState<string>();
  const [group, setGroup] = useState<Group | "health">("health");
  const matches = useMemo(() => filterRequests(requests, filter), [requests, filter]);
  const calendar = useMemo(
    () => activityCalendar(matches, { sinceDay, untilDay }),
    [matches, sinceDay, untilDay],
  );
  const details = useMemo(
    () => (selected ? filterRequests(matches, { day: selected }) : matches),
    [matches, selected],
  );
  const local = useMemo(
    () => summarizeTurns(details, group === "health" ? "model" : group),
    [details, group],
  );
  const reset = (next: UsageFilter) => {
    setFilter(next);
    select(undefined);
  };
  const fields = ["projectKey", "provider", "model", "status"] as const;
  const options = useMemo(
    () =>
      fields.map((key) => {
        const values = new Map<string | null, string>();
        for (const row of requests) {
          const value = row[key];
          if (values.has(value)) continue;
          const env =
            row.environmentId && native.environments.find((e) => e.id === row.environmentId);
          const name =
            key === "projectKey"
              ? [row.project ?? t("unknown"), env && (env.label || env.id)]
                  .filter(Boolean)
                  .join(" · ")
              : key === "status"
                ? statusLabel(t, value)
                : (value ?? t("unknown"));
          values.set(value, name);
        }
        return [...values].sort((a, b) => a[1].localeCompare(b[1]));
      }),
    [requests, native.environments, format],
  );
  if (!requests.length) return <p>{t("empty")}</p>;
  return (
    <div class="t3p-explorer">
      <header class="t3p-usage-filters">
        {fields.map((key, i) => (
          <label key={key}>
            {t(key === "projectKey" ? "project" : key)}
            <select
              value={JSON.stringify(filter[key]) ?? ""}
              onChange={(e) =>
                reset({
                  ...filter,
                  [key]: e.currentTarget.value ? JSON.parse(e.currentTarget.value) : undefined,
                })
              }
            >
              <option value="">{t("all")}</option>
              {options[i].map(([value, label]) => (
                <option key={JSON.stringify(value)} value={JSON.stringify(value)}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ))}
        <input
          type="search"
          placeholder={t("search")}
          aria-label={t("search")}
          value={filter.search ?? ""}
          onInput={(e) => reset({ ...filter, search: e.currentTarget.value })}
        />
        <label>
          <input
            type="checkbox"
            checked={!!filter.drops}
            onChange={(e) => reset({ ...filter, drops: e.currentTarget.checked })}
          />
          {t("drops")}
        </label>
        <button type="button" onClick={() => reset({})}>
          {t("reset")}
        </button>
      </header>
      <p>{t("rule")}</p>
      {untilDay !== sinceDay && (
        <Calendar calendar={calendar} selected={selected} select={select} format={format} />
      )}
      <header>
        <div class="t3p-usage-options">
          {(["health", "project", "model"] as const).map((k) => (
            <button type="button" key={k} aria-pressed={group === k} onClick={() => setGroup(k)}>
              {t(k)}
            </button>
          ))}
        </div>
        {selected && (
          <button type="button" onClick={() => select(undefined)}>
            {selected} ×
          </button>
        )}
        <button
          type="button"
          disabled={!details.length}
          onClick={() => download(localUsageCsv(local))}
        >
          {t("localCsv")}
        </button>
      </header>
      {local.missing > 0 && <p>{t("omitted", { count: number(local.missing) })}</p>}
      {!details.length ? (
        <p>{t("noRecords")}</p>
      ) : (
        <>
          {group === "health" ? (
            <Health details={details} format={format} />
          ) : (
            local.entries.length > 0 && (
              <div class="t3p-usage-scroll" key={group}>
                <table aria-label={`${t("history")} · ${t(group)}`}>
                  <thead>
                    <tr>
                      {([group, "turns", "tokens", "limited"] as const).map((k) => (
                        <th key={k} scope="col">
                          {t(k)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {local.entries.map((row) => (
                      <tr key={row.key ?? ""}>
                        <th scope="row">{row.name ?? t("unknown")}</th>
                        <td>{number(row.turns)}</td>
                        <td>{number(row.tokens)}</td>
                        <td>{number(row.partial)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">{t("total")}</th>
                      <td>{number(local.total.turns)}</td>
                      <td>{number(local.total.tokens)}</td>
                      <td>{number(local.total.partial)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )
          )}
          <RequestTable
            key={JSON.stringify([filter, selected])}
            requests={details}
            native={native}
            format={format}
          />
        </>
      )}
    </div>
  );
}
