import { translations } from "./i18n.ts";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  providerUsage,
  subscribeUsage,
  turnUsage,
  type Group,
  type Period,
} from "../core/usage.ts";
import type { Hud } from "./App.tsx";
import "./usage.css";

const copy = {
  title: "Usage|用量统计|用量統計|使用量|사용량",
  today: "Today|今天|今天|今日|오늘",
  week: "This week|本周|本週|今週|이번 주",
  model: "Model|模型|模型|モデル|모델",
  project: "Project|项目|專案|プロジェクト|프로젝트",
  turns: "Turns|轮次|回合|ターン数|턴 수",
  tokens: "Tokens|Token 数|Token 數|トークン数|토큰 수",
  total: "Total|合计|合計|合計|합계",
  unknown: "Unknown|未知|未知|不明|알 수 없음",
  local:
    "Finished turns in loaded threads and recent HUD history. Counts may be partial or estimated. Weeks start Monday.|统计已加载会话和 HUD 近期记录中已结束的轮次。用量可能不完整或含估算值。每周从周一开始。|統計已載入對話和 HUD 近期紀錄中已結束的回合。用量可能不完整或含估算值。每週從週一開始。|読み込み済みのスレッドと最近の HUD 履歴の終了済みターンが対象です。一部は未集計または推定値です。週は月曜始まりです。|불러온 스레드와 최근 HUD 기록에서 종료된 턴을 집계합니다. 일부 값이 누락되거나 추정치일 수 있습니다. 한 주는 월요일부터 시작합니다.",
  empty:
    "No turn usage recorded for this period.|这段时间暂无轮次用量记录。|這段期間尚無回合用量紀錄。|この期間のターン使用量は記録されていません。|이 기간에 기록된 턴 사용량이 없습니다.",
  provider:
    "Latest T3 Usage snapshot|最新 T3 用量快照|最新 T3 用量快照|最新の T3 使用量スナップショット|최신 T3 사용량 스냅샷",
  hint: "Open T3 Usage to see provider costs here when available.|打开 T3 用量页后，这里会显示可用的服务商费用。|開啟 T3 用量頁後，這裡會顯示可用的供應商費用。|T3 の使用量ページを開くと、取得できたプロバイダー料金がここに表示されます。|T3 사용량 페이지를 열면 확인 가능한 제공업체 비용이 여기에 표시됩니다.",
  filtered: "Model filter applied|已筛选模型|已篩選模型|モデル絞り込みあり|모델 필터 적용됨",
  pricing:
    "Separate provider totals. ≈ includes T3 estimates.|服务商用量单独统计。≈ 表示含 T3 估算值。|供應商用量單獨統計。≈ 表示含 T3 估算值。|プロバイダーの集計は別です。≈ は T3 の推定額を含みます。|제공업체 사용량은 별도로 집계합니다. ≈ 표시는 T3 추정치가 포함된 금액입니다.",
  partial:
    "* Priced records only|* 仅含有价格的记录|* 僅含有價格的紀錄|* 料金が判明した分のみ|* 가격이 있는 기록만 포함",
};
const messages = translations(copy);

export function UsageDashboard({ host, store }: Hud) {
  const t = useMemo(() => host.createTranslator(messages), [host]);
  const [period, setPeriod] = useState<Period>("today");
  const [group, setGroup] = useState<Group>("model");
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh((n) => n + 1);
    const off = subscribeUsage(store, update);
    const locale = host.host.onLocaleChange(update);
    const timer = window.setInterval(update, 60_000);
    return () => {
      off();
      locale();
      window.clearInterval(timer);
    };
  }, [host, store]);
  const locale = globalThis.T3CodePluginHostFactory?.resolveDictionaryLocale(
    host.getLocale(),
    messages,
  );
  const number = new Intl.NumberFormat(locale).format;
  const dollars = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format;
  const local = turnUsage(store, period, group);
  const provider = providerUsage(store, period);
  function toggle<T extends Period | Group>(options: T[], value: T, select: (v: T) => void) {
    return (
      <div class="t3p-usage-options">
        {options.map((option) => (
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
  function price({ usd, partial, estimated }: NonNullable<typeof provider>["total"]) {
    if (usd === null) return "—";
    const value = usd > 0 && usd < 0.0001 ? `<${dollars(0.0001)}` : dollars(usd);
    return `${estimated ? "≈" : ""}${value}${partial ? "*" : ""}`;
  }
  return (
    <section class="t3p-usage" aria-label={t("title")}>
      <header>
        <strong>{t("title")}</strong>
        {toggle<Group>(["model", "project"], group, setGroup)}
        {toggle<Period>(["today", "week"], period, setPeriod)}
      </header>
      <p>{t("local")}</p>
      {local.entries.length ? (
        <div class="t3p-usage-scroll">
          <table aria-label={`${t(period)} · ${t(group)}`}>
            <thead>
              <tr>
                <th scope="col">{t(group)}</th>
                <th scope="col">{t("turns")}</th>
                <th scope="col">{t("tokens")}</th>
              </tr>
            </thead>
            <tbody>
              {local.entries.map((row) => (
                <tr key={row.key ?? ""}>
                  <th scope="row" title={row.key ?? undefined}>
                    {row.name ?? t("unknown")}
                  </th>
                  <td>{number(row.turns)}</td>
                  <td>{number(row.tokens)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{t("total")}</th>
                <td>{number(local.total.turns)}</td>
                <td>{number(local.total.tokens)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p>{t("empty")}</p>
      )}
      {provider ? (
        <div class="t3p-usage-provider">
          <strong>{t("provider")}</strong>{" "}
          <time dateTime={new Date(provider.readAt).toISOString()}>
            {new Date(provider.readAt).toLocaleString(locale, {
              dateStyle: "short",
              timeStyle: "short",
              timeZone: provider.timeZone,
            })}
          </time>
          <p>
            {[
              provider.from === provider.to ? provider.from : `${provider.from} – ${provider.to}`,
              provider.timeZone,
              provider.filtered && t("filtered"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div class="t3p-usage-scroll">
            <table aria-label={`${t(period)} · ${t("provider")}`}>
              <thead>
                <tr>
                  <th scope="col">{t("model")}</th>
                  <th scope="col">{t("tokens")}</th>
                  <th scope="col">USD</th>
                </tr>
              </thead>
              <tbody>
                {provider.entries.map((row) => (
                  <tr key={row.name}>
                    <th scope="row">{row.name}</th>
                    <td>{number(row.tokens)}</td>
                    <td>{price(row)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t("total")}</th>
                  <td>{number(provider.total.tokens)}</td>
                  <td>{price(provider.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p>
            {t("pricing")} {provider.total.partial && provider.total.usd !== null && t("partial")}
          </p>
        </div>
      ) : (
        <p>{t("hint")}</p>
      )}
    </section>
  );
}
