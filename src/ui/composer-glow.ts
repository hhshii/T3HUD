import { isCompactingInDom, type CompactionTracker } from "./compaction-state.ts";
import type { DomObserverHub } from "./dom-observer.ts";

const surface = '[data-chat-composer-main-surface="true"]';
const form = '[data-chat-composer-form="true"]';
const sidePane = "[data-side-chat-pane]";
const timeline = "[data-thread-find-key]";
const indicator = "[data-thread-now-line]";

// T3 replaces Stop with Queue or Steer while a follow-up is being typed.
// Only native action labels are checked, never the editor's contents.
const runningActions = new Set([
  "Stop generation",
  "Stopping",
  "Queue message",
  "Steer message",
  "停止生成",
  "正在停止",
  "加入队列",
  "引导当前执行",
  "停止產生",
  "加入佇列",
  "引導目前執行",
  "生成を停止",
  "停止中",
  "メッセージをキューに追加",
  "メッセージで軌道修正",
  "생성 중지",
  "중지하는 중",
  "메시지 대기열에 추가",
  "메시지로 방향 조정",
  "Generierung stoppen",
  "Wird gestoppt",
  "Nachricht einreihen",
  "Nachricht zum Umlenken senden",
  "Detener la generación",
  "Deteniendo",
  "Poner mensaje en cola",
  "Redirigir con el mensaje",
  "Arrêter la génération",
  "Arrêt",
  "Mettre le message en file d’attente",
  "Réorienter avec ce message",
  "Zatrzymaj generowanie",
  "Zatrzymywanie",
  "Dodaj wiadomość do kolejki",
  "Steruj",
  "Parar a geração",
  "Parando",
  "Enfileirar mensagem",
  "Direcionar com a mensagem",
  "Остановить генерацию",
  "Остановка",
  "Поставить в очередь",
  "Скорректировать агента",
  "Stoppa generering",
  "Stoppar",
  "Köa meddelande",
  "Styr om med meddelande",
]);

export function hasRunningAction(buttons: Iterable<Pick<Element, "ariaLabel">>) {
  for (const button of buttons)
    if (button.ariaLabel && runningActions.has(button.ariaLabel)) return true;
  return false;
}

const workingIcon = ".lucide-circle-dashed,.lucide-circle-dot-dashed";
const waitingIconSelector =
  '.text-warning-foreground:not(.lucide-square-pen):not([data-testid^="sidebar-host-pressure-"])';

function findScopedTimeline(scope: Element | null, pane: Element | null): HTMLElement | undefined {
  if (!scope) return undefined;
  const views = scope.querySelectorAll<HTMLElement>(timeline);
  for (let i = 0; i < views.length; i++) {
    if (views[i].closest(sidePane) === pane) return views[i];
  }
  return undefined;
}

function isWaiting(target: Element) {
  const container = target.closest(form) ?? target;
  if (container.querySelector("[data-pending-user-input-options]")) return true;
  const pane = target.closest(sidePane);
  const scope = pane ?? target.closest("[data-chat-canvas],[data-chat-column]");
  const key = findScopedTimeline(scope, pane)?.dataset.threadFindKey;
  if (!key) return false;
  const item = document.querySelector('[data-thread-item="' + CSS.escape(key) + '"]');
  return !!item?.querySelector(waitingIconSelector);
}

function running(target: Element) {
  const container = target.closest(form) ?? target;
  if (container.matches('[aria-busy="true"]') || target.matches('[aria-busy="true"]')) return true;
  if (
    container.querySelector(
      'button[class*="bg-destructive"] svg[viewBox="0 0 12 12"] rect, [data-pending-user-input-options]',
    )
  )
    return true;
  if (hasRunningAction(container.querySelectorAll("button[aria-label]"))) return true;

  const pane = target.closest(sidePane);
  const scope = pane ?? target.closest("[data-chat-canvas],[data-chat-column]");
  if (!scope) return false;
  const lines = scope.querySelectorAll(indicator);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].closest(sidePane) === pane && lines[i].querySelector(workingIcon)) return true;
  }
  // A background task can outlive the stop button. Use the matching visible
  // sidebar icon, keeping environment and pane identifiers together.
  const key = findScopedTimeline(scope, pane)?.dataset.threadFindKey;
  if (!key) return false;
  const item = document.querySelector('[data-thread-item="' + CSS.escape(key) + '"]');
  return !!item?.querySelector(workingIcon);
}

export function createBeam() {
  const glow = document.createElement("span");
  glow.className = "t3p-composer-glow";
  glow.setAttribute("aria-hidden", "true");
  const beam = document.createElement("span");
  beam.className = "t3p-beam";
  for (let i = 0; i < 4; i++) beam.append(document.createElement("span"));
  const halo = document.createElement("span");
  halo.className = "t3p-beam-halo";
  halo.append(beam.cloneNode(true));
  glow.append(halo, beam);
  return glow;
}

function isCompactingTarget(target: Element, compaction?: CompactionTracker) {
  const pane = target.closest(sidePane);
  const scope = pane ?? target.closest("[data-chat-canvas],[data-chat-column]");
  if (!scope) return false;
  if (compaction?.isScopeCompacting(scope)) return true;
  return isCompactingInDom(scope);
}

interface MountedGlow {
  el: HTMLElement;
  active: boolean;
  waiting: boolean;
  compacting: boolean;
}

export type GlowPreviewState = "running" | "waiting" | "compacting";

export function installComposerGlow(compaction?: CompactionTracker, domHub?: DomObserverHub) {
  let frame = 0;
  let enabled = false;
  let previewTimer = 0;
  let preview: GlowPreviewState | null = null;
  let unsubDom: (() => void) | null = null;
  const mounted = new Map<Element, MountedGlow>();

  // Pause offscreen composer beams (e.g. when Settings covers the workspace) to burn 0% GPU.
  const visibilityObserver =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (entry.target instanceof HTMLElement) {
              entry.target.toggleAttribute("data-offscreen", !entry.isIntersecting);
            }
          }
        })
      : null;

  function unmount(target: Element, rec: MountedGlow) {
    visibilityObserver?.unobserve(rec.el);
    rec.el.remove();
    mounted.delete(target);
  }

  function paint(target: Element, active: boolean, waiting: boolean, compacting: boolean) {
    const rec = mounted.get(target);
    const showCompacting = !waiting && compacting;
    if (active) {
      if (
        rec &&
        rec.el.parentElement === target &&
        rec.active &&
        rec.waiting === waiting &&
        rec.compacting === showCompacting
      ) {
        return;
      }
      const glow = rec?.el ?? createBeam();
      if (!rec) {
        mounted.set(target, { el: glow, active: true, waiting, compacting: showCompacting });
        visibilityObserver?.observe(glow);
      } else {
        rec.active = true;
        rec.waiting = waiting;
        rec.compacting = showCompacting;
      }
      if (glow.parentElement !== target) target.append(glow);
      glow.toggleAttribute("data-waiting", waiting);
      glow.toggleAttribute("data-compacting", showCompacting);
      glow.toggleAttribute("data-running", true);
      return;
    }
    if (!rec || !rec.active) return;
    rec.active = false;
    rec.waiting = false;
    rec.compacting = false;
    const current = rec.el;
    current.removeAttribute("data-running");
    current.removeAttribute("data-waiting");
    current.removeAttribute("data-compacting");
    const remove = () => {
      const latest = mounted.get(target);
      if (!latest || latest.el !== current || latest.active) return;
      unmount(target, latest);
    };
    const fade = current
      .getAnimations()
      .find(
        (animation) =>
          animation instanceof CSSTransition && animation.transitionProperty === "opacity",
      );
    if (fade) void fade.finished.then(remove, remove);
    else remove();
  }

  function sync() {
    frame = 0;
    for (const [target, rec] of mounted) {
      if (!target.isConnected || !target.matches(surface)) {
        unmount(target, rec);
      }
    }
    if (enabled) {
      const targets = document.querySelectorAll(surface);
      for (let i = 0; i < targets.length; i++) {
        const el = targets[i];
        const compacting = preview ? preview === "compacting" : isCompactingTarget(el, compaction);
        const isRunning = !!preview || compacting || running(el);
        const waiting = preview ? preview === "waiting" : isRunning && isWaiting(el);
        paint(el, isRunning, waiting, compacting);
      }
    } else {
      for (const target of mounted.keys()) paint(target, false, false, false);
    }
  }

  function schedule() {
    frame ||= requestAnimationFrame(sync);
  }

  const unsubCompaction = compaction?.subscribe(() => {
    if (enabled) schedule();
  });

  // Fallback local observer only when invoked standalone without a shared DomObserverHub.
  const fallbackObserver = domHub
    ? null
    : new MutationObserver(() => {
        if (!frame) schedule();
      });

  return {
    setEnabled(next: boolean) {
      if (enabled === next) return;
      enabled = next;
      if (enabled) {
        if (domHub) {
          unsubDom = domHub.subscribe("composer", schedule);
        } else {
          fallbackObserver?.observe(document.body, {
            childList: true,
            subtree: true,
            attributeFilter: [
              "aria-label",
              "aria-busy",
              "data-chat-composer-main-surface",
              "data-side-chat-pane",
              "data-thread-find-key",
              "data-thread-item",
            ],
          });
        }
      } else {
        unsubDom?.();
        unsubDom = null;
        fallbackObserver?.disconnect();
        if (previewTimer) {
          clearTimeout(previewTimer);
          previewTimer = 0;
          preview = null;
        }
      }
      schedule();
    },
    preview(durationMs = 4000, state: GlowPreviewState = "running") {
      if (!enabled) return;
      if (previewTimer) clearTimeout(previewTimer);
      preview = durationMs > 0 ? state : null;
      if (!preview) {
        previewTimer = 0;
        schedule();
        return;
      }
      previewTimer = window.setTimeout(() => {
        previewTimer = 0;
        preview = null;
        schedule();
      }, durationMs);
      schedule();
    },
    dispose() {
      unsubCompaction?.();
      unsubDom?.();
      unsubDom = null;
      fallbackObserver?.disconnect();
      visibilityObserver?.disconnect();
      cancelAnimationFrame(frame);
      if (previewTimer) clearTimeout(previewTimer);
      for (const rec of mounted.values()) rec.el.remove();
      mounted.clear();
    },
  };
}
