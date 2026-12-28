import { render, type ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { activityIndex, type ActivityRow } from "../core/activity.ts";
import type { NativeThread, LocalBranch } from "../core/native-types.ts";
import type { Hud } from "./App.tsx";
import { EcgIcon, Icon } from "./EcgIcon.tsx";
import type { OpenReview } from "./ThreadReview.tsx";
import { copyTextToClipboard, resolveSurfaceThreadId } from "./SessionContextMenu.tsx";
import { Panel } from "./SettingsPopover.tsx";
import { QuotaBorder } from "./HudTools.tsx";
import { openSettings } from "./settings-navigation.ts";
import { messages as sessionLabels } from "./sessions-labels.ts";
import { indexedMatch, publicText } from "../core/sessions-search.ts";
import { validHistoryQuery } from "../core/sessions.ts";
import { throttle } from "./throttle.ts";
import "./workspace.css";

const sidebar = '[data-app-sidebar] [data-slot="sidebar-content"]';
const searchSelector = '[data-app-sidebar] input[type="search"][role="combobox"]';
const header = "[data-chat-header]";
const composer = '[data-chat-composer-form="true"]';
const row = "[data-thread-item]";
const frameSelector = '[data-chat-composer-main-surface="true"]';
const branchSelector = '[data-thread-details-block-id="branch"] button[role="combobox"]';
const tracked = [
  sidebar,
  header,
  header + " nav h2",
  composer,
  row,
  frameSelector,
  "[data-sidebar-row]",
  searchSelector,
  branchSelector,
  branchSelector + " [data-composer-label] [title]",
].join(",");
const keyOf = (thread: NativeThread) => thread.environmentId + ":" + thread.id;

function nativeBranchPicker(thread: NativeThread) {
  for (const button of document.querySelectorAll<HTMLButtonElement>(branchSelector)) {
    const details = button.closest<HTMLElement>("[data-workspace-focus-key]");
    if (
      details?.dataset.workspaceFocusKey === "details:" + keyOf(thread) &&
      !button.disabled &&
      button.getAttribute("aria-disabled") !== "true" &&
      !button.closest('[hidden],[aria-hidden="true"]') &&
      button.checkVisibility({ visibilityProperty: true })
    )
      return button;
  }
}

export function IndexedSearch({
  hud,
  query,
  environmentId,
  review,
  inDialog = false,
}: {
  hud: Hud;
  query: string;
  environmentId: string;
  review?: OpenReview;
  inDialog?: boolean;
}) {
  const t = hud.host.createTranslator(sessionLabels);
  const [searching, search] = useState(false);
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<Awaited<ReturnType<Hud["native"]["search"]>>>();
  const [limit, setLimit] = useState(5);
  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const { signal } = controller;
    hud.native
      .search(environmentId, query, signal)
      .then(
        (rows) => {
          if (!signal.aborted) setResults(rows);
        },
        () => {
          if (!signal.aborted) setFailed(true);
        },
      )
      .finally(() => {
        if (!signal.aborted) search(false);
      });
    return () => controller.abort();
  }, [searching, environmentId, query, hud.native]);
  return (
    <section class="t3p-sidebar-search">
      <button
        type="button"
        disabled={searching}
        onClick={() => {
          setFailed(false);
          search(true);
        }}
      >
        <span>{t(searching ? "loading" : "history")}</span>
        {results && <small>{results.length}</small>}
      </button>
      {failed && <p role="alert">{t("listError")}</p>}
      {results?.length === 0 && <p>{t("none")}</p>}
      {results?.slice(0, limit).map((hit, i) => {
        const match = indexedMatch(hit.snippet, query);
        return (
          <div key={hit.threadId + i}>
            <button
              type="button"
              onClick={() => {
                if (inDialog && review)
                  review({ thread: { id: hit.threadId, environmentId }, messageId: hit.messageId });
                else
                  void hud.native
                    .openThread(environmentId, hit.threadId)
                    .catch(() => setFailed(true));
              }}
            >
              <span>{publicText(hit.title || hit.threadId)}</span>
              <small>
                {match.before}
                <mark>{match.hit}</mark>
                {match.after}
              </small>
            </button>
            {review && !inDialog && hit.messageId && (
              <button
                type="button"
                class="t3p-review-hit"
                aria-label={hud.t("navigator")}
                title={hud.t("navigator")}
                onClick={() =>
                  review({ thread: { id: hit.threadId, environmentId }, messageId: hit.messageId })
                }
              >
                <Icon name="list" size={15} />
              </button>
            )}
          </div>
        );
      })}
      {results && limit < results.length && (
        <button type="button" onClick={() => setLimit(limit + 5)}>
          {t("more")}
        </button>
      )}
    </section>
  );
}

function Branches({ hud, thread, cwd }: { hud: Hud; thread: NativeThread; cwd: string }) {
  const { t, native } = hud;
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [branches, setBranches] = useState<LocalBranch[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setFailed(false);
    const load = async () => {
      try {
        const result = await native.branches!(thread.environmentId, cwd, query, cursor, signal);
        if (signal.aborted) return;
        setBranches((rows) => (cursor ? [...rows, ...result.branches] : result.branches));
        setNext(result.next);
      } catch {
        if (!signal.aborted) setFailed(true);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    };
    const timer = window.setTimeout(() => void load(), query && !cursor ? 200 : 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, cursor, thread.environmentId, cwd, native]);
  const copy = async (value: string) =>
    setNotice(t((await copyTextToClipboard(value)) ? "copied" : "copyFailed"));
  return (
    <div
      class="t3p-branches"
      onKeyDown={(e) => {
        if (e.key !== "Escape") e.stopPropagation();
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
      }}
    >
      <input
        type="search"
        aria-label={t("branchSearch")}
        placeholder={t("branchSearch")}
        maxLength={160}
        value={query}
        onInput={(e) => {
          setBranches([]);
          setNext(null);
          setCursor(0);
          setQuery(e.currentTarget.value);
          setNotice("");
        }}
      />
      {nativeBranchPicker(thread) && (
        <button
          type="button"
          class="t3p-native-branch"
          onClick={(event) => {
            const picker = nativeBranchPicker(thread);
            if (!picker) return setNotice(t("branchError"));
            event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
            picker.focus();
            picker.click();
          }}
        >
          {t("switchBranch")} ↗
        </button>
      )}
      {notice && <span role="status">{notice}</span>}
      {branches.map((branch) => (
        <div key={branch.name}>
          <button
            type="button"
            title={t("copyBranch") + " · " + branch.name}
            onClick={() => void copy(branch.name)}
          >
            {branch.current && "✓ "}
            {branch.name}
          </button>
          {branch.worktreePath && !branch.current && (
            <button
              type="button"
              title={t("copyPath") + " · " + branch.worktreePath}
              onClick={() => void copy(branch.worktreePath)}
            >
              {t("occupied")}
            </button>
          )}
        </div>
      ))}
      {loading ? (
        <progress />
      ) : failed ? (
        <p role="alert">{t("branchError")}</p>
      ) : next !== null ? (
        <button type="button" onClick={() => setCursor(next)}>
          {t("more")}
        </button>
      ) : (
        !branches.length && <p>{t("noBranches")}</p>
      )}
    </div>
  );
}

function WorkingList({ hud, rows }: { hud: Hud; rows: ActivityRow[] }) {
  const [failed, setFailed] = useState(false);
  if (!rows.length) return null;
  const open = async (thread: ActivityRow) => {
    setFailed(false);
    try {
      await hud.native.openThread(thread.environmentId, thread.id);
    } catch {
      setFailed(true);
    }
  };
  return (
    <details class="t3p-working" open>
      <summary>
        {hud.t("activeGroup")} <span>{rows.length}</span>
      </summary>
      <div>
        {rows.map((thread) => (
          <button
            type="button"
            key={thread.key}
            onClick={() => void open(thread)}
            title={[thread.environment, thread.project, thread.title].filter(Boolean).join(" · ")}
          >
            <i data-attention={thread.attention || undefined} />
            <span>{thread.title}</span>
            <small>
              {thread.attention ? hud.t("needsAction") : thread.project || thread.environment}
            </small>
          </button>
        ))}
      </div>
      {failed && <div role="alert">{hud.t("openFailed")}</div>}
    </details>
  );
}

function WorkspaceStrip({ hud, thread }: { hud: Hud; thread: NativeThread }) {
  const path = thread.worktreePath || thread.workspaceRoot;
  const branch =
    nativeBranchPicker(thread)?.querySelector<HTMLElement>("[data-composer-label] [title]")
      ?.title || thread.branch;
  const [message, setMessage] = useState("");
  const copy = async (value: string) =>
    setMessage(hud.t((await copyTextToClipboard(value)) ? "copied" : "copyFailed"));
  return (
    <div class="t3p-path" onMouseLeave={() => setMessage("")}>
      {path && (
        <button
          type="button"
          title={hud.t("copyPath") + " · " + path}
          onClick={() => void copy(path)}
        >
          {thread.project || path.split(/[\\/]/).filter(Boolean).at(-1)}
          {thread.worktreePath && " / " + path.split(/[\\/]/).filter(Boolean).at(-1)}
        </button>
      )}
      {branch && (
        <button
          type="button"
          title={hud.t("copyBranch") + " · " + branch}
          onClick={() => void copy(branch)}
        >
          <span aria-hidden="true">⑂ </span>
          {branch}
        </button>
      )}
      {path && hud.native.branches && (
        <Panel
          title={hud.t("branches")}
          aria-label={hud.t("branches")}
          content={() => <Branches hud={hud} thread={thread} cwd={path} />}
        >
          ⌄
        </Panel>
      )}
      {message && <span role="status">{message}</span>}
    </div>
  );
}

function QuickOverview({
  hud,
  rows,
  thread,
}: {
  hud: Hud;
  rows: ActivityRow[];
  thread?: NativeThread;
}) {
  const { t } = hud;
  const waiting = rows.filter((r) => r.attention).length;
  const label = waiting ? t("attention", { n: waiting }) : t("activeAgents", { n: rows.length });
  const content = () => (
    <div class="t3p-quick">
      <strong>{thread?.title || t("quickTitle")}</strong>
      {thread && <p>{[thread.project, thread.branch, thread.model].filter(Boolean).join(" · ")}</p>}
      <WorkingList hud={hud} rows={rows} />
      {(["usage", "activity", "sessions", "devices", "documents", "preferences"] as const).map(
        (tab) => (
          <button
            type="button"
            key={tab}
            onClick={(e) => {
              e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
              openSettings(tab, thread?.id);
            }}
          >
            {t(tab)} <span>↗</span>
          </button>
        ),
      )}
    </div>
  );
  return (
    <Panel
      class="t3p-quick-button"
      title={t("quickTitle") + " · " + label}
      aria-label={t("quickTitle")}
      content={content}
    >
      <EcgIcon state={waiting ? "tool" : rows.length ? "live" : "idle"} size={15} />
      {rows.length || null}
    </Panel>
  );
}

// Only count completions observed while the app is running. The initial shell
// may contain months of completed threads from several environments.
export function completionTracker() {
  let last = new Map<string, number>();
  const unseen = new Set<string>();
  return (rows: ActivityRow[], current: string | null) => {
    const next = new Map<string, number>();
    for (const thread of rows) {
      const key = keyOf(thread);
      const end = thread.completedAt ?? 0;
      const before = last.get(key);
      next.set(key, end);
      if (thread.id === current || (thread.lastVisitedAt ?? 0) >= end) unseen.delete(key);
      else if (
        before !== undefined &&
        end > before &&
        !thread.disconnected &&
        thread.status === "completed"
      )
        unseen.add(key);
    }
    for (const key of unseen) if (!next.has(key)) unseen.delete(key);
    last = next;
    return unseen.size;
  };
}

export function installWorkspaceTools(hud: Hud, signal: AbortSignal, review: OpenReview) {
  const { host, native } = hud;
  const mounts = new Map<Element, HTMLElement>();
  const decorated = new Set<HTMLElement>();
  const count = completionTracker();
  let prefix = "";
  let frame = 0;
  let enabled = false;
  let rows: ActivityRow[] = [];
  let working: ActivityRow[] = [];
  const byKey = new Map<string, ActivityRow>();
  let stale = true;
  function title(next: string) {
    const current = document.title;
    const base = prefix && current.startsWith(prefix) ? current.slice(prefix.length) : current;
    prefix = next;
    if (current !== prefix + base) document.title = prefix + base;
  }
  const watcher = new MutationObserver(() => {
    if (prefix) title(prefix);
  });
  const titleNode = document.querySelector("title");
  if (titleNode)
    watcher.observe(titleNode, { childList: true, subtree: true, characterData: true });

  const clear = (node: HTMLElement) => {
    node.removeAttribute("data-t3p-state");
    node.removeAttribute("data-t3p-date");
  };
  const remove = (mount: HTMLElement) => {
    render(null, mount);
    mount.remove();
  };
  function update() {
    frame = 0;
    if (signal.aborted) return;
    const settings = host.getOptions();
    const showRows = settings.sidebar !== "off" || settings.dates;
    const border = settings.quotaBorder;
    const input = document.querySelector<HTMLInputElement>(searchSelector);
    const query = input?.value.trim() ?? "";
    enabled =
      showRows ||
      settings.workingGroup ||
      settings.navigator ||
      settings.quick ||
      settings.workspace ||
      border !== "off" ||
      !!query;
    const active = host.isDraft() ? null : host.getActiveThreadId();
    if (stale) {
      rows = enabled || settings.unread ? activityIndex(native) : [];
      working = rows.filter((thread) => thread.running || thread.attention);
      byKey.clear();
      if (showRows) for (const thread of rows) byKey.set(keyOf(thread), thread);
      stale = false;
    }
    const unread = count(
      settings.unread ? rows : [],
      document.hidden || !document.hasFocus() ? null : active,
    );
    title(unread ? "(" + unread + ") " : "");
    const wanted = new Set<Element>();
    const decorate = new Set<HTMLElement>();
    function mount(target: Element, kind: string, content: ComponentChildren, prepend = false) {
      wanted.add(target);
      let node = mounts.get(target);
      if (!node) {
        node = document.createElement("div");
        mounts.set(target, node);
      }
      if (node.dataset.t3pWorkspace !== kind) node.dataset.t3pWorkspace = kind;
      if (node.parentElement !== target) {
        if (prepend) target.prepend(node);
        else target.append(node);
      }
      render(content, node);
    }
    if (showRows) {
      for (const item of document.querySelectorAll<HTMLElement>(row)) {
        const data = byKey.get(item.dataset.threadItem ?? "");
        if (!data) continue;
        const button = item.querySelector<HTMLElement>("[data-sidebar-row]") ?? item;
        if (settings.sidebar !== "off" && (data.running || data.attention)) {
          decorate.add(button);
          const state = data.attention ? "attention" : "running";
          if (button.dataset.t3pState !== state) button.dataset.t3pState = state;
        }
        if (settings.dates && data.createdAt) {
          const label = button.querySelector<HTMLElement>("span.text-start[dir],span.text-start");
          if (label) {
            const date = new Date(data.createdAt);
            const stamp =
              String(date.getMonth() + 1).padStart(2, "0") +
              "-" +
              String(date.getDate()).padStart(2, "0");
            if (label.dataset.t3pDate !== stamp) label.dataset.t3pDate = stamp;
            decorate.add(label);
          }
        }
      }
    }
    for (const el of decorated) if (!decorate.has(el)) clear(el);
    decorated.clear();
    decorate.forEach((el) => decorated.add(el));
    if (validHistoryQuery(query)) {
      const env =
        rows.find((r) => r.id === active && !r.disconnected)?.environmentId ??
        native.environments.find((item) => item.connected)?.id;
      const slot = input
        ?.closest("[data-app-sidebar]")
        ?.querySelector('[data-slot="sidebar-content"]');
      if (env && slot)
        mount(
          slot,
          "search",
          <IndexedSearch
            key={JSON.stringify([env, query])}
            hud={hud}
            query={query}
            review={settings.navigator ? review : undefined}
            environmentId={env}
          />,
          true,
        );
    } else if (!query && settings.workingGroup && working.length) {
      for (const slot of document.querySelectorAll(sidebar))
        mount(slot, "list", <WorkingList hud={hud} rows={working} />, true);
    }
    const resolve = (el: Element) => {
      const id = resolveSurfaceThreadId(el, active);
      const candidates = rows.filter((r) => r.id === id);
      return candidates.length === 1 ? candidates[0] : undefined;
    };
    if (settings.quick || settings.navigator) {
      const attention = working.filter((row) => row.attention).length;
      const label = hud.t("navigator") + " (⌥ J)";
      for (const slot of document.querySelectorAll(header)) {
        const thread = resolve(slot);
        // T3's fixed panel controls overlay the trailing edge of the header.
        const actions =
          slot.querySelector("nav h2")?.closest("li") ??
          slot.querySelector(":scope > div.flex:has(> nav)") ??
          slot;
        mount(
          actions,
          "quick",
          <>
            {settings.navigator && (
              <button
                type="button"
                class="t3p-review-trigger"
                title={label}
                aria-label={label}
                aria-keyshortcuts="Alt+J"
                onClick={() => review({ thread })}
              >
                <Icon name="list" size={16} />
              </button>
            )}
            {settings.navigator && attention > 0 && (
              <button
                type="button"
                class="t3p-review-inbox"
                aria-keyshortcuts="Alt+Shift+J"
                title={hud.t("attention", { n: attention }) + " (⌥ ⇧ J)"}
                aria-label={hud.t("attention", { n: attention })}
                onClick={() => review({ tab: "threads" })}
              >
                {attention}
              </button>
            )}
            {settings.quick && <QuickOverview hud={hud} rows={working} thread={thread} />}
          </>,
        );
      }
    }
    if (settings.workspace) {
      for (const slot of document.querySelectorAll(composer)) {
        const thread = resolve(slot);
        if (thread && (thread.worktreePath || thread.workspaceRoot || thread.branch))
          mount(slot, "path", <WorkspaceStrip key={thread.key} hud={hud} thread={thread} />, true);
      }
    }
    if (border !== "off" && host.getShowLimits()) {
      for (const slot of document.querySelectorAll(frameSelector)) {
        const thread = resolve(slot);
        if (thread)
          mount(
            slot,
            "quota",
            <QuotaBorder {...hud} threadId={thread.id} limits={true} mode={border} />,
          );
      }
    }
    for (const [target, node] of mounts)
      if (!wanted.has(target)) {
        remove(node);
        mounts.delete(target);
      }
  }
  function schedule() {
    if (!signal.aborted) frame ||= requestAnimationFrame(update);
  }
  function refresh() {
    stale = true;
    schedule();
  }
  const refreshMetadata = throttle(refresh, 250, { signal });
  const off = native.subscribe(() => {
    if (enabled || host.getOptions().unread) refreshMetadata();
  });
  host.onThreadChange(schedule);
  const onSearch = (event: Event) => {
    if (event.target instanceof Element && event.target.matches(searchSelector)) {
      if (enabled) schedule();
      else refresh();
    }
  };
  document.addEventListener("input", onSearch, { signal });
  document.addEventListener("focusout", onSearch, { signal });
  document.addEventListener("search", onSearch, { signal, capture: true });
  window.addEventListener("focus", schedule, { signal });
  document.addEventListener("visibilitychange", schedule, { signal });
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    watcher.disconnect();
    off();
    title("");
    mounts.forEach(remove);
    decorated.forEach(clear);
  });
  refresh();
  return {
    update: refresh,
    scan(node: Element) {
      if (
        !frame &&
        enabled &&
        (node.matches(tracked) || (node.childElementCount && node.querySelector(tracked)))
      )
        schedule();
    },
  };
}
