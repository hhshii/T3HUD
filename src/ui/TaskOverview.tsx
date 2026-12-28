import { memo } from "preact/compat";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { elapsed, watchActivity, type Inspection } from "../core/activity.ts";
import type { NativeData } from "../core/native-types.ts";
import type { Hud } from "./App.tsx";
import { activityMessages, AgentDetails, ContextDetails } from "./ActivityPanel.tsx";

// Reuse the same points between phases. Only the parent rotates between transitions.
function particlePositions(phase: string) {
  const size = 52;
  return Array.from({ length: size }, (_, i) => {
    const u = (i + 0.5) / size;
    const y = 1 - 2 * u;
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const r = Math.sqrt(1 - y * y);
    const x = r * Math.cos(angle);
    const z = r * Math.sin(angle);
    const circle = u * 4 * Math.PI;
    const sign = i % 2 ? -1 : 1;
    let point = [x, y, z];
    if (phase === "usingTools" || phase === "compacting") {
      point = [Math.cos(circle), i < size / 2 ? 0.32 : -0.32, Math.sin(circle)];
    } else if (phase === "reasoning" || phase === "planning") {
      point = [sign * 0.72 * Math.cos(circle), y, sign * 0.72 * Math.sin(circle)];
    } else if (phase === "responding") {
      point = [y, 0.46 * Math.sin(circle) + sign * 0.22, 0.5 * Math.cos(circle)];
    } else if (phase === "agents" || phase === "backgroundWork") {
      point = [x * 0.46 + sign * 0.6, y * 0.46, z * 0.46];
    }
    const coords = point.map((v) => Math.round(v * 1450) / 100 + "px");
    return "translate3d(" + coords.join(",") + ")";
  });
}
const TaskOrb = memo(function TaskOrb({ phase, running }: { phase: string; running: boolean }) {
  const particles = useMemo(() => particlePositions(phase), [phase]);
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const sync = () => setFocused(document.hasFocus());
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    return () => {
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", sync);
    };
  }, []);
  return (
    <span
      class="t3p-task-orb"
      aria-hidden="true"
      data-phase={phase}
      data-live={running ? "yes" : "no"}
    >
      <span style={{ animationPlayState: focused ? "running" : "paused" }}>
        {particles.map((transform, i) => (
          <i key={i} style={{ transform }} />
        ))}
      </span>
    </span>
  );
});

type Props = Hud & { threadId: string | null; showOrb?: boolean };
type Snapshot = { status: string; view: Inspection | null };
const loading: Snapshot = { status: "loading", view: null };

function target(native: NativeData, id: string) {
  // Opaque thread IDs may collide across linked environments. Never guess a route.
  const rows = native.threads.filter((row) => row.id === id && !row.archived);
  if (rows.length !== 1) return native.ready || native.unavailable ? null : undefined;
  const env = native.environments.find((entry) => entry.id === rows[0].environmentId);
  return env?.connected && rows[0].status !== "disconnected" ? env.id : "";
}

export const TaskOverview = memo(function TaskOverview(props: Props) {
  if (!props.threadId) return null;
  return <OverviewRoot key={props.threadId} {...props} threadId={props.threadId} />;
});

function OverviewRoot(props: Props & { threadId: string }) {
  const { threadId, native } = props;
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [env, setEnv] = useState(() => target(native, threadId));
  const t = useMemo(() => props.host.createTranslator(activityMessages), [props.host]);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    let intersects = typeof IntersectionObserver === "undefined";
    const sync = () => setVisible(!document.hidden && intersects);
    const observer = intersects
      ? null
      : new IntersectionObserver(([entry]) => {
          intersects = entry.isIntersecting;
          sync();
        });
    observer?.observe(node);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [threadId]);
  useEffect(() => {
    if (!visible) return;
    const update = () => setEnv(target(native, threadId));
    update();
    return native.subscribe(update);
  }, [native, threadId, visible]);
  return (
    <div class="t3p-task t3p-activity" ref={root}>
      {env ? (
        <ThreadTask key={env} {...props} id={threadId} environmentId={env} visible={visible} />
      ) : (
        <div class="t3p-task-heading">
          <strong>{t("overview")}</strong>
          <span>
            {env === ""
              ? t("disconnected")
              : env === undefined
                ? t("loading")
                : props.t("emptyState")}
          </span>
        </div>
      )}
    </div>
  );
}

function ThreadTask({
  host,
  native,
  engine,
  id,
  environmentId,
  visible,
  showOrb = true,
}: Props & { id: string; environmentId: string; visible: boolean }) {
  const t = useMemo(() => host.createTranslator(activityMessages), [host]);
  const [{ view, status }, setSnapshot] = useState(loading);
  const [attempt, retry] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [openError, setOpenError] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!visible) return;
    setSnapshot(loading);
    // T3 already hydrates the TPS store for visible chat surfaces.
    return watchActivity(
      native,
      environmentId,
      id,
      (view, status) => setSnapshot({ view, status }),
      false,
    );
  }, [native, id, environmentId, visible, attempt]);
  const task = view?.task;
  const live = visible && status === "live";
  const running =
    live && !!(task?.active || task?.tasks.length || view?.agents.some((a) => a.active));
  const timing =
    running &&
    !!(
      (task?.active && task.startedAt !== null) ||
      task?.tools.some((a) => a.startedAt !== null) ||
      view?.agents.some((a) => a.active && a.startedAt !== null)
    );
  useEffect(() => {
    if (!timing) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [timing]);
  async function open(child: string, env: string) {
    setOpenError(false);
    try {
      await native.openThread(env, child);
    } catch {
      setOpenError(true);
    }
  }
  const failed = status === "error" || status === "failed" || status === "disconnected";
  const now = live ? Date.now() : null;
  const duration = task && elapsed(task, now);
  const phase = failed
    ? status === "disconnected"
      ? "disconnected"
      : "error"
    : !task
      ? "loading"
      : status !== "live"
        ? "snapshot"
        : task.phase;
  const step = task?.steps.find((s) => s.status === "running");
  const heading = (
    <span class="t3p-task-heading">
      {showOrb && !expanded && (
        <i
          class="t3p-task-indicator"
          data-phase={phase}
          data-live={running ? "yes" : "no"}
          aria-hidden="true"
        />
      )}
      <strong>{t("overview")}</strong>
      <span class="t3p-task-phase">{t(phase)}</span>
      {!!task?.steps.length && !task.partial && (
        <strong>
          {task.done}/{task.steps.length}
        </strong>
      )}
      {duration != null && <span>{engine.formatDuration(duration)}</span>}
    </span>
  );
  return (
    <>
      {failed && (
        <button type="button" class="t3p-btn" onClick={() => retry((i) => i + 1)}>
          {t("retry")}
        </button>
      )}
      {!view || !task ? (
        heading
      ) : (
        <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary>
            {heading}
            {!!task.steps.length && !task.partial && (
              <span
                class="t3p-task-track"
                role="progressbar"
                aria-label={t("checklist")}
                aria-valuemin={0}
                aria-valuemax={task.steps.length}
                aria-valuenow={task.done}
              >
                <span style={{ width: (100 * task.done) / task.steps.length + "%" }} />
              </span>
            )}
            {live && (step || task.tools.length > 0) && (
              <span class="t3p-task-current">
                {step?.label ?? task.tools.map((tool) => tool.name).join(" · ")}
              </span>
            )}
          </summary>
          {expanded && (
            <div class="t3p-task-body t3p-activity-inspector">
              {showOrb && (
                <div class="t3p-task-motion">
                  <TaskOrb phase={phase} running={running} />
                  <strong>{t(phase)}</strong>
                  {live && task.tools.length > 0 && (
                    <small>{t("tools", { n: task.tools.length })}</small>
                  )}
                </div>
              )}
              {(phase !== task.status || view.queued > 0) && (
                <p>
                  {[
                    task.status !== "unknown" && t(task.status),
                    ...view.pending.map((kind) => t(kind)),
                    view.queued > 0 && `${t("queued")} ${view.queued}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {task.partial && <p>{t("partialList")}</p>}
              {task.explanation && <p>{task.explanation}</p>}
              {task.steps.length ? (
                <ol aria-label={t("checklist")}>
                  {task.steps.map((item, i) => (
                    <li key={i} data-state={item.status}>
                      <span
                        role="img"
                        aria-label={t(item.status === "unknown" ? "unspecified" : item.status)}
                        title={t(item.status === "unknown" ? "unspecified" : item.status)}
                      >
                        {item.status === "completed" ? "✓" : item.status === "running" ? "◉" : "○"}
                      </span>
                      <span>{item.label}</span>
                      {item.duration !== null && (
                        <small>{engine.formatDuration(item.duration)}</small>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                !task.proposal && !task.partial && <p>{t("noChecklist")}</p>
              )}
              {task.proposal && (
                <details>
                  <summary>{t("proposal")}</summary>
                  <p class="t3p-task-proposal">
                    {task.proposal.preview}
                    {task.proposal.truncated && "…"}
                  </p>
                </details>
              )}
              {!!task.tools.length && (
                <>
                  <h4>
                    {t("activeTools")} · {task.tools.length}
                  </h4>
                  {task.tools.map((tool, i) => (
                    <div key={i} class="t3p-activity-head">
                      <span>{tool.name}</span>
                      <span>
                        {engine.formatTtft(
                          elapsed({ ...tool, active: true, completedAt: null }, now),
                        )}
                      </span>
                    </div>
                  ))}
                </>
              )}
              {!!task.tasks.length && (
                <>
                  <h4>{t("background", { n: task.tasks.length })}</h4>
                  {task.tasks.map((bg, i) => (
                    <div key={i}>
                      {bg.attention && `${t("attention")} · `}
                      {bg.child ? (
                        <button type="button" onClick={() => void open(bg.child!, environmentId)}>
                          {bg.name ?? t("open")} ↗
                        </button>
                      ) : (
                        bg.name
                      )}
                    </div>
                  ))}
                </>
              )}
              {openError && <p role="alert">{t("openError")}</p>}
              <AgentDetails
                agents={view.agents}
                t={t}
                now={now}
                engine={engine}
                environmentId={environmentId}
                open={open}
              />
              <details>
                <summary>
                  {t("context")}
                  {view.context.compact && ` · ${t("compactions")} ${view.context.compact.count}`}
                </summary>
                <ContextDetails t={t} inspection={view} />
              </details>
            </div>
          )}
        </details>
      )}
    </>
  );
}
