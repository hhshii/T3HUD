import { isCompactingInDom, type CompactionTracker } from "./compaction-state.ts";

const surface = '[data-chat-composer-main-surface="true"]';
const form = '[data-chat-composer-form="true"]';
const sidePane = "[data-side-chat-pane]";
const row = "[data-thread-item]";
const timeline = "[data-thread-find-key]";
const indicator = "[data-thread-now-line]";
const compactionRow =
  '[data-timeline-row-kind="context-compaction"],[data-timeline-row-kind="working"]';
const relevant = [surface, form, sidePane, row, timeline, indicator, compactionRow].join(",");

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

function isWaiting(target: Element) {
  const container = target.closest(form) ?? target;
  if (container.querySelector("[data-pending-user-input-options]")) return true;
  const pane = target.closest(sidePane);
  const scope = pane ?? target.closest("[data-chat-canvas],[data-chat-column]");
  const view = scope
    ? Array.from(scope.querySelectorAll<HTMLElement>(timeline)).find(
        (el) => el.closest(sidePane) === pane,
      )
    : undefined;
  const key = view?.dataset.threadFindKey;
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
  for (const line of scope.querySelectorAll(indicator)) {
    if (line.closest(sidePane) === pane && line.querySelector(workingIcon)) return true;
  }
  // A background task can outlive the stop button. Use the matching visible
  // sidebar icon, keeping environment and pane identifiers together.
  const view = Array.from(scope.querySelectorAll<HTMLElement>(timeline)).find(
    (el) => el.closest(sidePane) === pane,
  );
  const key = view?.dataset.threadFindKey;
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

export function installComposerGlow(compaction?: CompactionTracker) {
  let frame = 0;
  let enabled = false;
  let previewTimer = 0;
  let previewActive = false;
  const mounted = new Map<Element, HTMLElement>();
  function paint(target: Element, active: boolean, waiting: boolean, compacting: boolean) {
    const current = mounted.get(target);
    if (active) {
      const glow = current ?? createBeam();
      if (!current) mounted.set(target, glow);
      if (glow.parentElement !== target) target.append(glow);
      glow.toggleAttribute("data-waiting", waiting);
      glow.toggleAttribute("data-compacting", !waiting && compacting);
      glow.toggleAttribute("data-running", true);
      return;
    }
    if (!current?.hasAttribute("data-running")) return;
    current.removeAttribute("data-running");
    current.removeAttribute("data-waiting");
    current.removeAttribute("data-compacting");
    const remove = () => {
      if (current.hasAttribute("data-running") || mounted.get(target) !== current) return;
      mounted.delete(target);
      current.remove();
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
    for (const [target, glow] of mounted) {
      if (!target.isConnected || !target.matches(surface)) {
        glow.remove();
        mounted.delete(target);
      }
    }
    if (enabled) {
      document.querySelectorAll(surface).forEach((el) => {
        const compacting = !previewActive && isCompactingTarget(el, compaction);
        const isRunning = previewActive || compacting || running(el);
        const waiting = !previewActive && isRunning && isWaiting(el);
        paint(el, isRunning, waiting, compacting);
      });
    } else {
      mounted.forEach((_, target) => paint(target, false, false, false));
    }
  }
  function schedule() {
    frame ||= requestAnimationFrame(sync);
  }
  const unsubCompaction = compaction?.subscribe(() => {
    if (enabled) schedule();
  });
  const observer = new MutationObserver((records) => {
    if (frame) return;
    for (const { target, type, addedNodes, removedNodes, attributeName } of records) {
      if (!(target instanceof Element)) continue;
      if (type === "attributes") {
        if (attributeName !== "aria-label" || target.closest(form)) return schedule();
        continue;
      }
      if (target.closest(form + "," + row + "," + indicator + "," + compactionRow))
        return schedule();
      for (const node of [...addedNodes, ...removedNodes]) {
        if (
          node instanceof Element &&
          (node.matches(relevant) || (node.childElementCount && node.querySelector(relevant)))
        )
          return schedule();
      }
    }
  });
  return {
    setEnabled(next: boolean) {
      if (enabled === next) return;
      enabled = next;
      if (enabled)
        observer.observe(document.body, {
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
      else {
        observer.disconnect();
        if (previewTimer) {
          clearTimeout(previewTimer);
          previewTimer = 0;
          previewActive = false;
        }
      }
      schedule();
    },
    preview(durationMs = 4000) {
      if (!enabled) return;
      previewActive = true;
      if (previewTimer) clearTimeout(previewTimer);
      previewTimer = window.setTimeout(() => {
        previewTimer = 0;
        previewActive = false;
        schedule();
      }, durationMs);
      schedule();
    },
    dispose() {
      unsubCompaction?.();
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (previewTimer) clearTimeout(previewTimer);
      mounted.forEach((glow) => glow.remove());
      mounted.clear();
    },
  };
}
