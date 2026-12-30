import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import {
  ACCENT_SWATCHES,
  BEAM_PALETTES,
  SIDEBAR_PALETTES,
  BUBBLE_PALETTES,
  choices,
  colorKeys,
  gradientStops,
  ranges,
  type Appearance,
  type ColorKey,
} from "../core/preferences.ts";
import {
  choiceLabel,
  colorChanges,
  customColors,
  isGradientStop,
  rangeValue,
  readColorInput,
  readRangeInput,
  type Palette,
  type RangeKey,
  type Setting,
  type Translate,
} from "./settings-model.ts";
import { SettingsIcon } from "./SettingsIcon.tsx";
import type { MessageKey } from "./i18n.ts";

export type Edit = (patch: Partial<Appearance>, label: MessageKey, continuous?: boolean) => void;
export type Controls = {
  options: Appearance;
  t: Translate;
  change: Edit;
  end: () => void;
};

export function Picker({
  id,
  value,
  disabled,
  onChange,
  children,
  label,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: ComponentChildren;
  label?: string;
}) {
  return (
    <span class="t3p-picker">
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {children}
      </select>
      <SettingsIcon name="choose" size={13} />
    </span>
  );
}

export function Toggle({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <input
      id={id}
      type="checkbox"
      class="t3p-pref-switch"
      role="switch"
      aria-label={label}
      disabled={disabled}
      checked={checked}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );
}

function ValueField<T extends number | string>({
  controlId,
  value,
  label,
  hint,
  disabled,
  parse,
  commit,
  numeric,
}: {
  controlId: string;
  value: string;
  label: string;
  hint: string;
  disabled: boolean;
  parse: (text: string) => T | null;
  commit: (v: T) => void;
  numeric?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  const cancel = useRef(false);
  const invalid = draft !== undefined && parse(draft) === null;
  return (
    <span class="t3p-field">
      <input
        type="text"
        aria-label={label}
        title={hint}
        disabled={disabled}
        spellcheck={false}
        inputMode={numeric ? "decimal" : "text"}
        autoComplete="off"
        value={draft ?? value}
        aria-invalid={invalid}
        aria-describedby={invalid ? controlId + "-error" : undefined}
        onFocus={(event) => {
          cancel.current = false;
          event.currentTarget.select();
        }}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.isComposing) return;
          if (event.key !== "Escape" && event.key !== "Enter") return;
          event.stopPropagation();
          event.preventDefault();
          cancel.current = event.key === "Escape";
          if (cancel.current || !invalid)
            document.getElementById(controlId)?.focus({ preventScroll: true });
        }}
        onBlur={() => {
          const result = draft === undefined ? null : parse(draft);
          if (!cancel.current && result !== null) commit(result);
          setDraft(undefined);
        }}
      />
      {invalid && (
        <span id={controlId + "-error"} class="t3p-validation" role="alert">
          {hint}
        </span>
      )}
    </span>
  );
}

function RangeControl({
  setting,
  options,
  change,
  end,
  disabled,
  t,
}: ControlProps & { setting: RangeKey }) {
  const range = ranges[setting];
  const native = "native" in range;
  const min = native ? Number((range.min - range.step).toFixed(2)) : range.min;
  const value = options[setting];
  const position = native && value === 0 ? min : value;
  const display = rangeValue(setting, value);
  const hint =
    (native ? "T3 / " : "") +
    rangeValue(setting, range.min) +
    " – " +
    rangeValue(setting, range.max);
  return (
    <div class="t3p-slider">
      <input
        type="range"
        id={"t3p-" + setting}
        min={min}
        max={range.max}
        step={range.step}
        style={{ "--fill": ((position - min) * 100) / (range.max - min) + "%" }}
        value={position}
        disabled={disabled}
        aria-valuetext={display}
        onInput={(event) => {
          const n = event.currentTarget.valueAsNumber;
          change({ [setting]: native && n < range.min ? 0 : n }, setting, true);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyUp={end}
        onBlur={end}
      />
      <ValueField
        controlId={"t3p-" + setting}
        value={display}
        label={t(setting) + " · " + hint}
        hint={hint}
        numeric
        disabled={disabled}
        parse={(value) => readRangeInput(setting, value)}
        commit={(n) => change({ [setting]: n }, setting)}
      />
    </div>
  );
}

function ColorControl({
  setting,
  options,
  disabled,
  change,
  end,
  t,
}: ControlProps & { setting: ColorKey }) {
  const current = options[setting];
  const id = "t3p-" + setting;
  return (
    <div class="t3p-color-control">
      {!isGradientStop(setting) && (
        <div class="t3p-swatches" role="radiogroup" aria-label={t(setting)}>
          {ACCENT_SWATCHES.map((hex) => (
            <label key={hex} class="t3p-swatch" title={hex.toUpperCase()}>
              <input
                type="radio"
                name={id}
                aria-label={hex}
                value={hex}
                checked={current === hex}
                disabled={disabled}
                onChange={() => change(colorChanges(setting, hex), setting)}
              />
              <span style={{ background: hex }}>
                {current === hex && <SettingsIcon name="check" size={14} />}
              </span>
            </label>
          ))}
        </div>
      )}
      <div class="t3p-color-picker">
        <input
          type="color"
          id={id}
          disabled={disabled}
          value={current}
          aria-label={t(setting)}
          onInput={(event) =>
            change(colorChanges(setting, event.currentTarget.value), setting, true)
          }
          onChange={(event) => {
            change(colorChanges(setting, event.currentTarget.value), setting, true);
            end();
          }}
          onBlur={end}
        />
        <ValueField
          controlId={id}
          label={t(setting) + " HEX"}
          value={current.toUpperCase()}
          hint="#RGB / #RRGGBB"
          disabled={disabled}
          parse={readColorInput}
          commit={(color) => change(colorChanges(setting, color), setting)}
        />
      </div>
    </div>
  );
}

function paletteFill(key: Palette, item: string, options: Appearance) {
  if (item === "gradient")
    return "linear-gradient(120deg, " + gradientStops.map((stop) => options[stop]).join(", ") + ")";
  if (item === "theme") return options.accentColor;
  if (item === "custom") return options[customColors[key]];
  if (key === "bubblePalette")
    return BUBBLE_PALETTES[item as keyof typeof BUBBLE_PALETTES] ?? options.accentColor;
  const palette = key === "sidebarPalette" ? SIDEBAR_PALETTES : BEAM_PALETTES;
  const stops = (palette as Record<string, readonly string[] | null>)[item];
  return stops ? "linear-gradient(120deg, " + stops.join(", ") + ")" : options.accentColor;
}

function PaletteControl({
  setting,
  options,
  t,
  disabled,
  change,
}: ControlProps & { setting: Palette }) {
  const list = choices[setting];
  return (
    <div
      role="radiogroup"
      class="t3p-palette"
      aria-label={t(setting)}
      style={{ "--columns": list.length }}
    >
      {list.map((item) => {
        const selected = options[setting] === item;
        return (
          <label key={item}>
            <input
              type="radio"
              aria-label={t(item)}
              name={setting}
              value={item}
              checked={selected}
              disabled={disabled}
              onChange={() => change({ [setting]: item }, setting)}
            />
            <span class="t3p-sample" style={{ background: paletteFill(setting, item, options) }}>
              {selected && <SettingsIcon name="check" size={14} />}
            </span>
            <span>{t(item)}</span>
          </label>
        );
      })}
    </div>
  );
}

type ControlProps = Controls & { setting: Setting; disabled: boolean };
export function Control(props: ControlProps) {
  const { setting, options, t, change, disabled } = props;
  const id = "t3p-" + setting;
  const current = options[setting];
  if (typeof current === "boolean")
    return (
      <Toggle
        id={id}
        checked={current}
        disabled={disabled}
        onChange={(value) => change({ [setting]: value }, setting)}
      />
    );
  if (typeof current === "number") return <RangeControl {...props} setting={setting as RangeKey} />;
  if ((colorKeys as readonly Setting[]).includes(setting))
    return <ColorControl {...props} setting={setting as ColorKey} />;
  if (Object.hasOwn(customColors, setting))
    return <PaletteControl {...props} setting={setting as Palette} />;
  const list = choices[setting as keyof typeof choices];
  return (
    <Picker
      id={id}
      value={current}
      disabled={disabled}
      onChange={(value) => change({ [setting]: value }, setting)}
    >
      {list.map((item) => (
        <option value={item} key={item}>
          {choiceLabel(t, setting, item)}
        </option>
      ))}
    </Picker>
  );
}
