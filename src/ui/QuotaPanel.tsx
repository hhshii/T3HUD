import { translations } from "./i18n.ts";
import { openUsage } from "./settings-navigation.ts";
import { useEffect, useMemo, useState } from "preact/hooks";
import { quotaFeed, type QuotaWindow } from "../core/quota.ts";
import type { PluginHost } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import "./quota.css";

const copy = {
  title: "Provider limits|服务商额度|供應商額度|プロバイダーの利用上限|제공업체 사용 한도",
  usage: "Open T3 Usage|打开 T3 用量页|開啟 T3 用量頁|T3 の使用量を開く|T3 사용량 열기",
  empty:
    "No session or weekly limits yet. Check T3 Usage for account details.|暂未收到会话或每周额度，可前往 T3 用量页查看账户详情。|尚未收到工作階段或每週額度，可前往 T3 用量頁查看帳戶詳情。|セッションまたは週間の上限はまだ届いていません。アカウントの詳細は T3 の使用量で確認できます。|아직 세션 또는 주간 한도 정보가 없습니다. T3 사용량에서 계정 정보를 확인하세요.",
  weekly: "Weekly|每周|每週|週間|주간",
  session: "Session|会话|工作階段|セッション|세션",
  fiveHours: "5 hours|5 小时|5 小時|5 時間|5시간",
  used: "{period} · used|{period} · 已用|{period} · 已用|{period} · 使用済み|{period} · 사용량",
  reset: "Resets in {time}|{time}后重置|{time}後重設|{time}後にリセット|{time} 후 초기화",
  unknown: "Reset time unknown|未提供重置时间|未提供重設時間|リセット時刻不明|초기화 시간 미제공",
  pending: "Awaiting update|等待更新|等待更新|更新待ち|업데이트 대기 중",
  days: "{d}d {h}h|{d}天 {h}小时|{d}天 {h}小時|{d}日{h}時間|{d}일 {h}시간",
  hours: "{h}h {m}m|{h}小时 {m}分|{h}小時 {m}分|{h}時間{m}分|{h}시간 {m}분",
  minutes: "{m}m|{m}分钟|{m}分鐘|{m}分|{m}분",
};
const messages = translations(copy);

export function quotaLabels(host: PluginHost) {
  const t = host.createTranslator(messages);
  function countdown(reset: number | null, now: number) {
    if (reset === null) return t("unknown");
    if (reset <= now) return t("pending");
    const minutes = Math.ceil((reset - now) / 60_000);
    const d = Math.floor(minutes / 1440),
      h = Math.floor(minutes / 60) % 24,
      m = minutes % 60;
    return t("reset", { time: t(d ? "days" : h ? "hours" : "minutes", { d, h, m }) });
  }
  return { t, countdown };
}

export function QuotaPanel({ host }: Hud) {
  const { t, countdown } = useMemo(() => quotaLabels(host), [host]);
  const [locale, setLocale] = useState(host.getLocale);
  useEffect(() => host.host.onLocaleChange(setLocale), [host]);
  const feed = quotaFeed(host);
  const [rows, setRows] = useState(feed.rows);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => {
      setRows(feed.rows);
      setNow(Date.now());
    };
    update();
    return feed.changed.on(update);
  }, [feed]);
  useEffect(() => {
    let delay = Infinity;
    for (const row of rows)
      for (const w of row.windows) {
        if (w.resetsAt !== null && w.resetsAt > now)
          delay = Math.min(delay, (w.resetsAt - now) % 60_000 || 60_000);
      }
    if (!Number.isFinite(delay)) return;
    const id = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(id);
  }, [rows, now]);
  const language = globalThis.T3CodePluginHostFactory?.resolveDictionaryLocale(locale, messages);
  function reading({ period, used, resetsAt }: QuotaWindow) {
    const expired = resetsAt !== null && resetsAt <= now;
    const value = expired ? "—" : `${Number(used.toFixed(1))}%`;
    const reset = countdown(resetsAt, now);
    const label = expired ? t(period) : t("used", { period: t(period) });
    const title = [
      label,
      value,
      resetsAt === null ? reset : new Date(resetsAt).toLocaleString(language),
    ].join(" · ");
    return (
      <div class="t3p-quota-reading" title={title}>
        <dt>{label}</dt>
        <dd class="t3p-quota-value">
          {!expired && (
            <svg aria-hidden="true" viewBox="0 0 44 44">
              <circle cx="22" cy="22" r="20" stroke="var(--border)" />
              <circle
                cx="22"
                cy="22"
                r="20"
                stroke="var(--primary)"
                pathLength="100"
                stroke-dasharray={`${used} 100`}
                transform="rotate(-90 22 22)"
              />
            </svg>
          )}
          {value}
        </dd>
        <dd class="t3p-quota-reset">{reset}</dd>
      </div>
    );
  }
  return (
    <section class="t3p-quota" aria-label={t("title")}>
      <header>
        <strong>{t("title")}</strong>
        <a href="/usage" onClick={openUsage}>
          {t("usage")} <span aria-hidden="true">→</span>
        </a>
      </header>
      {rows.length ? (
        rows.map(({ name, windows }) => (
          <div class="t3p-quota-row">
            <strong>{name}</strong>
            <dl>{windows.map(reading)}</dl>
          </div>
        ))
      ) : (
        <p>{t("empty")}</p>
      )}
    </section>
  );
}
