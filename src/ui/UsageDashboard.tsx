import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  environmentTotals,
  periodRange,
  providerUsage,
  requestUsage,
  subscribeUsage,
  usageRequests,
  usageCsv,
  loadUsageHistory,
  type HistoryBatch,
  type Period,
  type UsageReport,
  type UsageTotals,
} from "../core/usage.ts";
import type { TranslatorFn } from "../core/types.ts";
import { currencies, type Enhancements } from "../core/preferences.ts";
import { safeCall } from "../core/rpc.ts";
import type { Hud } from "./App.tsx";
import { explorerLabels, UsageExplorer } from "./UsageExplorer.tsx";
import { translations } from "./i18n.ts";
import { openUsage } from "./settings-navigation.ts";
import { throttle } from "./throttle.ts";
import "./usage.css";

const copy = {
  currency: "Display currency|显示币种|顯示幣別|表示通貨|표시 통화",
  exchange: "Exchange rate|汇率|匯率|為替レート|환율",
  perDollar: "Rate per USD|每美元兑换|每美元兌換|1 USD あたり|1달러당",
  manual: "Manual rate|手动汇率|手動匯率|手動レート|수동 환율",
  tokenShare: "Token share|Token 占比|Token 佔比|トークン比率|토큰 비율",
  costShare: "Cost share|费用占比|費用佔比|費用比率|비용 비율",
  refreshFailed:
    "Refresh failed. Check the connection and retry.|刷新失败，请检查连接后重试。|重新整理失敗，請檢查連線後重試。|更新できません。接続を確認してください。|새로고침 실패. 연결을 확인하고 다시 시도하세요.",
  ...explorerLabels,
  connectedEnvs:
    "Connected environments|已连接环境汇总|已連線環境彙總|接続環境の集計|연결된 환경 요약",
  envScope:
    "Sums available reports for the same dates and time zone. Shared usage files may be counted twice.|仅合计日期与时区相同的可用报表。跨环境共享用量文件可能重复计入。|僅合計日期與時區相同的可用報表。跨環境共用用量檔案可能重複計入。|同じ期間・タイムゾーンの取得済み集計のみ合算。共有ファイルは重複する場合があります。|기간과 시간대가 같은 보고서만 합산합니다. 공유 사용량 파일이 중복 집계될 수 있습니다.",
  partialReport: "Partial coverage|覆盖不完整|涵蓋範圍不完整|一部のみ|일부만 포함",
  title: "T3 usage|T3 用量|T3 用量|T3 使用量|T3 사용량",
  today: "Today|今天|今天|今日|오늘",
  week: "This week|本周|本週|今週|이번 주",
  seven: "Last 7 days|近 7 天|近 7 天|過去7日間|최근 7일",
  thirty: "Last 30 days|近 30 天|近 30 天|過去30日間|최근 30일",
  environment: "Environment|环境|環境|環境|환경",
  refresh: "Refresh|刷新|重新整理|更新|새로고침",
  retry: "Retry|重试|重試|再試行|다시 시도",
  csv: "Export CSV|导出 CSV|匯出 CSV|CSV を出力|CSV 내보내기",
  localCsv: "Export turn CSV|导出轮次 CSV|匯出回合 CSV|ターン CSV を出力|턴 CSV 내보내기",
  collect:
    "Load usage from {count} chats|载入 {count} 个会话的用量|載入 {count} 個對話的用量|{count} 件の使用量を読み込む|대화 {count}개 사용량 불러오기",
  progress:
    "{done}/{count} chats loaded · {failed} failed|已载入 {done}/{count} 个会话 · 失败 {failed} 个|已載入 {done}/{count} 個對話 · 失敗 {failed} 個|{done}/{count} 件を読み込み · {failed} 件失敗|{done}/{count}개 불러옴 · {failed}개 실패",
  stop: "Cancel|取消|取消|キャンセル|취소",
  cancelled: "Cancelled|已取消|已取消|キャンセル済み|취소됨",
  scope:
    "Reads recent turns from the selected environment. Older turns may be missing.|按需读取所选环境中近期更新会话的轮次，较早的轮次可能缺失。|按需讀取所選環境中近期更新對話的回合，較早的回合可能缺失。|選択中の環境の最近のターンを読み込みます。古いターンが含まれない場合があります。|선택한 환경의 최근 턴을 읽습니다. 이전 턴은 누락될 수 있습니다.",
  completed: "Completed|完成时间|完成時間|完了時刻|완료 시각",
  turnInput: "Input|输入|輸入|入力|입력",
  downloadFailed:
    "CSV download failed.|CSV 下载失败。|CSV 下載失敗。|CSV のダウンロードに失敗しました。|CSV 다운로드에 실패했습니다.",
  updated: "Read {time}|读取于 {time}|讀取於 {time}|取得日時 {time}|조회 시간 {time}",
  loading:
    "Reading provider usage…|正在读取服务商用量…|正在讀取供應商用量…|プロバイダーの使用量を取得中…|제공업체 사용량을 불러오는 중…",
  disconnected:
    "Disconnected. Reconnect this environment in T3 or choose another.|连接已断开。请在 T3 重新连接该环境或切换环境。|連線已中斷。請在 T3 重新連線或切換環境。|接続が切れました。T3 で再接続するか別の環境を選択してください。|연결이 끊겼습니다. T3에서 다시 연결하거나 다른 환경을 선택하세요.",
  unavailable:
    "No T3 environment available. Check your T3 connection.|暂无可用环境。请检查 T3 连接。|沒有可用的環境。請檢查 T3 連線。|利用可能な環境がありません。T3 の接続を確認してください。|사용 가능한 환경이 없습니다. T3 연결을 확인하세요.",
  snapshot:
    "Showing the last observed T3 summary. Environment unknown, date coverage may be partial.|显示最近收到的 T3 用量快照，环境未知，日期范围可能不完整。|顯示最近收到的 T3 用量快照，環境未知，日期範圍可能不完整。|最後に取得した T3 の集計です。環境は不明で、期間の一部のみの可能性があります。|마지막으로 수신한 T3 요약입니다. 환경이 불명확하며 일부 날짜가 누락될 수 있습니다.",
  failed:
    "T3 could not load usage for these dates.|无法从 T3 读取这段时间的用量。|無法從 T3 讀取這段期間的用量。|この期間の使用量を T3 から取得できませんでした。|이 기간의 T3 사용량을 불러오지 못했습니다.",
  none: "No provider records for these dates. Try a longer period.|这段时间没有服务商记录。可扩大时间范围。|這段期間沒有供應商紀錄。可延長查詢期間。|この期間の利用記録がありません。期間を広げてください。|이 기간에 제공업체 기록이 없습니다. 기간을 늘려 보세요.",
  missing:
    "T3 found no usage files in this environment.|T3 在该环境中未找到用量文件。|T3 在此環境中找不到用量檔案。|この環境に使用量ファイルがありません。|이 환경에서 사용량 파일을 찾지 못했습니다.",
  incomplete:
    "Some usage records could not be read. Totals may be incomplete.|部分用量读取失败，合计可能不完整。|部分用量讀取失敗，合計可能不完整。|一部を読み込めず、合計に漏れがある可能性があります。|일부 기록을 읽지 못해 합계가 불완전할 수 있습니다.",
  scanning:
    "T3 is scanning usage files. Refresh to get the latest totals.|T3 正在扫描用量文件。请刷新以获取最新统计。|T3 正在掃描用量檔案。請重新整理以取得最新統計。|T3 が使用量を集計中です。更新して最新の値を取得してください。|T3에서 사용량을 집계하고 있습니다. 새로고침하여 최신 합계를 확인하세요.",
  access:
    "Usage files need permission for {providers}.|读取以下服务商的用量文件需要授权：{providers}。|讀取以下供應商的用量檔案需要授權：{providers}。|{providers} の使用量ファイルにアクセス許可が必要です。|{providers} 사용량 파일에 대한 권한이 필요합니다.",
  open: "Open T3 Usage|打开 T3 用量页|開啟 T3 用量頁|T3 の使用量を開く|T3 사용량 열기",
  filtered: "Model filter applied|已筛选模型|已篩選模型|モデル絞り込みあり|모델 필터 적용됨",
  model: "Model|模型|模型|モデル|모델",
  provider: "Provider|服务商|供應商|プロバイダー|제공업체",
  day: "Date|日期|日期|日付|날짜",
  project: "Project|项目|專案|プロジェクト|프로젝트",
  turns: "Turns|轮次|回合|ターン数|턴 수",
  records: "Records|记录数|紀錄數|記録数|기록 수",
  tokens: "Tokens|Token 数|Token 數|トークン数|토큰 수",
  total: "Total|合计|合計|合計|합계",
  cost: "Cost (USD)|费用 (USD)|費用 (USD)|料金 (USD)|비용 (USD)",
  input: "Uncached input|未缓存输入|未快取輸入|未キャッシュ入力|미캐시 입력",
  read: "Cache read|缓存读取|快取讀取|キャッシュ読取|캐시 읽기",
  write: "Cache write|缓存写入|快取寫入|キャッシュ書込|캐시 쓰기",
  output: "Output|输出|輸出|出力|출력",
  cache: "Cache hit rate|输入缓存命中率|輸入快取命中率|キャッシュヒット率|캐시 적중률",
  daily: "Daily usage|每日用量|每日用量|日別使用量|일별 사용량",
  noRecords: "No records|无记录|無紀錄|記録なし|기록 없음",
  unpriced: "Unpriced|未定价|未定價|料金不明|가격 미정",
  partial:
    "* Priced records only · {count} unpriced|* 仅含已定价记录，{count} 条未定价|* 僅含已定價紀錄，{count} 筆未定價|* 料金判明分のみ（{count} 件不明）|* 가격 확인분만 포함 · {count}건 가격 미정",
  estimated:
    "≈ Includes T3 estimates|≈ 含 T3 估算费用|≈ 含 T3 估算費用|≈ T3 推定額を含む|≈ T3 추정치 포함",
  history: "Local HUD history|HUD 本地历史|HUD 本機紀錄|HUD ローカル履歴|HUD 로컬 기록",
  unknown: "Unknown|未知|未知|不明|알 수 없음",
  local:
    "Finished turns in visited threads and recent HUD history across environments. Counted separately. Weeks start Monday.|单独统计所有环境中已访问会话和 HUD 近期历史的已结束轮次。每周从周一开始。|單獨統計所有環境中已造訪對話和 HUD 近期紀錄的已結束回合。每週從週一開始。|全環境の閲覧済みスレッドと最近の HUD 履歴の終了済みターンを別集計します。週は月曜始まりです。|모든 환경에서 방문한 스레드와 최근 HUD 기록의 종료된 턴을 별도로 집계합니다. 한 주는 월요일부터 시작합니다.",
  limited: "Partial or estimated|不完整或估算|不完整或估算|一部のみ・推定|부분 또는 추정",
  omitted:
    "Token totals exclude {count} turns with no token data.|Token 合计不含 {count} 个缺少用量的轮次。|Token 合計不含 {count} 個缺少用量的回合。|トークン合計は使用量不明の {count} ターンを除きます。|토큰 합계에서 사용량이 없는 턴 {count}개를 제외했습니다.",
  empty:
    "No turn usage recorded. Open a thread with finished turns to load its history.|暂无轮次用量。打开有已完成轮次的会话即可加载历史。|尚無回合用量。開啟有已完成回合的對話即可載入紀錄。|ターン使用量がありません。完了済みターンのあるスレッドを開くと履歴を読み込めます。|턴 사용량이 없습니다. 완료된 턴이 있는 스레드를 열어 기록을 불러오세요.",
};
const messages = translations(copy);
type Translate = TranslatorFn<keyof typeof copy>;
type Dimension = "model" | "provider" | "day";
type Measure = "tokens" | "cost";
const parts = ["input", "read", "write", "output"] as const;

function options<T extends Period | Dimension | Measure>(
  t: Translate,
  choices: T[],
  value: T,
  select: (option: T) => void,
) {
  return (
    <div class="t3p-usage-options">
      {choices.map((option) => (
        <button
          type="button"
          key={option}
          aria-pressed={option === value}
          onClick={() => select(option)}
        >
          {t(option)}
        </button>
      ))}
    </div>
  );
}

type Currency = Enhancements["currency"];
type Rate = { currency: Currency; rate: number; date?: string };
const rateKey = (currency: Currency) => "t3hud.rate.v1." + currency;
const validRate = (rate: unknown): rate is number =>
  typeof rate === "number" && Number.isFinite(rate) && rate > 0 && rate <= 1e6;
function useCurrency(host: Hud["host"]) {
  const currency = host.getOptions().currency;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const quote = useMemo<Rate | null>(() => {
    if (currency === "USD") return { currency, rate: 1 };
    const cached = safeCall(() => JSON.parse(host.storage?.getItem(rateKey(currency)) || "null"));
    return cached?.currency === currency &&
      validRate(cached.rate) &&
      (cached.date === undefined || typeof cached.date === "string")
      ? cached
      : null;
  }, [currency, host]);
  const [active, change] = useState<Rate | null>(quote);
  useLayoutEffect(() => {
    setError(false);
    setPending(false);
    change(quote);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [quote, currency]);
  function save(rate: number, date?: string) {
    const value = { currency, rate, date };
    safeCall(() => host.storage?.setItem(rateKey(currency), JSON.stringify(value)));
    change(value);
    setError(false);
  }
  async function refresh() {
    if (request.current || currency === "USD") return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(false);
    try {
      const response = await fetch("https://api.frankfurter.dev/v2/rate/USD/" + currency, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      });
      if (!response.ok) throw new Error("Rate unavailable");
      const data = await response.json();
      if (
        data?.base !== "USD" ||
        data.quote !== currency ||
        !validRate(data.rate) ||
        !/^\d{4}-\d\d-\d\d$/.test(data.date)
      )
        throw new Error("Invalid rate");
      if (!controller.signal.aborted) save(data.rate, data.date);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }
  const rate = active?.currency === currency ? active : quote;
  return { currency, rate, pending, error, save, refresh };
}

function formats(translate: Translate, locale: string | undefined, quote: Rate | null) {
  const currency = quote?.currency ?? "USD",
    rate = quote?.rate ?? 1;
  const t: Translate = (key, params) =>
    key === "cost" ? translate(key, params).replace("USD", currency) : translate(key, params);
  const number = new Intl.NumberFormat(locale).format;
  const compact = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumSignificantDigits: 3,
  }).format;
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 })
    .format;
  const dollars = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format;
  const price = ({ usd, records, estimated, partial }: UsageTotals) => {
    if (!records) return "—";
    if (usd === null) return t("unpriced");
    const amount = usd * rate;
    const value = amount > 0 && amount < 0.0001 ? `<${dollars(0.0001)}` : dollars(amount);
    return `${estimated ? "≈" : ""}${value}${partial ? "*" : ""}`;
  };
  return { t, locale, number, percent, price, compact, currency, rate };
}
export type UsageFormat = ReturnType<typeof formats>;

function DailyChart({ days, format }: { days: UsageReport["days"]; format: UsageFormat }) {
  const { t, number, price, compact } = format;
  const [measure, select] = useState<Measure>("tokens");
  const [selected, inspect] = useState<number | null>(null);
  const value = (day: UsageTotals) =>
    !day.records ? -1 : measure === "tokens" ? day.tokens : (day.usd ?? -1) * format.rate;
  const peak = days.reduce((best, day, i) => (value(day) > value(days[best]) ? i : best), 0);
  const max = value(days[peak]);
  const label = (day: UsageReport["days"][number]) =>
    !day.records
      ? `${day.name} · ${t("noRecords")}`
      : `${day.name} · ${number(day.tokens)} ${t("tokens")} · ${price(day)}${day.usd === null ? "" : " " + format.currency}`;
  const active =
    selected ??
    (max < 0
      ? Math.max(
          0,
          days.findIndex((day) => day.records > 0),
        )
      : peak);
  return (
    <div class="t3p-usage-chart">
      <header>
        <strong>{t("daily")}</strong>
        {options<Measure>(t, ["tokens", "cost"], measure, select)}
      </header>
      <div class="t3p-usage-readout">{label(days[active])}</div>
      <div class="t3p-usage-plot">
        {max > 0 && (
          <div class="t3p-usage-axis" aria-hidden="true">
            <span>{compact(max)}</span>
            <span>{compact(max / 2)}</span>
            <span>0</span>
          </div>
        )}
        <div
          class="t3p-usage-bars"
          role="group"
          aria-label={`${t("daily")} · ${t(measure)}`}
          onMouseLeave={() => inspect(null)}
        >
          {days.map((day, i) => {
            const tick =
              days.length <= 7 || (i % 7 === 0 && i < days.length - 4) || i === days.length - 1;
            const amount = value(day);
            return (
              <button
                type="button"
                key={day.name}
                aria-label={label(day)}
                data-current={active === i}
                tabIndex={i === active ? 0 : -1}
                onMouseEnter={() => inspect(i)}
                onFocus={() => inspect(i)}
                onClick={() => inspect(i)}
                onBlur={() => inspect(null)}
                onKeyDown={(event) => {
                  const target =
                    event.key === "ArrowLeft"
                      ? event.currentTarget.previousElementSibling
                      : event.key === "ArrowRight"
                        ? event.currentTarget.nextElementSibling
                        : null;
                  if (target instanceof HTMLElement) {
                    event.preventDefault();
                    target.focus();
                  }
                }}
              >
                {amount > 0 ? (
                  <span style={{ height: `${(100 * amount) / max}%` }} />
                ) : (
                  <small>{amount < 0 ? "—" : "0"}</small>
                )}
                {tick && <time dateTime={day.name}>{day.name.slice(5).replace("-", "/")}</time>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ProviderReport({ data, format }: { data: UsageReport; format: UsageFormat }) {
  const { t, number, percent, price, locale } = format;
  const [dimension, group] = useState<Dimension>("model");
  const { total, days, access, readAt, timeZone, filtered } = data;
  const rows = { model: data.entries, provider: data.providers, day: days }[dimension];
  const columns = [
    dimension,
    "tokens",
    "tokenShare",
    "cost",
    "costShare",
    ...parts,
    "records",
  ] as const;
  const inputs = total.input + total.read + total.write;
  return (
    <>
      <p>
        {[
          data.from === data.to ? data.from : `${data.from} – ${data.to}`,
          timeZone,
          t("updated", {
            time: new Date(readAt).toLocaleString(locale, {
              dateStyle: "short",
              timeStyle: "short",
              timeZone,
            }),
          }),
          filtered && t("filtered"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {!!access.length && (
        <p role="status">
          {t("access", { providers: access.join(", ") })}{" "}
          <a href="/usage" onClick={openUsage}>
            {t("open")}
          </a>
        </p>
      )}
      {data.incomplete && <p role="status">{t("incomplete")}</p>}
      {data.refreshing && <p role="status">{t("scanning")}</p>}
      {!total.records ? (
        !access.length &&
        !data.incomplete &&
        !data.refreshing && <p role="status">{t(data.missing ? "missing" : "none")}</p>
      ) : (
        <>
          <dl class="t3p-usage-summary">
            <div>
              <dt>{t("tokens")}</dt>
              <dd>{number(total.tokens)}</dd>
            </div>
            <div>
              <dt>{t("cost")}</dt>
              <dd>{price(total)}</dd>
            </div>
            <div>
              <dt>{t("cache")}</dt>
              <dd>{inputs ? percent(total.read / inputs) : "—"}</dd>
            </div>
          </dl>
          <dl class="t3p-usage-details">
            {parts.map((part) => (
              <div key={part}>
                <dt>{t(part)}</dt>
                <dd>{number(total[part])}</dd>
              </div>
            ))}
          </dl>
          {(total.estimated || total.partial) && (
            <p>
              {total.estimated && t("estimated")}{" "}
              {total.partial && t("partial", { count: number(total.unpriced) })}
            </p>
          )}
          {days.length > 1 && <DailyChart days={days} format={format} />}
          <header>
            {options<Dimension>(t, ["model", "provider", "day"], dimension, group)}
            <span>
              {t("records")} · {number(total.records)}
            </span>
          </header>
          <div class="t3p-usage-scroll" key={dimension}>
            <table aria-label={`${t("title")} · ${t(dimension)}`}>
              <thead>
                <tr>
                  {columns.map((key) => (
                    <th scope="col" key={key}>
                      {t(key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.name}>
                    <th scope="row">{row.name}</th>
                    {row.records ? (
                      <>
                        <td>{number(row.tokens)}</td>
                        <td>{total.tokens ? percent(row.tokens / total.tokens) : "—"}</td>
                        <td>{price(row)}</td>
                        <td>
                          {row.usd !== null && total.usd ? percent(row.usd / total.usd) : "—"}
                        </td>
                        {parts.map((part) => (
                          <td key={part}>{number(row[part])}</td>
                        ))}
                        <td>{number(row.records)}</td>
                      </>
                    ) : (
                      <td colSpan={columns.length - 1}>{t("noRecords")}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function ConnectedSummary({
  native,
  format,
  selected,
  data,
  sinceDay,
  untilDay,
  revision,
}: {
  native: Hud["native"];
  format: UsageFormat;
  selected?: string;
  data?: UsageReport | null;
  sinceDay: string;
  untilDay: string;
  revision: number;
}) {
  const { t, number, price } = format;
  const [open, toggle] = useState(false);
  const [others, update] = useState(new Map<string, UsageReport | null>());
  const connected = native.environments.filter((e) => e.connected);
  const ids = JSON.stringify(connected.map((e) => e.id));
  // The environment list can refresh on every shell update. Restart only for identity changes.
  useLayoutEffect(() => {
    update(new Map());
    if (!open) return;
    const stops = connected
      .filter((e) => e.id !== selected)
      .map((e) =>
        requestUsage(native, e.id, { sinceDay, untilDay }, false, (report) => {
          update((previous) => new Map(previous).set(e.id, report));
        }),
      );
    return () => stops.forEach((stop) => stop());
  }, [native, ids, selected, open, sinceDay, untilDay, revision]);

  const reports = new Map(others);
  if (selected && data !== undefined && connected.some((e) => e.id === selected))
    reports.set(selected, data);
  const summary = reports.size === connected.length && environmentTotals(reports);
  const cells = (v: UsageTotals) => (
    <>
      <td>{number(v.records)}</td>
      <td>{number(v.tokens)}</td>
      <td>{number(v.read)}</td>
      <td>{price(v)}</td>
    </>
  );
  return (
    <details class="t3p-usage-environments" onToggle={(event) => toggle(event.currentTarget.open)}>
      <summary>
        {t("connectedEnvs")} · {connected.length}
      </summary>
      {open && (
        <>
          <p>{t("envScope")}</p>
          <div class="t3p-usage-scroll">
            <table aria-label={t("connectedEnvs")}>
              <thead>
                <tr>
                  {(["environment", "records", "tokens", "read", "cost"] as const).map((k) => (
                    <th key={k} scope="col">
                      {t(k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {connected.map((env) => {
                  const row = reports.get(env.id);
                  return (
                    <tr key={env.id}>
                      <th scope="row">
                        {env.label || env.id}
                        {row && (
                          <small>
                            {[
                              row.timeZone,
                              row.filtered && t("filtered"),
                              row.refreshing && t("scanning"),
                              row.missing && t("missing"),
                              (row.incomplete || row.access.length > 0) && t("partialReport"),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        )}
                      </th>
                      {row ? (
                        cells(row.total)
                      ) : (
                        <td colSpan={4}>{t(row === undefined ? "loading" : "failed")}</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {summary && (
                <tfoot>
                  <tr>
                    <th scope="row">
                      {t("total")} · {summary.available}/{connected.length}
                      {summary.incomplete && <small>{t("partialReport")}</small>}
                    </th>
                    {cells(summary.total)}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {summary && (
            <p>
              {summary.total.estimated && t("estimated")}{" "}
              {summary.total.partial && t("partial", { count: number(summary.total.unpriced) })}
            </p>
          )}
        </>
      )}
    </details>
  );
}

function downloadCsv(name: string, csv: string) {
  const link = document.createElement("a");
  link.download = name;
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  link.href = url;
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  link.click();
}

export function UsageDashboard({ host, store, native, focusThreadId }: Hud) {
  const t = useMemo(() => host.createTranslator(messages), [host]);
  const [period, setPeriod] = useState<Period>("seven");
  const [choice, choose] = useState<string>();
  const [localVersion, update] = useState(0);
  const [revision, reload] = useState(0);
  const [data, setData] = useState<UsageReport | null>();
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [loaded, setLoaded] = useState<HistoryBatch>();
  const [progress, setProgress] = useState<{
    count: number;
    done: number;
    failed: number;
    busy: boolean;
    cancelled?: boolean;
  }>();
  const batch = useRef<AbortController | null>(null);
  const force = useRef(false);
  useEffect(() => {
    const render = throttle(() => update((n) => n + 1), 250);
    const off = subscribeUsage(store, render);
    const stop = native.subscribe(render);
    const locale = host.host.onLocaleChange(render);
    const timer = window.setInterval(render, 60000);
    render();
    return () => {
      off();
      stop();
      locale();
      window.clearInterval(timer);
      render.cancel();
    };
  }, [native, store, host]);
  const envs = native.environments;
  const current = native.threads.find(
    (row) => row.id === (focusThreadId ?? host.getActiveThreadId()),
  );
  const env =
    envs.find((e) => e.id === (choice ?? current?.environmentId)) ??
    envs.find((e) => e.connected) ??
    envs[0];
  const id = env?.id;
  const connected = native.ready && env?.connected;
  const { sinceDay, untilDay } = periodRange(store.now(), period);
  const candidates = useMemo(() => {
    const start = new Date(`${sinceDay}T00:00:00`).getTime();
    const seen = new Set<string>(),
      ambiguous = new Set<string>();
    for (const row of native.threads) {
      if (seen.has(row.id)) ambiguous.add(row.id);
      seen.add(row.id);
    }
    return native.threads.filter(
      (row) =>
        row.environmentId === id &&
        !row.archived &&
        row.updatedAt >= start &&
        !ambiguous.has(row.id),
    );
  }, [native.threads, id, sinceDay]);
  useLayoutEffect(() => {
    setLoaded(undefined);
    setProgress(undefined);
    return () => {
      batch.current?.abort();
      batch.current = null;
    };
  }, [id, sinceDay, untilDay]);
  async function collect() {
    if (batch.current) {
      batch.current.abort();
      return;
    }
    const ctl = new AbortController();
    batch.current = ctl;
    const count = candidates.length;
    const report = (done: number, failed: number) => {
      if (batch.current === ctl) setProgress({ done, failed, count, busy: true });
    };
    report(0, 0);
    const data = await loadUsageHistory(native, candidates, ctl.signal, report);
    if (batch.current !== ctl) return;
    batch.current = null;
    setLoaded(data);
    setProgress(
      (previous) => previous && { ...previous, busy: false, cancelled: ctl.signal.aborted },
    );
  }
  useLayoutEffect(() => {
    setData(undefined);
    setDownloadFailed(false);
    const refresh = force.current;
    force.current = false;
    if (!id || !connected) return;
    const range = { sinceDay, untilDay };
    let stopRefresh: (() => void) | undefined;
    const stop = requestUsage(native, id, range, refresh, (report) => {
      // A first read can be provisional. Wait once for the scan without polling or
      // repeatedly prompting for permission. Keep any provisional records visible.
      setData(report);
      if (report?.refreshing && !refresh && !report.access.length) {
        stopRefresh = requestUsage(native, id, range, true, (next) =>
          setData(next ?? { ...report, refreshing: false, incomplete: true }),
        );
      }
    });
    return () => {
      stop();
      stopRefresh?.();
    };
  }, [native, id, connected, sinceDay, untilDay, revision]);
  const locale = globalThis.T3CodePluginHostFactory?.resolveDictionaryLocale(
    host.getLocale(),
    messages,
  );
  const fx = useCurrency(host);
  const format = useMemo(() => formats(t, locale, fx.rate), [t, locale, fx.rate]);
  const requests = useMemo(
    () => usageRequests(store, period, native.threads, loaded),
    [store, period, native.threads, loaded, localVersion, sinceDay, untilDay],
  );
  const loading = connected && data === undefined;
  // Unsupported builds can still observe the T3 Usage page. Never substitute a passive
  // snapshot for a known environment, even if the last native read failed.
  const fallback = !native.ready && !env ? providerUsage(store, period) : undefined;
  return (
    <section class="t3p-usage" aria-label={t("title")}>
      <header>
        <strong>{t("title")}</strong>
        {options<Period>(t, ["today", "week", "seven", "thirty"], period, setPeriod)}
      </header>
      <header class="t3p-currency">
        <label>
          {t("currency")}{" "}
          <select
            value={fx.currency}
            onChange={(e) => host.setOptions({ currency: e.currentTarget.value as Currency })}
          >
            {currencies.map((iso) => (
              <option value={iso} key={iso}>
                {iso}
              </option>
            ))}
          </select>
        </label>
        {fx.currency !== "USD" && (
          <>
            <label>
              {t("perDollar")}{" "}
              <input
                type="number"
                step="any"
                min="0"
                max="1000000"
                disabled={fx.pending}
                value={fx.rate?.rate ?? ""}
                placeholder={t("manual")}
                onChange={(e) => {
                  const input = e.currentTarget;
                  if (validRate(input.valueAsNumber)) fx.save(input.valueAsNumber);
                  else input.value = String(fx.rate?.rate ?? "");
                }}
              />
            </label>
            <button type="button" disabled={fx.pending} onClick={() => void fx.refresh()}>
              {t(fx.pending ? "loading" : "refresh")} · Frankfurter
            </button>
            <span>{fx.rate?.date || (fx.rate ? t("manual") : t("cost"))}</span>
          </>
        )}
      </header>
      {fx.error && <p role="alert">{t("refreshFailed")}</p>}
      <header>
        {env && (
          <select
            aria-label={t("environment")}
            value={env.id}
            onChange={(event) => choose(event.currentTarget.value)}
          >
            {envs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label || e.id}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          disabled={loading || !connected}
          onClick={() => {
            force.current = true;
            reload((n) => n + 1);
          }}
        >
          {t(connected && !loading && !data?.total.records ? "retry" : "refresh")}
        </button>
        <button
          type="button"
          disabled={!connected || !data?.total.records}
          onClick={() => {
            if (!data || !env) return;
            try {
              downloadCsv(
                `t3-usage-${data.from}-${data.to}.csv`,
                usageCsv(data, env.label || env.id, fx.rate),
              );
              setDownloadFailed(false);
            } catch {
              setDownloadFailed(true);
            }
          }}
        >
          {t("csv")}
        </button>
      </header>
      {downloadFailed && <p role="alert">{t("downloadFailed")}</p>}
      {connected && data ? (
        <ProviderReport key={`${id}/${sinceDay}/${untilDay}`} data={data} format={format} />
      ) : fallback ? (
        <>
          <p role="status">
            {t("snapshot")}{" "}
            <a href="/usage" onClick={openUsage}>
              {t("open")}
            </a>
          </p>
          <ProviderReport
            key={`fallback/${fallback.from}/${fallback.to}`}
            data={fallback}
            format={format}
          />
        </>
      ) : (
        <p role="status">
          {t(
            !env || !native.ready
              ? "unavailable"
              : !connected
                ? "disconnected"
                : loading
                  ? "loading"
                  : "failed",
          )}{" "}
          {!loading && (
            <a href="/usage" onClick={openUsage}>
              {t("open")}
            </a>
          )}
        </p>
      )}
      {native.ready && envs.filter((e) => e.connected).length > 1 && (
        <ConnectedSummary
          native={native}
          format={format}
          selected={id}
          data={data}
          sinceDay={sinceDay}
          untilDay={untilDay}
          revision={revision}
        />
      )}
      <header class="t3p-usage-local">
        <strong>{t("history")}</strong>
        {(progress?.busy || (connected && candidates.length > 0)) && (
          <button type="button" onClick={() => void collect()} title={t("scope")}>
            {progress?.busy ? t("stop") : t("collect", { count: candidates.length })}
          </button>
        )}
      </header>
      <p>{t("local")}</p>
      {progress && (
        <p role="status">
          {progress.cancelled && t("cancelled") + " · "}
          {t("progress", {
            count: progress.count,
            done: progress.done,
            failed: progress.failed,
          })}{" "}
          · {t("scope")}
        </p>
      )}
      <UsageExplorer
        key={`turns/${id}/${sinceDay}/${untilDay}`}
        requests={requests}
        native={native}
        format={format}
        sinceDay={sinceDay}
        untilDay={untilDay}
        download={(csv) => {
          try {
            downloadCsv(`t3-turns-${sinceDay}-${untilDay}.csv`, csv);
            setDownloadFailed(false);
          } catch {
            setDownloadFailed(true);
          }
        }}
      />
    </section>
  );
}
