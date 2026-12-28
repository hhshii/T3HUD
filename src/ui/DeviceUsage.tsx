import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  combineDevices,
  deviceStorageKey,
  deviceRange,
  type LiveReport,
  deviceTokens,
  exportDevice,
  importDevice,
  loadDevices,
  maxDeviceBytes,
  readDevice,
  removeDevice,
  validDay,
  type DeviceFile,
  type DeviceReport,
} from "../core/device-usage.ts";
import type { Period } from "../core/usage.ts";
import type { Hud } from "./App.tsx";
import { deviceMessages } from "./device-usage-labels.ts";
import "./device-usage.css";

type Entry = {
  key: string;
  label: string;
  data?: DeviceReport | null;
  environment?: string;
  saved?: DeviceFile;
  offline?: boolean;
  issues?: LiveReport["issues"];
};
type Message = keyof typeof deviceMessages.en;
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const columns = ["records", "input", "read", "write", "output"] as const;

function load() {
  try {
    return { devices: loadDevices(window.localStorage), error: false };
  } catch {
    return { devices: [], error: true };
  }
}

function download(source: string, text: string) {
  const link = document.createElement("a");
  link.download = `t3hud-${source.slice(0, 8)}.json`;
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  link.click();
}

export function DeviceUsage({ native, host, store }: Hud) {
  const t = useMemo(() => host.createTranslator(deviceMessages), [host]);
  const [, update] = useState(0);
  const [period, setPeriod] = useState<Period | "day">("seven");
  const [model, setModel] = useState("");
  const [date, setDate] = useState("");
  const [zone, setZone] = useState(localZone);
  const [disabled, exclude] = useState(new Set<string>());
  const [revision, reload] = useState(0);
  const [cancelled, cancel] = useState(false);
  const [live, setLive] = useState(new Map<string, LiveReport | null>());
  const [saved, setSaved] = useState(load);
  const [notice, setNotice] = useState<{ key: Message; id?: string; n?: number }>();
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const stop = useRef<(() => void) | undefined>(undefined);
  const force = useRef(false);
  const zones = new Set([localZone(), ...saved.devices.map((e) => e.timeZone)]);
  const timeZone = zones.has(zone) ? zone : localZone();
  const { sinceDay, untilDay } =
    period === "day" && validDay(date)
      ? { sinceDay: date, untilDay: date }
      : deviceRange(store.now(), period === "day" ? "today" : period, timeZone);
  const environments = JSON.stringify(
    native.environments.map((e) => [e.id, e.label, native.ready && e.connected]),
  );
  const connected = JSON.stringify(
    native.ready
      ? native.environments
          .filter((e) => e.connected)
          .map((e) => e.id)
          .sort()
      : [],
  );
  useLayoutEffect(() => {
    mounted.current = true;
    if (folder.current) folder.current.webkitdirectory = true;
    const render = () => update((n) => n + 1);
    const off = native.subscribe(() => {
      if (
        JSON.stringify(
          native.environments.map((e) => [e.id, e.label, native.ready && e.connected]),
        ) !== environments
      )
        render();
    });
    const locale = host.host.onLocaleChange(render);
    const timer = window.setInterval(render, 60_000);
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === deviceStorageKey) setSaved(load());
    };
    window.addEventListener("storage", sync);
    return () => {
      mounted.current = false;
      off();
      locale();
      window.clearInterval(timer);
      window.removeEventListener("storage", sync);
    };
  }, [host, native, environments]);

  useLayoutEffect(() => {
    setLive(new Map());
    cancel(false);
    const refresh = force.current;
    force.current = false;
    const ids: string[] = JSON.parse(connected);
    const stops = ids.map((id) =>
      readDevice(native, id, { sinceDay, untilDay }, refresh, (data) =>
        setLive((prev) => new Map(prev).set(id, data)),
      ),
    );
    stop.current = () => stops.forEach((fn) => fn());
    return stop.current;
  }, [native, connected, sinceDay, untilDay, revision]);

  const locale = globalThis.T3CodePluginHostFactory?.resolveDictionaryLocale(
    host.getLocale(),
    deviceMessages,
  );
  const number = useMemo(() => new Intl.NumberFormat(locale).format, [locale]);
  const entries: Entry[] = [
    ...native.environments.map((e) => ({
      key: `env:${e.id}`,
      environment: e.id,
      label: e.label,
      offline: !native.ready || !e.connected,
      data: live.get(e.id),
      issues: live.get(e.id)?.issues,
    })),
    ...saved.devices.map((file) => ({
      key: file.source,
      label: `${t("imported")} · ${file.source.slice(0, 8)}`,
      data: file,
      saved: file,
    })),
  ];
  const loading = !cancelled && entries.some((e) => !e.offline && e.data === undefined);
  const range = { sinceDay, untilDay };
  const selected = entries.filter(
    (e) => !disabled.has(e.key) && (!e.data || e.data.timeZone === timeZone),
  );
  const reports = selected.flatMap((e) => (e.data ? [e.data] : []));
  const allModels = combineDevices(
    entries.flatMap((e) => (e.data ? [e.data] : [])),
    range,
    timeZone,
  ).models;
  const activeModel = allModels.some((row) => row.model === model) ? model : "";
  const summary = combineDevices(reports, range, timeZone, activeModel);
  const incomplete = summary.partial || reports.length < selected.length;

  function failure(error: unknown) {
    const key = error instanceof Error ? error.message : "";
    if (key === "own" || key === "zone" || key === "limit" || key === "invalid") setNotice({ key });
    else setNotice({ key: error instanceof SyntaxError ? "invalid" : "storage" });
  }
  async function transfer(action: () => Promise<void>) {
    setBusy(true);
    setNotice(undefined);
    setConfirm(undefined);
    try {
      await action();
    } catch (error) {
      if (mounted.current) failure(error);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function importSelection(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []).filter(
      (file) => !input.webkitdirectory || /^t3hud-[a-f0-9]{8}(?: \(\d+\))?\.json$/i.test(file.name),
    );
    input.value = "";
    void transfer(async () => {
      if (!files.length) throw new Error("invalid");
      if (files.reduce((sum, f) => sum + f.size, 0) > maxDeviceBytes) throw new Error("limit");
      const texts = await Promise.all(files.map((file) => file.text()));
      if (!mounted.current) return;
      const { devices, changed, sources } = importDevice(window.localStorage, texts);
      setSaved({ devices, error: false });
      setNotice({ key: "saved", id: sources.map((s) => s.slice(0, 8)).join(", "), n: changed });
    });
  }
  function remove(source: string) {
    try {
      setSaved({ devices: removeDevice(window.localStorage, source), error: false });
      setNotice(undefined);
      exclude((prev) => {
        const next = new Set(prev);
        next.delete(source);
        return next;
      });
      setConfirm(undefined);
    } catch (error) {
      failure(error);
    }
  }
  return (
    <section class="t3p-devices" aria-label={t("title")}>
      <header>
        <strong>{t("title")}</strong>
        <button type="button" disabled={busy} onClick={() => picker.current?.click()}>
          {t("import")}
        </button>
        <input
          hidden
          ref={picker}
          type="file"
          multiple
          accept="application/json,.json"
          onChange={(e) => importSelection(e.currentTarget)}
        />
        <button type="button" disabled={busy} onClick={() => folder.current?.click()}>
          {t("folder")}
        </button>
        <input hidden ref={folder} type="file" onChange={(e) => importSelection(e.currentTarget)} />
        {loading ? (
          <button
            type="button"
            onClick={() => {
              stop.current?.();
              cancel(true);
            }}
          >
            {t("cancel")}
          </button>
        ) : (
          <button
            type="button"
            disabled={!entries.some((e) => e.environment && !e.offline)}
            onClick={() => {
              force.current = true;
              reload((n) => n + 1);
            }}
          >
            {t("refresh")}
          </button>
        )}
      </header>
      <header>
        <select
          aria-label={t("period")}
          value={period}
          onChange={(e) => setPeriod(e.currentTarget.value as typeof period)}
        >
          {(["today", "week", "seven", "thirty", "day"] as const).map((p) => (
            <option key={p} value={p}>
              {t(p)}
            </option>
          ))}
        </select>
        {period === "day" ? (
          <input
            type="date"
            aria-label={t("day")}
            value={sinceDay}
            onChange={(e) => {
              if (validDay(e.currentTarget.value)) setDate(e.currentTarget.value);
            }}
          />
        ) : (
          <span>
            {sinceDay}
            {sinceDay !== untilDay && ` – ${untilDay}`}
          </span>
        )}
        {zones.size > 1 ? (
          <select
            aria-label={t("timeZone")}
            value={timeZone}
            onChange={(e) => setZone(e.currentTarget.value)}
          >
            {[...zones].map((z) => (
              <option value={z} key={z}>
                {z}
              </option>
            ))}
          </select>
        ) : (
          <span>{timeZone}</span>
        )}
        {allModels.length > 0 && (
          <select
            aria-label={t("model")}
            value={activeModel}
            onChange={(e) => setModel(e.currentTarget.value)}
          >
            <option value="">{t("allModels")}</option>
            {allModels.map((row) => (
              <option key={row.model} value={row.model}>
                {row.model}
              </option>
            ))}
          </select>
        )}
      </header>
      <p>{t("scope")}</p>
      {connected === "[]" && <p role="status">{t("noLive")}</p>}
      {saved.error && <p role="alert">{t("storage")}</p>}
      {notice && <p role="status">{t(notice.key, { id: notice.id, n: notice.n })}</p>}
      <ul>
        {entries.map(({ key, data, environment, label, saved, offline, issues }) => {
          const other = !!data && data.timeZone !== timeZone;
          const info = data && combineDevices([data], range, timeZone, activeModel);
          const status = offline
            ? t("offline")
            : data === null
              ? t("failed")
              : !data
                ? t(cancelled ? "cancelled" : "loading")
                : other
                  ? t("otherZone")
                  : `${t("coverage", { n: info!.covered, total: info!.expected })}${info?.partial ? ` · ${t("partial")}` : ""}`;
          return (
            <li key={key}>
              <label>
                <input
                  type="checkbox"
                  disabled={other}
                  checked={!other && !disabled.has(key)}
                  onChange={() =>
                    exclude((prev) => {
                      const next = new Set(prev);
                      if (!next.delete(key)) next.add(key);
                      return next;
                    })
                  }
                />
                <span>
                  {label}
                  <small>
                    {status}
                    {other && ` · ${data.timeZone}`}
                  </small>
                  {!!issues?.length && <small>{issues.map((issue) => t(issue)).join(" · ")}</small>}
                  {saved && (
                    <small>
                      {saved.days[0].day} – {saved.days.at(-1)!.day}
                    </small>
                  )}
                  {!!info?.readAt && (
                    <small>{new Date(info.readAt).toLocaleString(locale, { timeZone })}</small>
                  )}
                </span>
              </label>
              <span>
                {info?.covered ? `${number(deviceTokens(info.total))} ${t("tokens")}` : "—"}
              </span>
              {saved ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${t("remove")} ${label}`}
                  onClick={() => setConfirm(key)}
                >
                  {t("remove")}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || !data || !environment || offline || other}
                  aria-label={`${t("export")} ${label}`}
                  onClick={() => {
                    if (data && environment)
                      void transfer(async () => {
                        const file = await exportDevice(window.localStorage, environment, data);
                        if (mounted.current) download(file.source, file.text);
                      });
                  }}
                >
                  {t("export")}
                  {activeModel && ` · ${t("allModels")}`}
                </button>
              )}
              {confirm === key && (
                <div role="group">
                  <span>{t("confirm", { id: key.slice(0, 8) })}</span>
                  <button type="button" onClick={() => setConfirm(undefined)}>
                    {t("cancel")}
                  </button>
                  <button type="button" onClick={() => remove(key)}>
                    {t("remove")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {incomplete && !loading && <p role="status">{t("warning")}</p>}
      {summary.covered ? (
        <div class="t3p-device-table" tabIndex={0} role="region" aria-label={t("model")}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("model")}</th>
                <th scope="col">{t("tokens")}</th>
                {columns.map((k) => (
                  <th key={k} scope="col">
                    {t(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {summary.models.map((row) => (
                <tr key={row.model}>
                  <th scope="row">{row.model}</th>
                  <td>{number(deviceTokens(row))}</td>
                  {columns.map((k) => (
                    <td key={k}>{number(row[k])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">
                  {t("total")}
                  {incomplete && ` · ${t("partial")}`}
                </th>
                <td>{number(deviceTokens(summary.total))}</td>
                {columns.map((k) => (
                  <td key={k}>{number(summary.total[k])}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p role="status">{t(loading ? "loading" : "noData")}</p>
      )}
      <p>{t("privacy")}</p>
      <p>{t("policy")}</p>
    </section>
  );
}
