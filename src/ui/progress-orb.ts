import { hasRunningAction } from "./composer-glow.ts";
import { isCompactingInDom, type CompactionTracker } from "./compaction-state.ts";

export type OrbStage =
  | "solving"
  | "searching"
  | "working"
  | "composing"
  | "compacting"
  | "connecting";

export const ORB_STAGES: readonly OrbStage[] = [
  "solving",
  "searching",
  "working",
  "composing",
  "compacting",
  "connecting",
];

export interface OrbStateSnapshot {
  stage: OrbStage;
  active: boolean;
  waiting: boolean;
  completedSteps: number;
  totalSteps: number;
}

export interface OrbLabels {
  title: string;
  stages: Record<OrbStage, string>;
  waiting: string;
  idle: string;
  steps: (completed: number, total: number) => string;
}

export interface OrbOptions {
  enabled: boolean;
  colors: [string, string, string];
  fps: number;
}

type Vec3 = [number, number, number];

const PARTICLE_COUNT = 84;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const DETAILS_CARD_SELECTOR = "[data-thread-details-card]";
const WORKING_ICON_SELECTOR = '.lucide-circle-dashed,.lucide-circle-dot-dashed,[aria-busy="true"]';
const AMBER_COLORS: [string, string, string] = ["#f59e0b", "#fde68a", "#d97706"];
const COMPACT_COLORS: [string, string, string] = ["#a855f7", "#e879f9", "#6366f1"];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return [99, 102, 241];
  const n = Number.parseInt(clean, 16);
  if (!Number.isFinite(n)) return [99, 102, 241];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function buildFormation(stage: OrbStage, count = PARTICLE_COUNT): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const idx = i + 0.5;
    if (stage === "solving") {
      // Three interlocking tilted gyro rings
      const ring = i % 3;
      const angle = ((i - ring) / 3 / (count / 3)) * Math.PI * 2;
      const r = 0.88 + (i % 2) * 0.08;
      let x = Math.cos(angle) * r;
      let y = Math.sin(angle) * r;
      let z = Math.sin(angle * 2) * 0.14;
      if (ring === 1) {
        const ny = y * 0.45 - z * 0.89;
        const nz = y * 0.89 + z * 0.45;
        y = ny;
        z = nz;
      } else if (ring === 2) {
        const nx = x * 0.45 + z * 0.89;
        const nz = -x * 0.89 + z * 0.45;
        x = nx;
        z = nz;
      }
      points.push([x, y, z]);
    } else if (stage === "searching") {
      // Scanning latitude rings + equatorial radar dish
      const band = i % 5;
      const lat = ((band - 2) / 2.6) * (Math.PI * 0.44);
      const radius = Math.cos(lat) * 0.96;
      const theta = (i / 5 / (count / 5)) * Math.PI * 2 + band * 0.5;
      points.push([Math.cos(theta) * radius, Math.sin(lat) * 0.92, Math.sin(theta) * radius]);
    } else if (stage === "working") {
      // Octahedron wireframe + inner crystal core
      const edges: [Vec3, Vec3][] = [
        [
          [0, 1, 0],
          [1, 0, 0],
        ],
        [
          [0, 1, 0],
          [0, 0, 1],
        ],
        [
          [0, 1, 0],
          [-1, 0, 0],
        ],
        [
          [0, 1, 0],
          [0, 0, -1],
        ],
        [
          [0, -1, 0],
          [1, 0, 0],
        ],
        [
          [0, -1, 0],
          [0, 0, 1],
        ],
        [
          [0, -1, 0],
          [-1, 0, 0],
        ],
        [
          [0, -1, 0],
          [0, 0, -1],
        ],
        [
          [1, 0, 0],
          [0, 0, 1],
        ],
        [
          [0, 0, 1],
          [-1, 0, 0],
        ],
        [
          [-1, 0, 0],
          [0, 0, -1],
        ],
        [
          [0, 0, -1],
          [1, 0, 0],
        ],
      ];
      const edge = edges[i % edges.length];
      const u = (Math.floor(i / edges.length) + 0.5) / Math.ceil(count / edges.length);
      const scale = 1.02;
      points.push([
        (edge[0][0] + (edge[1][0] - edge[0][0]) * u) * scale,
        (edge[0][1] + (edge[1][1] - edge[0][1]) * u) * scale,
        (edge[0][2] + (edge[1][2] - edge[0][2]) * u) * scale,
      ]);
    } else if (stage === "composing") {
      // Harmonic breathing Fibonacci sphere
      const y = 1 - (idx / count) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = GOLDEN_ANGLE * i;
      const pulse = 0.88 + 0.14 * Math.sin(t * Math.PI * 6);
      points.push([Math.cos(theta) * r * pulse, y * pulse, Math.sin(theta) * r * pulse]);
    } else if (stage === "compacting") {
      // Inward-spiraling dual vortex compressing toward a compact dense core
      const arm = i % 2;
      const u = (i / count) * 1.0;
      const angle = u * Math.PI * 6 + arm * Math.PI;
      const r = 0.22 + (1 - u) * 0.72;
      const y = (u - 0.5) * 1.18 * (0.45 + 0.55 * (1 - u));
      points.push([Math.cos(angle) * r, y, Math.sin(angle) * r]);
    } else {
      // Calm constellation sphere (connecting / idle)
      const y = 1 - (idx / count) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y)) * 0.78;
      const theta = GOLDEN_ANGLE * i;
      points.push([Math.cos(theta) * r, y * 0.78, Math.sin(theta) * r]);
    }
  }
  return points;
}

export function detectOrbStage(
  root: ParentNode = document,
  compaction?: CompactionTracker,
): OrbStateSnapshot {
  const column = root.querySelector("[data-chat-column]") ?? root;
  const entries = Array.from(column.querySelectorAll("[data-work-entry-id][data-v2-item-type]"));
  let completedSteps = 0;
  let activeType: string | null = null;
  for (const entry of entries) {
    if (entry.querySelector(WORKING_ICON_SELECTOR)) {
      activeType = entry.getAttribute("data-v2-item-type");
    } else {
      completedSteps++;
    }
  }

  const compacting =
    (column instanceof Element && compaction?.isScopeCompacting(column)) ||
    isCompactingInDom(column);

  const waiting =
    column.querySelector("[data-pending-user-input-options]") !== null ||
    document.querySelector(
      '[data-thread-item] [data-sidebar-row][aria-current="page"] .text-warning-foreground:not(.lucide-square-pen):not([data-testid^="sidebar-host-pressure-"])',
    ) !== null;

  const form = column.querySelector('[data-chat-composer-form="true"]');
  const composerActive =
    !!form &&
    (form.matches('[aria-busy="true"]') ||
      hasRunningAction(form.querySelectorAll("button[aria-label]")));

  const active = compacting || waiting || activeType !== null || composerActive;
  let stage: OrbStage = "connecting";
  if (compacting) stage = "compacting";
  else if (activeType === "reasoning") stage = "solving";
  else if (activeType === "file_search" || activeType === "web_search") stage = "searching";
  else if (activeType !== null) stage = "working";
  else if (active) stage = "composing";

  return {
    stage,
    active,
    waiting,
    completedSteps,
    totalSteps: entries.length,
  };
}

export interface OrbCanvasHandle {
  setState(stage: OrbStage, active: boolean, waiting: boolean): void;
  setStyle(colors: [string, string, string], fps: number): void;
  dispose(): void;
}

export function createOrbCanvas(
  canvas: HTMLCanvasElement,
  size: number,
  initial: {
    stage: OrbStage;
    active: boolean;
    waiting: boolean;
    colors: [string, string, string];
    fps: number;
  },
): OrbCanvasHandle {
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;

  let stage = initial.stage;
  let active = initial.active;
  let waiting = initial.waiting;
  let colors = initial.colors;
  let fps = initial.fps;
  let targets = buildFormation(stage);
  const current: Vec3[] = targets.map((p) => [p[0], p[1], p[2]]);

  let rotY = 0;
  let rotX = 0.28;
  let phase = 0;
  let frame = 0;
  let lastDrawMs = 0;
  let lastStepMs = 0;
  let visible = true;
  let focused = typeof document === "undefined" ? true : document.hasFocus();
  let disposed = false;

  const reducedMotion =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

  function renderFrame(now: number) {
    if (!ctx) return;
    const dt = lastStepMs ? Math.min(0.05, (now - lastStepMs) / 1000) : 0.016;
    lastStepMs = now;

    const speed = active
      ? stage === "compacting"
        ? 1.85
        : stage === "working"
          ? 1.55
          : stage === "solving"
            ? 1.25
            : 1.05
      : 0.42;
    rotY += dt * speed;
    rotX = 0.28 + Math.sin(phase * 0.65) * 0.22;
    phase += dt * (active ? 2.4 : 0.9);

    const morph = Math.min(1, dt * 6.5);
    for (let i = 0; i < current.length; i++) {
      current[i][0] += (targets[i][0] - current[i][0]) * morph;
      current[i][1] += (targets[i][1] - current[i][1]) * morph;
      current[i][2] += (targets[i][2] - current[i][2]) * morph;
    }

    const palette = waiting ? AMBER_COLORS : stage === "compacting" ? COMPACT_COLORS : colors;
    const rgb = palette.map(hexToRgb);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const radius = size * 0.35;

    // Soft core aura
    const core = ctx.createRadialGradient(cx, cy, 1, cx, cy, radius * 1.15);
    const [cr, cg, cb] = rgb[0];
    core.addColorStop(0, `rgba(${cr},${cg},${cb},${active ? 0.28 : 0.14})`);
    core.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.15, 0, Math.PI * 2);
    ctx.fill();

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);

    const projected: Array<{
      x: number;
      y: number;
      z: number;
      scale: number;
      colorIdx: number;
    }> = [];

    for (let i = 0; i < current.length; i++) {
      let [px, py, pz] = current[i];
      if (stage === "composing" && active) {
        const wave = 1 + 0.08 * Math.sin(phase * 2 + i * 0.35);
        px *= wave;
        py *= wave;
        pz *= wave;
      } else if (stage === "searching" && active) {
        const scan = 1 + 0.1 * Math.sin(phase * 2.5 - py * 3.2);
        px *= scan;
        pz *= scan;
      } else if (stage === "compacting" && active) {
        const squeeze =
          0.66 + 0.32 * (0.5 + 0.5 * Math.cos(phase * 2.1 - (i / current.length) * Math.PI * 2));
        px *= squeeze;
        py *= squeeze;
        pz *= squeeze;
      }
      const rx = px * cosY - pz * sinY;
      const rz1 = px * sinY + pz * cosY;
      const ry = py * cosX - rz1 * sinX;
      const rz = py * sinX + rz1 * cosX;
      const depth = 2.6 / (2.6 - rz);
      projected.push({
        x: cx + rx * radius * depth,
        y: cy + ry * radius * depth,
        z: rz,
        scale: depth,
        colorIdx: i % 3,
      });
    }

    // Subtle constellation links on sparse nearby points
    ctx.lineWidth = 0.65;
    const maxDistSq = (radius * 0.44) ** 2;
    for (let i = 0; i < projected.length; i += 2) {
      const a = projected[i];
      if (a.z < -0.2) continue;
      for (let j = i + 1; j < projected.length; j += 3) {
        const b = projected[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < maxDistSq) {
          const alpha = (1 - d2 / maxDistSq) * (active ? 0.24 : 0.13);
          const [lr, lg, lb] = rgb[a.colorIdx];
          ctx.strokeStyle = `rgba(${lr},${lg},${lb},${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    projected.sort((a, b) => a.z - b.z);
    for (const p of projected) {
      const normZ = Math.max(0, Math.min(1, (p.z + 1.1) / 2.2));
      const alpha = (0.22 + normZ * 0.78) * (active ? 1 : 0.72);
      const r = Math.max(0.85, (1.1 + normZ * 1.45) * p.scale * (size / 64));
      const [pr, pg, pb] = rgb[p.colorIdx];
      ctx.fillStyle = `rgba(${pr},${pg},${pb},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function shouldRun() {
    return !disposed && !reducedMotion && visible && !document.hidden && focused;
  }

  function tick(now: number) {
    frame = 0;
    if (!shouldRun()) return;
    const minInterval = fps > 0 ? 1000 / fps : 0;
    if (!lastDrawMs || now - lastDrawMs >= minInterval - 1) {
      lastDrawMs = now;
      renderFrame(now);
    }
    frame = requestAnimationFrame(tick);
  }

  function kick() {
    if (disposed) return;
    if (reducedMotion) {
      renderFrame(performance.now());
      return;
    }
    if (shouldRun()) {
      if (!frame) frame = requestAnimationFrame(tick);
    } else if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  const onVis = () => {
    lastStepMs = 0;
    kick();
  };
  const onFocus = () => {
    focused = true;
    lastStepMs = 0;
    kick();
  };
  const onBlur = () => {
    focused = false;
    kick();
  };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver === "function") {
    io = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      lastStepMs = 0;
      kick();
    });
    io.observe(canvas);
  }

  renderFrame(performance.now());
  kick();

  return {
    setState(nextStage, nextActive, nextWaiting) {
      if (stage !== nextStage) {
        stage = nextStage;
        targets = buildFormation(stage);
      }
      active = nextActive;
      waiting = nextWaiting;
      renderFrame(performance.now());
      if (!reducedMotion) kick();
    },
    setStyle(nextColors, nextFps) {
      colors = nextColors;
      fps = nextFps;
      renderFrame(performance.now());
      if (!reducedMotion) kick();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    },
  };
}

function detailsContentContainer(card: Element) {
  const box = card.querySelector(
    '[data-slot="scroll-area-viewport"],[data-base-ui-scroll-area-viewport],[data-scroll-area-viewport]',
  )?.firstElementChild;
  if (!(box instanceof HTMLElement)) return card;
  if (box.style.minWidth !== "0px" && box.dataset.slot !== "scroll-area-content") return box;
  const kids = box.querySelectorAll(":scope > :not([data-t3p-mount])");
  return kids.length === 1 && kids[0].tagName === "DIV" ? kids[0] : box;
}

export function installProgressOrb(getLabels: () => OrbLabels, compaction?: CompactionTracker) {
  let opts: OrbOptions = {
    enabled: false,
    colors: ["#6366f1", "#6366f1", "#6366f1"],
    fps: 0,
  };
  let frame = 0;
  let disposed = false;
  const mounted = new Map<
    Element,
    {
      host: HTMLElement;
      orb: OrbCanvasHandle;
      stageEl: HTMLElement;
      metaEl: HTMLElement;
      dotsEl: HTMLElement;
    }
  >();

  function unmountAll() {
    for (const entry of mounted.values()) {
      entry.orb.dispose();
      entry.host.remove();
    }
    mounted.clear();
  }

  function updateEntry(
    entry: {
      host: HTMLElement;
      orb: OrbCanvasHandle;
      stageEl: HTMLElement;
      metaEl: HTMLElement;
      dotsEl: HTMLElement;
    },
    snap: OrbStateSnapshot,
  ) {
    const labels = getLabels();
    entry.orb.setState(snap.stage, snap.active, snap.waiting);
    entry.orb.setStyle(opts.colors, opts.fps);
    entry.host.toggleAttribute("data-active", snap.active);
    entry.host.toggleAttribute("data-waiting", snap.waiting);
    entry.host.toggleAttribute("data-compacting", snap.stage === "compacting");
    const stageText = snap.waiting
      ? labels.waiting
      : snap.active
        ? labels.stages[snap.stage]
        : labels.idle;
    if (entry.stageEl.textContent !== stageText) entry.stageEl.textContent = stageText;

    const metaText =
      snap.stage === "compacting"
        ? labels.title
        : snap.totalSteps > 0
          ? labels.steps(snap.completedSteps, snap.totalSteps)
          : labels.title;
    if (entry.metaEl.textContent !== metaText) entry.metaEl.textContent = metaText;

    const filled =
      snap.stage === "compacting"
        ? 8
        : snap.totalSteps > 0
          ? Math.min(
              12,
              Math.max(
                snap.active ? 2 : 0,
                Math.round((snap.completedSteps / snap.totalSteps) * 12),
              ),
            )
          : snap.active
            ? 5
            : 0;
    const dots = entry.dotsEl.children;
    for (let i = 0; i < dots.length; i++) {
      dots[i].toggleAttribute("data-filled", i < filled);
      dots[i].toggleAttribute("data-pulse", snap.active && i === Math.min(11, filled));
    }
  }

  function mountCard(card: Element, snap: OrbStateSnapshot) {
    const parent = detailsContentContainer(card);
    const host = document.createElement("div");
    host.className = "t3p-orb-host";
    host.dataset.t3pMount = "progress-orb";

    const inner = document.createElement("div");
    inner.className = "t3p-orb-card";

    const canvas = document.createElement("canvas");
    canvas.className = "t3p-orb-canvas";
    canvas.setAttribute("aria-hidden", "true");

    const info = document.createElement("div");
    info.className = "t3p-orb-info";

    const stageEl = document.createElement("div");
    stageEl.className = "t3p-orb-stage";

    const metaEl = document.createElement("div");
    metaEl.className = "t3p-orb-meta";

    const dotsEl = document.createElement("div");
    dotsEl.className = "t3p-orb-dots";
    dotsEl.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 12; i++) dotsEl.append(document.createElement("span"));

    info.append(stageEl, metaEl, dotsEl);
    inner.append(canvas, info);
    host.append(inner);
    parent.prepend(host);

    const orb = createOrbCanvas(canvas, 56, {
      stage: snap.stage,
      active: snap.active,
      waiting: snap.waiting,
      colors: opts.colors,
      fps: opts.fps,
    });
    const entry = { host, orb, stageEl, metaEl, dotsEl };
    mounted.set(card, entry);
    updateEntry(entry, snap);
  }

  function sync() {
    frame = 0;
    if (disposed) return;
    if (!opts.enabled) {
      unmountAll();
      return;
    }
    const snap = detectOrbStage(document, compaction);
    const cards = Array.from(document.querySelectorAll(DETAILS_CARD_SELECTOR));
    for (const [card, entry] of mounted) {
      if (!card.isConnected || !cards.includes(card)) {
        entry.orb.dispose();
        entry.host.remove();
        mounted.delete(card);
      }
    }
    for (const card of cards) {
      const existing = mounted.get(card);
      if (existing) updateEntry(existing, snap);
      else mountCard(card, snap);
    }
  }

  function schedule() {
    if (!disposed) frame ||= requestAnimationFrame(sync);
  }

  const ORB_RELEVANT_SELECTOR = `${DETAILS_CARD_SELECTOR},[data-chat-composer-form],[data-work-entry-id],[data-thread-item],[data-timeline-row-kind="context-compaction"],[data-timeline-row-kind="working"],[data-thread-now-line]`;

  const observer = new MutationObserver((records) => {
    if (frame || disposed) return;
    for (const { target, addedNodes, removedNodes } of records) {
      if (!(target instanceof Element)) continue;
      if (target.closest("[data-t3p-mount]")) continue;
      if (
        target.closest(ORB_RELEVANT_SELECTOR) ||
        target.matches(ORB_RELEVANT_SELECTOR) ||
        target.querySelector?.(DETAILS_CARD_SELECTOR)
      )
        return schedule();
      for (const node of [...addedNodes, ...removedNodes]) {
        if (
          node instanceof Element &&
          (node.matches(ORB_RELEVANT_SELECTOR) ||
            (node.childElementCount > 0 && node.querySelector(ORB_RELEVANT_SELECTOR)))
        )
          return schedule();
      }
    }
  });

  const unsubCompaction = compaction?.subscribe(() => {
    if (opts.enabled) schedule();
  });

  return {
    configure(next: OrbOptions) {
      const wasEnabled = opts.enabled;
      opts = { ...next };
      if (opts.enabled && !wasEnabled) {
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["aria-label", "aria-busy", "aria-current", "data-v2-item-type"],
        });
      } else if (!opts.enabled && wasEnabled) {
        observer.disconnect();
      }
      schedule();
    },
    refreshLabels() {
      if (opts.enabled) schedule();
    },
    dispose() {
      disposed = true;
      unsubCompaction?.();
      observer.disconnect();
      cancelAnimationFrame(frame);
      unmountAll();
    },
  };
}
