import { useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  resolveAnimationFps,
  resolveBeamColors,
  resolveBubbleColor,
  resolveOrbColors,
} from "../core/appearance.ts";
import { presetChanges, presets, selectedPreset, type Appearance } from "../core/preferences.ts";
import { createBeam, type GlowPreviewState } from "./composer-glow.ts";
import {
  ORB_STAGES,
  createOrbCanvas,
  type OrbCanvasHandle,
  type OrbStage,
} from "./progress-orb.ts";
import { matchesPresets, presetNames, type Translate } from "./settings-model.ts";
import { Picker } from "./PreferenceControls.tsx";
import { SavedLooks, type SavedLookProps } from "./SavedLooks.tsx";
import { SettingsIcon } from "./SettingsIcon.tsx";
import type { MessageKey } from "./i18n.ts";

type PreviewProps = { options: Appearance; t: Translate };

// Render the same structural elements for the five thumbnails and the larger
// layout preview, with the palette and geometry taken from each preset.
export function LayoutPreview({
  options: o,
  small = false,
}: {
  options: Appearance;
  small?: boolean;
}) {
  const beam = resolveBeamColors(o);
  const lines = o.compactLayout === "ultra" ? 4 : 3;
  return (
    <div
      class="t3p-look"
      aria-hidden="true"
      data-small={small}
      data-layout={o.messageLayout}
      data-composer={o.composerStyle}
      data-selection={o.selection}
      data-header={o.headerStyle}
      style={{
        "--ink": o.accentColor,
        "--bubble": resolveBubbleColor(o),
        "--first": beam[0],
        "--middle": beam[1],
        "--last": beam[2],
        "--row-gap":
          o.sidebarDensity === "ultra" ? "4px" : o.sidebarDensity === "compact" ? "6px" : "8px",
        "--leading": o.lineHeight || 1.55,
        "--stroke": o.weight === "600" ? "4px" : "3px",
        "--space":
          o.compactLayout === "ultra" ? "3px" : o.compactLayout === "compact" ? "5px" : "8px",
        "--round": (o.composerRadius || 16) + "px",
        "--reply": o.replyRule ? "2px" : "0px",
      }}
    >
      <div class="t3p-mini-window">
        <div class="t3p-mini-bar">
          <i />
          <i />
          <i />
        </div>
        <div class="t3p-mini-side">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div class="t3p-mini-body">
          <div class="t3p-mini-bubble" />
          <div class="t3p-mini-reply">
            {Array.from({ length: lines }, (_, i) => (
              <i key={i} />
            ))}
          </div>
          <div class="t3p-mini-field">
            <span />
            <i />
          </div>
        </div>
      </div>
    </div>
  );
}

export function Presets(props: SavedLookProps) {
  const { options, t, change, query } = props;
  const selected = selectedPreset(options);
  return (
    <section class="t3p-presets" aria-label={t("presets")}>
      <SavedLooks {...props} />
      {matchesPresets(query, t) && (
        <div class="t3p-preset-list" role="radiogroup" aria-label={t("presets")}>
          {presetNames.map((name) => (
            <label key={name}>
              <input
                type="radio"
                aria-label={t(name)}
                name="t3p-preset"
                checked={selected === name}
                disabled={!options.enabled}
                value={name}
                onChange={() => change(presetChanges(name), name)}
              />
              <LayoutPreview options={presets[name]} small />
              <span class="t3p-preset-name">{t(name)}</span>
              {selected === name && (
                <span class="t3p-preset-check">
                  <SettingsIcon name="check" size={12} />
                </span>
              )}
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

const stageKeys: Record<OrbStage, MessageKey> = {
  solving: "orbSolving",
  searching: "orbSearching",
  working: "orbWorking",
  composing: "orbComposing",
  compacting: "orbCompacting",
  connecting: "orbConnecting",
};

export function OrbPreview({ options, t }: PreviewProps) {
  const [stage, setStage] = useState<OrbStage>("solving");
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<OrbCanvasHandle | null>(null);
  const colors = resolveOrbColors(options);
  const fps = resolveAnimationFps(options.animationFps);
  useLayoutEffect(() => {
    if (!canvas.current) return;
    const orb = createOrbCanvas(canvas.current, 76, {
      stage,
      active: stage !== "connecting",
      waiting: false,
      colors,
      fps,
    });
    handle.current = orb;
    return () => {
      orb.dispose();
      handle.current = null;
    };
  }, []);
  useLayoutEffect(() => handle.current?.setState(stage, stage !== "connecting", false), [stage]);
  useLayoutEffect(
    () => handle.current?.setStyle(colors, fps),
    [colors[0], colors[1], colors[2], fps],
  );
  return (
    <div class="t3p-orb-sample">
      <canvas ref={canvas} class="t3p-orb-canvas" aria-hidden="true" />
      <Picker
        id="t3p-orb-stage"
        label={t("orbPreviewCaption")}
        value={stage}
        onChange={(value) => setStage(value as OrbStage)}
      >
        {ORB_STAGES.map((s) => (
          <option key={s} value={s}>
            {t(stageKeys[s])}
          </option>
        ))}
      </Picker>
    </div>
  );
}

export function ComposerPreview({
  options,
  t,
  onPreview,
}: PreviewProps & { onPreview?: (state: GlowPreviewState, origin: HTMLButtonElement) => void }) {
  const [state, setState] = useState<GlowPreviewState>("running");
  const composer = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const beam = createBeam();
    composer.current?.append(beam);
    glow.current = beam;
    beam.setAttribute("data-running", "");
    return () => {
      beam.remove();
      glow.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    glow.current?.toggleAttribute("data-waiting", state === "waiting");
    glow.current?.toggleAttribute("data-compacting", state === "compacting");
  }, [state]);
  return (
    <div class="t3p-beam-sample">
      <div class="t3p-preview-composer" ref={composer} data-style={options.composerStyle}>
        <Picker
          id="t3p-glow-state"
          label={t("glowPreviewCaption")}
          value={state}
          onChange={(v) => setState(v as GlowPreviewState)}
        >
          <option value="running">{t("sidebarPreviewRunning")}</option>
          <option value="waiting">{t("orbWaiting")}</option>
          <option value="compacting">{t("orbCompacting")}</option>
        </Picker>
        {onPreview && (
          <button
            class="t3p-preview-trigger"
            type="button"
            onClick={(e) => onPreview(state, e.currentTarget)}
          >
            {t("previewGlow")}
          </button>
        )}
      </div>
    </div>
  );
}

export function SidebarPreview({ options, t }: PreviewProps) {
  return (
    <div class="t3p-side-sample">
      <div class="t3p-preview-row" data-running="" data-style={options.sidebar}>
        <span />
        {t("sidebarPreviewRunning")}
      </div>
      <div class="t3p-preview-row" data-running="" data-waiting="" data-style={options.sidebar}>
        <span />
        {t("orbWaiting")}
      </div>
      <div class="t3p-preview-row" data-running="" data-compacting="" data-style={options.sidebar}>
        <span />
        {t("orbCompacting")}
      </div>
    </div>
  );
}

export function CodePreview({ options }: PreviewProps) {
  return (
    <div
      class="t3p-code-sample"
      aria-hidden="true"
      style={{ borderRadius: (options.codeRadius || 10) + "px" }}
    >
      <code>
        {options.lineNumbers && <span>1</span>}
        <b>const</b> theme = <em>"{options.accentColor}"</em>;
      </code>
      <code>
        {options.lineNumbers && <span>2</span>}
        <b>return</b> {"{ theme };"}
      </code>
    </div>
  );
}
