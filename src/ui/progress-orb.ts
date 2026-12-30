import { hasRunningAction } from "./composer-glow.ts";
import { isCompactingInDom, type CompactionTracker } from "./compaction-state.ts";
import type { DomObserverHub } from "./dom-observer.ts";
import {
  detailsContentContainer,
  detailsKey,
  observeCurrentItem,
  scopedThreadKey,
  type ThreadAppearanceSource,
} from "./thread-appearance.ts";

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
  needsInput: boolean;
  completedSteps: number;
  totalSteps: number;
}

export interface OrbLabels {
  title: string;
  stages: Record<OrbStage, string>;
  waiting: string;
  input: string;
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
const TAU = Math.PI * 2;
const IDLE_FPS = 12;
const DETAILS_CARD_SELECTOR = "[data-thread-details-card]";
const WORKING_ICON_SELECTOR = '.lucide-circle-dashed,.lucide-circle-dot-dashed,[aria-busy="true"]';
const AMBER_COLORS: [string, string, string] = ["#f59e0b", "#fde68a", "#d97706"];
const COMPACT_COLORS: [string, string, string] = ["#a855f7", "#e879f9", "#6366f1"];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex.trim();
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
      const angle = ((i - ring) / 3 / (count / 3)) * TAU;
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
      const theta = (i / 5 / (count / 5)) * TAU + band * 0.5;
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
      const u = i / count;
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

// Cache formation coordinates across all orb instances.
const formationCache = new Map<OrbStage, Float32Array>();
function formationBuffer(stage: OrbStage): Float32Array {
  let buf = formationCache.get(stage);
  if (buf) return buf;
  const pts = buildFormation(stage, PARTICLE_COUNT);
  buf = new Float32Array(PARTICLE_COUNT * 3);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    buf[i * 3] = pts[i][0];
    buf[i * 3 + 1] = pts[i][1];
    buf[i * 3 + 2] = pts[i][2];
  }
  formationCache.set(stage, buf);
  return buf;
}

// Only T3's task plan has a known total. The virtualized work log can
// include historical tools and omit steps outside the current viewport.
export function taskProgress(text: string | null | undefined) {
  const match = text?.trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (match) {
    const completedSteps = Number(match[1]);
    const totalSteps = Number(match[2]);
    if (Number.isSafeInteger(totalSteps) && completedSteps <= totalSteps)
      return { completedSteps, totalSteps };
  }
  return { completedSteps: 0, totalSteps: 0 };
}

const taskSelector = '[data-thread-details-block-id="tasks"]';

export function detectOrbStage(
  root: ParentNode = document,
  compaction?: CompactionTracker,
  threads?: ThreadAppearanceSource,
  card?: Element,
  currentItem?: string,
): OrbStateSnapshot {
  const column = root instanceof Element ? root : root.querySelector("[data-chat-column]");
  const key = detailsKey(card) ?? scopedThreadKey(column);
  const thread = threads?.get(key);
  const pane = column?.closest("[data-side-chat-pane]");
  const samePane = (node: Element) => node.closest("[data-side-chat-pane]") === pane;
  const scope = column ?? root;
  const activeEntry = !thread
    ? Array.from(
        scope.querySelectorAll<Element>("[data-work-entry-id][data-v2-item-type]"),
      ).findLast((entry) => samePane(entry) && entry.querySelector(WORKING_ICON_SELECTOR))
    : undefined;
  const activeType = activeEntry?.getAttribute("data-v2-item-type");
  const compacting =
    column && compaction ? compaction.isScopeCompacting(column) : isCompactingInDom(scope);
  const form = Array.from(scope.querySelectorAll('[data-chat-composer-form="true"]')).find(
    samePane,
  );
  const needsInput =
    !!thread?.needsInput || !!form?.querySelector("[data-pending-user-input-options]");
  const waiting =
    needsInput ||
    (thread?.waiting ??
      !!(
        key &&
        document.querySelector(
          '[data-thread-item="' +
            CSS.escape(key) +
            '"] .text-warning-foreground:not(.lucide-square-pen):not([data-testid^="sidebar-host-pressure-"])',
        )
      ));
  const composerActive =
    !!form &&
    (form.matches('[aria-busy="true"]') ||
      hasRunningAction(form.querySelectorAll("button[aria-label]")));
  const active = !!(thread?.running || compacting || waiting || activeType || composerActive);
  const type = active ? (currentItem ?? activeType) : null;
  let stage: OrbStage = "connecting";
  if (compacting || type === "compaction") stage = "compacting";
  else if (type === "reasoning") stage = "solving";
  else if (type === "file_search" || type === "web_search") stage = "searching";
  else if (type && type !== "assistant_message") stage = "working";
  else if (active) stage = "composing";
  const plan = (card ?? scope).querySelector(taskSelector + " .tabular-nums")?.textContent;
  return { stage, active, waiting, needsInput, ...taskProgress(plan) };
}

export interface OrbCanvasHandle {
  setState(stage: OrbStage, active: boolean, waiting: boolean): void;
  setStyle(colors: [string, string, string], fps: number): void;
  dispose(): void;
}

const DEPTH_BANDS = 3; // back, mid, front alpha buckets -> 9 batched particle fills max

export function createOrbCanvas(
  canvas: HTMLCanvasElement,
  size: number,
  initial: {
    stage: OrbStage;
    active: boolean;
    waiting: boolean;
    colors: [string, string, string];
    fps: number;
    animateIdle?: boolean;
  },
): OrbCanvasHandle {
  const ctx =
    canvas.getContext("2d", { alpha: true, desynchronized: true }) ?? canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);

  let stage = initial.stage;
  let active = initial.active;
  let waiting = initial.waiting;
  let colors: [string, string, string] = [initial.colors[0], initial.colors[1], initial.colors[2]];
  let fps = initial.fps;
  let targets = formationBuffer(stage);

  // Pre-allocated zero-GC buffers (no per-frame objects, arrays, or string formatting).
  const cur = new Float32Array(targets);
  const projX = new Float32Array(PARTICLE_COUNT);
  const projY = new Float32Array(PARTICLE_COUNT);
  const projZ = new Float32Array(PARTICLE_COUNT);
  const projR = new Float32Array(PARTICLE_COUNT);
  // Single-pass O(N) scatter buckets: 3 depth bands * 3 color channels = 9 flat buckets.
  const BUCKET_COUNT = DEPTH_BANDS * 3;
  const buckets = new Uint8Array(BUCKET_COUNT * PARTICLE_COUNT);
  const bucketLen = new Uint8Array(BUCKET_COUNT);

  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.35;
  const radiusScale = size / 64;
  const maxDistSq = (radius * 0.44) ** 2;

  // Pre-cached palette styles rebuilt ONLY when palette/active changes.
  let paletteKey = "";
  let auraGradient: CanvasGradient | null = null;
  const strokeStyles: string[] = ["", "", ""];
  // 3 color channels * 3 depth bands = 9 batched fill styles.
  const fillStyles: string[] = Array.from({ length: 3 * DEPTH_BANDS }, () => "");

  function syncPaletteCache() {
    const pal = waiting ? AMBER_COLORS : stage === "compacting" ? COMPACT_COLORS : colors;
    const nextKey = `${pal[0]}|${pal[1]}|${pal[2]}|${active ? 1 : 0}`;
    if (nextKey === paletteKey) return;
    paletteKey = nextKey;

    const rgb = [hexToRgb(pal[0]), hexToRgb(pal[1]), hexToRgb(pal[2])];
    if (ctx) {
      const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, radius * 1.15);
      grad.addColorStop(0, `rgba(${rgb[0][0]},${rgb[0][1]},${rgb[0][2]},${active ? 0.28 : 0.14})`);
      grad.addColorStop(1, `rgba(${rgb[0][0]},${rgb[0][1]},${rgb[0][2]},0)`);
      auraGradient = grad;
    }
    const lineAlpha = active ? 0.16 : 0.09;
    const bandAlphas = active ? [0.34, 0.66, 0.96] : [0.24, 0.48, 0.72];
    for (let c = 0; c < 3; c++) {
      const [r, g, b] = rgb[c];
      strokeStyles[c] = `rgba(${r},${g},${b},${lineAlpha})`;
      for (let band = 0; band < DEPTH_BANDS; band++) {
        fillStyles[c * DEPTH_BANDS + band] = `rgba(${r},${g},${b},${bandAlphas[band]})`;
      }
    }
  }

  let rotY = 0;
  let rotX = 0.28;
  let phase = 0;
  let frame = 0;
  let lastDrawMs = 0;
  let lastStepMs = 0;
  let visible = true;
  let focused = typeof document === "undefined" ? true : document.hasFocus();
  let disposed = false;

  const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let reducedMotion = motionQuery?.matches ?? false;

  function renderFrame(now: number) {
    if (!ctx) return;
    syncPaletteCache();

    const stationary = reducedMotion || (!active && !initial.animateIdle);
    const dt = stationary ? 0 : lastStepMs ? Math.min(0.05, (now - lastStepMs) / 1000) : 0.016;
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

    const morph = stationary ? 1 : Math.min(1, dt * 6.5);
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const isComposing = stage === "composing" && active;
    const isSearching = stage === "searching" && active;
    const isCompacting = stage === "compacting" && active;

    bucketLen.fill(0);

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const o = i * 3;
      const x = (cur[o] += (targets[o] - cur[o]) * morph);
      const y = (cur[o + 1] += (targets[o + 1] - cur[o + 1]) * morph);
      const z = (cur[o + 2] += (targets[o + 2] - cur[o + 2]) * morph);
      let px = x;
      let py = y;
      let pz = z;
      if (isComposing) {
        const wave = 1 + 0.08 * Math.sin(phase * 2 + i * 0.35);
        px *= wave;
        py *= wave;
        pz *= wave;
      } else if (isSearching) {
        const scan = 1 + 0.1 * Math.sin(phase * 2.5 - py * 3.2);
        px *= scan;
        pz *= scan;
      } else if (isCompacting) {
        const squeeze =
          0.66 + 0.32 * (0.5 + 0.5 * Math.cos(phase * 2.1 - (i / PARTICLE_COUNT) * TAU));
        px *= squeeze;
        py *= squeeze;
        pz *= squeeze;
      }
      const rx = px * cosY - pz * sinY;
      const rz1 = px * sinY + pz * cosY;
      const ry = py * cosX - rz1 * sinX;
      const rz = py * sinX + rz1 * cosX;
      const depth = 2.6 / (2.6 - rz);
      projX[i] = cx + rx * radius * depth;
      projY[i] = cy + ry * radius * depth;
      projZ[i] = rz;
      const normZ = Math.max(0, Math.min(1, (rz + 1.1) / 2.2));
      const r = (1.1 + normZ * 1.45) * depth * radiusScale;
      projR[i] = r > 0.85 ? r : 0.85;

      // Single-pass O(N) bucket scatter by (depthBand, colorChannel) — eliminates O(N log N) sort.
      const band = rz < -0.32 ? 0 : rz < 0.32 ? 1 : 2;
      const bucket = band * 3 + (i % 3);
      buckets[bucket * PARTICLE_COUNT + bucketLen[bucket]++] = i;
    }

    ctx.clearRect(0, 0, size, size);

    // 1 draw call: soft core aura
    if (auraGradient) {
      ctx.fillStyle = auraGradient;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.15, 0, TAU);
      ctx.fill();
    }

    // <= 3 batched draw calls for ALL constellation links (stepping by 6 hits i%2===0 && i%3===c directly).
    ctx.lineWidth = 0.65;
    for (let c = 0; c < 3; c++) {
      let hasLine = false;
      const start = c === 0 ? 0 : c === 1 ? 4 : 2;
      for (let i = start; i < PARTICLE_COUNT; i += 6) {
        if (projZ[i] < -0.2) continue;
        const ax = projX[i];
        const ay = projY[i];
        for (let j = i + 1; j < PARTICLE_COUNT; j += 3) {
          const dx = ax - projX[j];
          const dy = ay - projY[j];
          if (dx * dx + dy * dy < maxDistSq) {
            if (!hasLine) {
              ctx.beginPath();
              hasLine = true;
            }
            ctx.moveTo(ax, ay);
            ctx.lineTo(projX[j], projY[j]);
          }
        }
      }
      if (hasLine) {
        ctx.strokeStyle = strokeStyles[c];
        ctx.stroke();
      }
    }

    // <= 9 batched draw calls for ALL 84 particles (back-to-front by depth band & color).
    for (let band = 0; band < DEPTH_BANDS; band++) {
      for (let c = 0; c < 3; c++) {
        const bucket = band * 3 + c;
        const len = bucketLen[bucket];
        if (len === 0) continue;
        const base = bucket * PARTICLE_COUNT;
        ctx.beginPath();
        for (let k = 0; k < len; k++) {
          const idx = buckets[base + k];
          const x = projX[idx];
          const y = projY[idx];
          const r = projR[idx];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fillStyle = fillStyles[c * DEPTH_BANDS + band];
        ctx.fill();
      }
    }
  }

  function shouldRun() {
    return (
      !disposed &&
      !reducedMotion &&
      (active || !!initial.animateIdle) &&
      visible &&
      !document.hidden &&
      focused
    );
  }

  function effectiveFps() {
    if (!active) return fps > 0 ? Math.min(fps, IDLE_FPS) : IDLE_FPS;
    return fps;
  }

  function tick(now: number) {
    frame = 0;
    if (!shouldRun()) return;
    const cap = effectiveFps();
    const minInterval = cap > 0 ? 1000 / cap : 0;
    if (!lastDrawMs || now - lastDrawMs >= minInterval - 1) {
      lastDrawMs = now;
      renderFrame(now);
    }
    frame = requestAnimationFrame(tick);
  }

  function kick() {
    if (disposed) return;
    if (!shouldRun() && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    if (reducedMotion) {
      renderFrame(performance.now());
      return;
    }
    if (shouldRun() && !frame) frame = requestAnimationFrame(tick);
  }

  const onVis = () => {
    lastStepMs = 0;
    kick();
  };
  const syncMotion = () => {
    reducedMotion = motionQuery?.matches ?? false;
    onVis();
  };
  motionQuery?.addEventListener("change", syncMotion);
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
      if (stage === nextStage && active === nextActive && waiting === nextWaiting) return;
      if (stage !== nextStage) {
        stage = nextStage;
        targets = formationBuffer(stage);
      }
      active = nextActive;
      waiting = nextWaiting;
      renderFrame(performance.now());
      if (!reducedMotion) kick();
    },
    setStyle(nextColors, nextFps) {
      if (
        colors[0] === nextColors[0] &&
        colors[1] === nextColors[1] &&
        colors[2] === nextColors[2] &&
        fps === nextFps
      )
        return;
      colors = [nextColors[0], nextColors[1], nextColors[2]];
      fps = nextFps;
      renderFrame(performance.now());
      if (!reducedMotion) kick();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      io?.disconnect();
      motionQuery?.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    },
  };
}

interface MountedOrbEntry {
  host: HTMLElement;
  orb: OrbCanvasHandle;
  stageEl: HTMLElement;
  metaEl: HTMLElement;
  dotsEl: HTMLElement;
  lastFilled: number;
  lastPulse: number;
  tasks: MutationObserver;
  taskBlock: Element | null;
  key?: string;
  itemType?: string;
  stopItem?: () => void;
}

export function installProgressOrb(
  getLabels: () => OrbLabels,
  compaction?: CompactionTracker,
  domHub?: DomObserverHub,
  threads?: ThreadAppearanceSource,
) {
  let opts: OrbOptions = {
    enabled: false,
    colors: ["#6366f1", "#6366f1", "#6366f1"],
    fps: 0,
  };
  let frame = 0;
  let disposed = false;
  let unsubDom: (() => void) | null = null;
  const mounted = new Map<Element, MountedOrbEntry>();

  function unmount(entry: MountedOrbEntry) {
    entry.stopItem?.();
    entry.tasks.disconnect();
    entry.orb.dispose();
    entry.host.remove();
  }
  function unmountAll() {
    for (const entry of mounted.values()) unmount(entry);
    mounted.clear();
  }

  function updateEntry(entry: MountedOrbEntry, snap: OrbStateSnapshot) {
    const key = snap.active ? detailsKey(entry.host) : undefined;
    if (key !== entry.key) {
      entry.stopItem?.();
      entry.itemType = undefined;
      entry.key = key;
      entry.stopItem = key
        ? observeCurrentItem(key, (type) => {
            entry.itemType = type;
            schedule();
          })
        : undefined;
    }
    const tasks = entry.host.closest(DETAILS_CARD_SELECTOR)?.querySelector(taskSelector) ?? null;
    if (tasks !== entry.taskBlock) {
      entry.tasks.disconnect();
      if (tasks) entry.tasks.observe(tasks, { subtree: true, characterData: true });
      entry.taskBlock = tasks;
    }
    const labels = getLabels();
    entry.orb.setState(snap.stage, snap.active, snap.waiting);
    entry.orb.setStyle(opts.colors, opts.fps);
    entry.host.toggleAttribute("data-active", snap.active);
    entry.host.toggleAttribute("data-waiting", snap.waiting);
    entry.host.toggleAttribute("data-compacting", snap.stage === "compacting");
    const stageText = snap.needsInput
      ? labels.input
      : snap.waiting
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

    // Only a known step count is determinate. The orb conveys ongoing work otherwise.
    const showProgress = snap.stage !== "compacting" && snap.totalSteps > 0;
    if (entry.dotsEl.hidden === showProgress) entry.dotsEl.hidden = !showProgress;
    const filled = showProgress ? Math.round((snap.completedSteps / snap.totalSteps) * 12) : 0;
    const pulseIdx = showProgress && snap.active && filled < 12 ? filled : -1;
    if (entry.lastFilled !== filled || entry.lastPulse !== pulseIdx) {
      entry.lastFilled = filled;
      entry.lastPulse = pulseIdx;
      const dots = entry.dotsEl.children;
      for (let i = 0; i < dots.length; i++) {
        dots[i].toggleAttribute("data-filled", i < filled);
        dots[i].toggleAttribute("data-pulse", i === pulseIdx);
      }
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
    stageEl.setAttribute("role", "status");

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
    const entry: MountedOrbEntry = {
      host,
      orb,
      stageEl,
      metaEl,
      dotsEl,
      lastFilled: -1,
      lastPulse: -2,
      tasks: new MutationObserver(schedule),
      taskBlock: null,
    };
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
    const cards = document.querySelectorAll(DETAILS_CARD_SELECTOR);
    for (const [card, entry] of mounted) {
      if (!card.isConnected || !entry.host.isConnected) {
        unmount(entry);
        mounted.delete(card);
      }
    }
    if (cards.length === 0) return;
    for (const card of cards) {
      const scope = card.closest("[data-side-chat-pane],[data-chat-column]") ?? document;
      const existing = mounted.get(card);
      const itemType = existing?.key === detailsKey(card) ? existing?.itemType : undefined;
      const snap = detectOrbStage(scope, compaction, threads, card, itemType);
      if (existing) updateEntry(existing, snap);
      else mountCard(card, snap);
    }
  }

  function schedule() {
    if (!disposed) frame ||= requestAnimationFrame(sync);
  }

  const fallbackObserver = domHub
    ? null
    : new MutationObserver(() => {
        if (!frame && !disposed) schedule();
      });

  const onActivity = () => {
    if (opts.enabled) schedule();
  };
  const unsubCompaction = compaction?.subscribe(onActivity);
  const unsubThreads = threads?.subscribe(onActivity);

  return {
    configure(next: OrbOptions) {
      const wasEnabled = opts.enabled;
      opts = { ...next };
      if (opts.enabled && !wasEnabled) {
        if (domHub) {
          unsubDom = domHub.subscribe("orb", schedule);
        } else {
          fallbackObserver?.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["aria-label", "aria-busy", "aria-current", "data-v2-item-type"],
          });
        }
      } else if (!opts.enabled && wasEnabled) {
        unsubDom?.();
        unsubDom = null;
        fallbackObserver?.disconnect();
      }
      schedule();
    },
    refreshLabels() {
      if (opts.enabled) schedule();
    },
    dispose() {
      disposed = true;
      unsubCompaction?.();
      unsubThreads?.();
      unsubDom?.();
      unsubDom = null;
      fallbackObserver?.disconnect();
      cancelAnimationFrame(frame);
      unmountAll();
    },
  };
}
