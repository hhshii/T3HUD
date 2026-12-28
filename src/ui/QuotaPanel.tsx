import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NativeData } from "../core/native-types.ts";
import { quotaDetails, quotaFeed, type QuotaDetail, type QuotaWindow } from "../core/quota.ts";
import type { PluginHost } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import { translations } from "./i18n.ts";
import { openUsage, router } from "./settings-navigation.ts";
import "./quota.css";

const copy = {
  title: "Provider limits|服务商额度|供應商額度|プロバイダーの利用上限|제공업체 사용 한도",
  usage: "Open T3 Usage|打开 T3 用量页|開啟 T3 用量頁|T3 の使用量を開く|T3 사용량 열기",
  settings: "Provider settings|服务商设置|供應商設定|プロバイダー設定|제공업체 설정",
  empty:
    "No limits received. Check your providers in T3.|未收到额度数据，请检查 T3 服务商设置。|未收到額度資料，請檢查 T3 供應商設定。|上限データがありません。T3 のプロバイダー設定を確認してください。|한도 데이터가 없습니다. T3 제공업체 설정을 확인하세요.",
  weekly: "Weekly|每周|每週|週間|주간",
  monthly: "Monthly|每月|每月|月間|월간",
  other: "Other|其他|其他|その他|기타",
  session: "Session|会话|工作階段|セッション|세션",
  fiveHours: "5 hours|5 小时|5 小時|5 時間|5시간",
  used: "Used|已用|已用|使用済み|사용량",
  remaining: "Remaining|剩余|剩餘|残り|남은 양",
  reset: "Resets in {time}|{time}后重置|{time}後重設|{time}後にリセット|{time} 후 초기화",
  unknown: "Reset time unknown|未提供重置时间|未提供重設時間|リセット時刻不明|초기화 시간 미제공",
  pending: "Awaiting update|等待更新|等待更新|更新待ち|업데이트 대기 중",
  days: "{d}d {h}h|{d}天 {h}小时|{d}天 {h}小時|{d}日{h}時間|{d}일 {h}시간",
  hours: "{h}h {m}m|{h}小时 {m}分|{h}小時 {m}分|{h}時間{m}分|{h}시간 {m}분",
  minutes: "{m}m|{m}分钟|{m}分鐘|{m}分|{m}분",
  checked: "Checked {time}|上次检查 {time}|上次檢查 {time}|確認日時 {time}|확인 시간 {time}",
  unsupported:
    "This account does not report limits. Check your plan with the provider.|此账户不提供额度数据，请在服务商处查看套餐。|此帳戶不提供額度資料，請向供應商確認方案。|このアカウントでは上限を取得できません。契約プランを確認してください。|이 계정은 한도를 제공하지 않습니다. 제공업체에서 요금제를 확인하세요.",
  probeFailed:
    "Could not read limits. Check sign-in and connectivity, then refresh.|读取额度失败，请检查登录状态和网络后刷新。|讀取額度失敗，請檢查登入狀態和網路後重新整理。|取得に失敗しました。ログインと接続を確認し、更新してください。|한도를 읽지 못했습니다. 로그인과 연결을 확인한 뒤 새로고침하세요.",
  needsUsageAccess:
    "Allow usage access for this provider in T3, then refresh.|请先在 T3 中授权读取此服务商的用量，再刷新。|請先在 T3 中授權讀取此供應商的用量，再重新整理。|T3 で使用量へのアクセスを許可し、更新してください。|T3에서 사용량 접근을 허용한 뒤 새로고침하세요.",
  missing:
    "No limits reported. Check T3 Usage for details.|尚未报告额度，请查看 T3 用量页。|尚未回報額度，請查看 T3 用量頁。|上限の報告がありません。T3 の使用量を確認してください。|보고된 한도가 없습니다. T3 사용량을 확인하세요.",
  unavailable:
    "Provider unavailable. Check installation and setup.|服务商不可用，请检查安装和配置。|供應商無法使用，請檢查安裝和設定。|プロバイダーを利用できません。インストールと設定を確認してください。|제공업체를 사용할 수 없습니다. 설치와 설정을 확인하세요.",
  offline:
    "Reconnect this environment in T3 to see limits.|请在 T3 中重新连接此环境以查看额度。|請在 T3 中重新連線此環境以查看額度。|上限を確認するには T3 で環境を再接続してください。|한도를 보려면 T3에서 환경에 다시 연결하세요.",
  refresh: "Refresh limits|刷新额度|重新整理額度|上限を更新|한도 새로고침",
  refreshing: "Refreshing…|正在刷新…|正在重新整理…|更新中…|새로고침 중…",
  requested:
    "Refresh requested. See each provider’s status below.|已请求刷新，请查看下方各服务商的状态。|已要求重新整理，請查看下方各供應商的狀態。|更新をリクエストしました。各プロバイダーの状態を確認してください。|새로고침을 요청했습니다. 아래에서 각 제공업체 상태를 확인하세요.",
  failed:
    "Refresh failed. Check the connection and retry.|刷新失败，请检查连接后重试。|重新整理失敗，請檢查連線後重試。|更新に失敗しました。接続を確認し、再試行してください。|새로고침에 실패했습니다. 연결을 확인한 후 다시 시도하세요.",
  partial:
    "Some environments could not refresh. Check their connections and retry.|部分环境刷新失败，请检查连接后重试。|部分環境重新整理失敗，請檢查連線後重試。|一部の環境で更新に失敗しました。接続を確認し、再試行してください。|일부 환경을 새로고침하지 못했습니다. 연결을 확인하고 다시 시도하세요.",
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

const providers = "/settings/providers";
function openProviders(event: MouseEvent, row?: QuotaDetail) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const app = router();
  if (app?.navigate) {
    event.preventDefault();
    const search =
      row?.instanceId && row.environmentId
        ? { environmentId: row.environmentId, instanceId: row.instanceId }
        : undefined;
    void app.navigate({ to: providers, search });
  } else if (location.hash.startsWith("#/") || location.protocol === "file:") {
    event.preventDefault();
    location.hash = providers;
  }
}

export async function refreshQuotas(native: NativeData, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!native.ready) return "offline";
  const connected = native.environments.filter((env) => env.connected);
  if (!connected.length) return "offline";
  const results = await Promise.allSettled(
    connected.map(async (env) => native.refreshLimits(env.id, signal)),
  );
  signal.throwIfAborted();
  const failures = results.filter((r) => r.status === "rejected").length;
  return failures === results.length ? "failed" : failures ? "partial" : "requested";
}

type Feedback = Awaited<ReturnType<typeof refreshQuotas>> | "refreshing" | null;
export function QuotaPanel({ host, native }: Hud) {
  const { t, countdown } = useMemo(() => quotaLabels(host), [host]);
  const [locale, setLocale] = useState(host.getLocale);
  const [mode, setMode] = useState<"used" | "remaining">("remaining");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const request = useRef<AbortController | null>(null);
  const [rows, setRows] = useState(() => quotaDetails(native, host));
  const [now, setNow] = useState(Date.now);
  useEffect(() => host.host.onLocaleChange(setLocale), [host]);
  useEffect(() => {
    const update = () => {
      setRows(quotaDetails(native, host));
      setNow(Date.now());
    };
    const stopNative = native.subscribe(update);
    const stopFeed = quotaFeed(host).changed.on(update);
    update();
    return () => {
      stopNative();
      stopFeed();
      request.current?.abort();
      request.current = null;
    };
  }, [host, native]);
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
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(
        globalThis.T3CodePluginHostFactory?.resolveDictionaryLocale(locale, messages),
        {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        },
      ),
    [locale],
  );
  async function refresh() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setFeedback("refreshing");
    try {
      const result = await refreshQuotas(native, controller.signal);
      if (controller.signal.aborted) return;
      setRows(quotaDetails(native, host));
      setNow(Date.now());
      setFeedback(result);
    } catch {
      if (!controller.signal.aborted) setFeedback("failed");
    } finally {
      if (controller === request.current) request.current = null;
    }
  }
  function reading({ period, used, resetsAt, label }: QuotaWindow) {
    const expired = resetsAt !== null && resetsAt <= now;
    const value = mode === "remaining" ? 100 - used : used;
    const percent = (n: number) => `${Number(n.toFixed(1))}%`;
    const title = label && period !== "other" ? `${t(period)} · ${label}` : label || t(period);
    const reset = countdown(resetsAt, now);
    const details = expired
      ? reset
      : `${t("used")} ${percent(used)} · ${t("remaining")} ${percent(100 - used)}`;
    return (
      <div class="t3p-quota-reading" title={details}>
        <dt>{title}</dt>
        <dd class="t3p-quota-value">
          {!expired && (
            <i
              aria-hidden="true"
              class="t3p-context-ring"
              style={{
                "--used": `${value}%`,
                "--tone": used >= 90 ? "#ef4444" : used >= 80 ? "#f59e0b" : "var(--t3p-accent)",
              }}
            />
          )}
          {expired ? "—" : `${t(mode)} ${percent(value)}`}
        </dd>
        {!expired && (
          <dd aria-hidden="true" class="t3p-quota-track">
            <span style={{ width: `${value}%` }} />
          </dd>
        )}
        <dd class="t3p-quota-reset">
          {reset}
          {resetsAt !== null && ` · ${date.format(resetsAt)}`}
        </dd>
      </div>
    );
  }
  const settings = (row?: QuotaDetail) => (
    <a href={providers} onClick={(event) => openProviders(event, row)}>
      {t("settings")}
    </a>
  );
  const busy = feedback === "refreshing";
  return (
    <section class="t3p-quota" aria-label={t("title")} aria-busy={busy}>
      <header>
        <strong>{t("title")}</strong>
        {rows.some((row) => row.windows.length) && (
          <div class="t3p-quota-options">
            {(["remaining", "used"] as const).map((key) => (
              <button type="button" aria-pressed={key === mode} onClick={() => setMode(key)}>
                {t(key)}
              </button>
            ))}
          </div>
        )}
        {native.ready && native.environments.some((env) => env.connected) && (
          <button type="button" disabled={busy} class="t3p-quota-refresh" onClick={refresh}>
            {t(busy ? "refreshing" : "refresh")}
          </button>
        )}
        <a href="/usage" onClick={openUsage}>
          {t("usage")} <span aria-hidden="true">→</span>
        </a>
      </header>
      <div role="status">{feedback && !busy && <p>{t(feedback)}</p>}</div>
      {rows.length ? (
        rows.map((row) => (
          <div class="t3p-quota-row">
            <header>
              <strong>{row.name}</strong>
              {row.checkedAt !== null && (
                <span>{t("checked", { time: date.format(row.checkedAt) })}</span>
              )}
              {row.issue !== "offline" && settings(row)}
            </header>
            {row.issue && <p>{t(row.issue)}</p>}
            {row.windows.length > 0 && <dl>{row.windows.map(reading)}</dl>}
          </div>
        ))
      ) : (
        <p>
          {t("empty")} {settings()}
        </p>
      )}
    </section>
  );
}
