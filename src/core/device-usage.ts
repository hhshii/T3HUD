import type { NativeData } from "./native-types.ts";
import { isPlainObject, safeCall } from "./rpc.ts";
import type { StorageLike } from "./types.ts";
import { requestUsage, type UsageReport, periodRange, type Period } from "./usage.ts";

type Range = ReturnType<typeof periodRange>;
const fields = ["records", "input", "read", "write", "output"] as const;
type Counts = Pick<UsageReport["total"], (typeof fields)[number]>;
type Model = Counts & { model: string };
type Day = { day: string; readAt: number; partial: boolean; models: Model[] };
export type DeviceReport = { timeZone: string; days: Day[] };
export type LiveReport = DeviceReport & {
  issues: ("filtered" | "refreshing" | "missing" | "access" | "incomplete")[];
};

// Keep the calendar anchored to the selected zone even when browsing offline.
export function deviceRange(now: number, period: Period, timeZone: string) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(now);
  return periodRange(new Date(`${today}T12:00:00`).getTime(), period);
}
const format = "t3hud-device-usage-v1";
export type DeviceFile = DeviceReport & { format: typeof format; source: string };
export const deviceStorageKey = "t3hud.devices.v1";
const sourceKey = "t3hud.device-origins.v1";
export const maxDeviceBytes = 1024 * 1024;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const dayMs = 86_400_000;

// Only known public model patterns can pass through literally. Custom deployments,
// paths and arbitrary provider labels must never become free text in a portable file.
const publicModel =
  /^(?:gpt-\d{1,2}(?:\.\d{1,2})?[o]?(?:-(?:mini|nano|pro|codex|max|spark|chat|latest|\d{4}-\d\d-\d\d)){0,3}|o[1-9](?:-mini|-pro)?|claude-(?:opus|sonnet|haiku|fable)-\d{1,2}(?:[-.]\d{1,2})?(?:-\d{8})?|gemini-\d(?:\.\d)?-(?:pro|flash|flash-lite)(?:-preview)?)$/;
async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes, 0, 12), (n) => n.toString(16).padStart(2, "0")).join("");
}

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error("invalid");
}
function limit(ok: boolean) {
  if (!ok) throw new Error("limit");
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  requireValid(
    isPlainObject(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
  );
}
export function validDay(day: unknown): day is string {
  return (
    typeof day === "string" &&
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}
function zone(value: unknown) {
  requireValid(typeof value === "string" && value.length <= 64);
  const canonical = safeCall(
    () => new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone,
  );
  requireValid(canonical);
  return canonical;
}
function empty(): Counts {
  return { records: 0, input: 0, read: 0, write: 0, output: 0 };
}
export function deviceTokens(c: Counts) {
  return c.input + c.read + c.write + c.output;
}
function add(target: Counts, row: Counts) {
  for (const field of fields) target[field] += row[field];
}
function addModel(models: Map<string, Model>, model: string, counts: Counts) {
  const entry = models.get(model) ?? { model, ...empty() };
  add(entry, counts);
  models.set(model, entry);
}

// Validate both imported files and persisted data. No derived totals, environment
// names, provider metadata or unrecognized fields are accepted from either source.
function validate(value: unknown): DeviceFile {
  exact(value, ["format", "source", "timeZone", "days"]);
  const { source, days } = value;
  requireValid(value.format === format && typeof source === "string" && uuid.test(source));
  requireValid(Array.isArray(days) && days.length);
  limit(days.length <= 366);
  const dates = new Set<string>();
  const total = empty();
  for (const entry of days) {
    exact(entry, ["day", "readAt", "partial", "models"]);
    const { day, readAt, partial, models } = entry;
    requireValid(validDay(day) && !dates.has(day) && typeof partial === "boolean");
    dates.add(day);
    requireValid(
      typeof readAt === "number" &&
        Number.isSafeInteger(readAt) &&
        readAt >= 0 &&
        readAt <= 8.64e15,
    );
    requireValid(Array.isArray(models));
    limit(models.length <= 128);
    const names = new Set<string>();
    for (const row of models) {
      exact(row, ["model", ...fields]);
      const name = row.model;
      requireValid(
        typeof name === "string" &&
          (publicModel.test(name) || /^#[a-f0-9]{24}$/.test(name)) &&
          !names.has(name),
      );
      names.add(name);
      for (const key of fields) {
        const count = row[key];
        requireValid(
          typeof count === "number" &&
            Number.isSafeInteger(count) &&
            count >= (key === "records" ? 1 : 0),
        );
        total[key] += count;
      }
    }
  }
  // Leave headroom for sums over multiple devices.
  limit(deviceTokens(total) + total.records <= Number.MAX_SAFE_INTEGER / 1024);
  return {
    format,
    source,
    timeZone: zone(value.timeZone),
    days: (days as Day[]).toSorted((a, b) => a.day.localeCompare(b.day)),
  };
}

function bounded(text: string) {
  limit(text.length <= maxDeviceBytes && new TextEncoder().encode(text).length <= maxDeviceBytes);
  return text;
}
export function parseDevice(text: string) {
  return validate(JSON.parse(bounded(text)));
}

export async function portableReport(report: UsageReport): Promise<LiveReport> {
  const issues = (["filtered", "refreshing", "missing", "access", "incomplete"] as const).filter(
    (key) => (key === "access" ? report.access.length > 0 : report[key]),
  );
  const days = new Map(report.days.map(({ name }) => [name, new Map<string, Model>()]));
  const names = new Map<string, string>();
  for (const row of report.details) {
    let model = names.get(row.model);
    if (!model) {
      model = publicModel.test(row.model) ? row.model : `#${await digest(row.model)}`;
      names.set(row.model, model);
    }
    addModel(days.get(row.day)!, model, row);
  }
  return {
    issues,
    timeZone: zone(report.timeZone),
    days: Array.from(days, ([day, rows]) => ({
      day,
      readAt: report.readAt,
      partial: !!issues.length,
      models: [...rows.values()],
    })),
  };
}

// Each read is scoped to exactly one environment and window. Ignore a late
// response even if cancellation occurs while anonymizing custom model names.
export function readDevice(
  native: Pick<NativeData, "usage">,
  id: string,
  range: Range,
  refresh: boolean,
  receive: (data: LiveReport | null) => void,
) {
  let cancelled = false;
  const stop = requestUsage(native, id, range, refresh, (report) => {
    const finish = (data: LiveReport | null) => {
      if (!cancelled) receive(data);
    };
    if (!report) return finish(null);
    void portableReport(report).then(finish, () => finish(null));
  });
  return () => {
    cancelled = true;
    stop();
  };
}

function origins(storage: StorageLike) {
  const text = storage.getItem(sourceKey);
  if (text === null) return {} as Record<string, string>;
  const data: unknown = JSON.parse(bounded(text));
  requireValid(
    isPlainObject(data) &&
      Object.entries(data).every(
        ([key, id]) => /^[a-f0-9]{24}$/.test(key) && typeof id === "string" && uuid.test(id),
      ),
  );
  return data as Record<string, string>;
}

// Allocate an opaque per-installation, per-environment UUID only when exporting.
// Keep its local lookup key out of the file. Without durable storage, fail closed.
export async function exportDevice(
  storage: StorageLike,
  environment: string,
  report: DeviceReport,
) {
  const key = await digest(environment);
  const ids = origins(storage);
  const source = ids[key] ?? crypto.randomUUID();
  const text = bounded(
    JSON.stringify(validate({ format, source, timeZone: report.timeZone, days: report.days })),
  );
  if (!ids[key]) {
    limit(Object.keys(ids).length < 256);
    ids[key] = source;
    storage.setItem(sourceKey, JSON.stringify(ids));
    requireValid(origins(storage)[key] === source);
  }
  return { source, text };
}

export function loadDevices(storage: StorageLike): DeviceFile[] {
  const text = storage.getItem(deviceStorageKey);
  if (text === null) return [];
  const list: unknown = JSON.parse(bounded(text));
  requireValid(Array.isArray(list));
  limit(list.length <= 16);
  const devices = list.map(validate);
  requireValid(new Set(devices.map((row) => row.source)).size === devices.length);
  const own = new Set(Object.values(origins(storage)));
  return devices.filter((row) => !own.has(row.source));
}

export function importDevice(storage: StorageLike, input: string | string[]) {
  const texts = typeof input === "string" ? [input] : input;
  requireValid(texts.length > 0);
  const own = new Set(Object.values(origins(storage)));
  const files = texts.map(parseDevice).filter((file) => !own.has(file.source));
  if (!files.length) throw new Error("own");
  const devices = loadDevices(storage);
  const changes = new Set<string>();
  // Commit the whole selection once, after checking all sources and time zones.
  for (const file of files) {
    const previous = devices.find((item) => item.source === file.source);
    if (previous && previous.timeZone !== file.timeZone) throw new Error("zone");
    const days = new Map(previous?.days.map((d) => [d.day, d]));
    for (const day of file.days) {
      const old = days.get(day.day);
      // Replace an entire day's models together, including corrections to zero.
      if (old && (old.partial !== day.partial ? day.partial : old.readAt >= day.readAt)) continue;
      days.set(day.day, day);
      changes.add(file.source + "/" + day.day);
    }
    const merged = validate({ ...file, days: [...days.values()] });
    if (previous) devices[devices.indexOf(previous)] = merged;
    else devices.push(merged);
    limit(devices.length <= 16);
  }
  if (changes.size) storage.setItem(deviceStorageKey, bounded(JSON.stringify(devices)));
  return {
    devices,
    changed: changes.size,
    sources: [...new Set(files.map((file) => file.source))],
  };
}

export function removeDevice(storage: StorageLike, source: string) {
  const devices = loadDevices(storage).filter((row) => row.source !== source);
  storage.setItem(deviceStorageKey, JSON.stringify(devices));
  return devices;
}

export function combineDevices(
  reports: DeviceReport[],
  range: Range,
  timeZone: string,
  modelName = "",
) {
  const total = empty();
  const models = new Map<string, Model>();
  const expected = (Date.parse(range.untilDay) - Date.parse(range.sinceDay)) / dayMs + 1;
  let covered = 0,
    partial = false,
    readAt = 0;
  for (const report of reports) {
    if (report.timeZone !== timeZone) continue;
    for (const row of report.days) {
      if (row.day < range.sinceDay || row.day > range.untilDay) continue;
      // A restricted or failed scan without any records cannot establish a zero day.
      if (row.partial && !row.models.length) continue;
      covered++;
      partial ||= row.partial;
      readAt = Math.max(readAt, row.readAt);
      for (const model of row.models) {
        if (modelName && model.model !== modelName) continue;
        add(total, model);
        addModel(models, model.model, model);
      }
    }
  }
  return {
    total,
    covered,
    readAt,
    expected: expected * reports.length,
    partial: partial || covered < expected * reports.length,
    models: [...models.values()].sort((a, b) => deviceTokens(b) - deviceTokens(a)),
  };
}
