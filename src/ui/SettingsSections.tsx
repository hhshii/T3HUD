import type { ComponentChildren } from "preact";
import { defaults } from "../core/preferences.ts";
import type { GlowPreviewState } from "./composer-glow.ts";
import { Control, type Controls } from "./PreferenceControls.tsx";
import { ComposerPreview, OrbPreview, SidebarPreview, CodePreview } from "./PreferencePreviews.tsx";
import { SettingsIcon } from "./SettingsIcon.tsx";
import {
  isGradientStop,
  parentControl,
  resetChanges,
  type Group,
  type Pane,
  type Setting,
  type Translate,
} from "./settings-model.ts";

// A reset removes its own button, and Modified may also remove the entire
// row. Keep the user's keyboard position in the same settings page.
function resetFrom(button: HTMLButtonElement, action: () => void) {
  const page = button.closest<HTMLElement>(".t3p-settings-scroll");
  const section = button.closest(".t3p-row,.t3p-preferences,.t3p-advanced");
  action();
  requestAnimationFrame(() => {
    if (
      !page?.isConnected ||
      (document.activeElement !== document.body && document.activeElement !== button)
    )
      return;
    const next =
      section?.isConnected &&
      section.querySelector<HTMLElement>(
        'summary, input:enabled:not([type="radio"]), input[type="radio"]:checked, select:enabled',
      );
    (next || page).focus({ preventScroll: true });
  });
}

export function Reset({ label, t, onClick }: { label: string; t: Translate; onClick: () => void }) {
  const title = t("reset") + " " + label;
  return (
    <button
      type="button"
      class="t3p-reset"
      aria-label={title}
      title={title}
      onClick={(event) => resetFrom(event.currentTarget, onClick)}
    >
      <SettingsIcon name="reset" size={13} />
      {t("reset")}
    </button>
  );
}

export function SettingRow({
  controls,
  setting,
  disabled,
  children,
}: {
  controls: Controls;
  setting: Setting;
  disabled: boolean;
  children?: ComponentChildren;
}) {
  const { options, t, change } = controls;
  const stacked = setting.endsWith("Palette") || setting.endsWith("Color");
  const controlId = "t3p-" + setting;
  const title = t(setting);
  const isCustom = options[setting] !== defaults[setting];
  return (
    <div class={isGradientStop(setting) ? "t3p-setting t3p-stop" : "t3p-setting"}>
      <div class="t3p-row" data-stacked={stacked} data-disabled={disabled} data-setting={setting}>
        <div class="t3p-row-name">
          <div class="t3p-row-label">
            {setting.endsWith("Palette") ? (
              <span>{title}</span>
            ) : (
              <label
                for={controlId}
                title={setting === "accentColor" ? t("accentColorHint") : undefined}
              >
                {title}
              </label>
            )}
          </div>
          {isCustom && (
            <button
              type="button"
              class="t3p-reset-row"
              disabled={disabled}
              title={t("reset") + " " + title}
              aria-label={t("reset") + " " + title}
              onClick={(event) =>
                resetFrom(event.currentTarget, () =>
                  change({ [setting]: defaults[setting] }, setting),
                )
              }
            >
              <SettingsIcon name="reset" size={13} />
            </button>
          )}
        </div>
        <Control {...controls} setting={setting} disabled={disabled} />
      </div>
      {children}
    </div>
  );
}

export function SettingsGroup({
  group,
  visible,
  controls,
  preview,
  filtering,
  modifiedOnly,
}: {
  group: Group;
  visible: Setting[];
  controls: Controls;
  preview?: (state: GlowPreviewState, origin: HTMLButtonElement) => void;
  filtering: boolean;
  modifiedOnly: boolean;
}) {
  const { options, t, change } = controls;
  const parent = parentControl(group);
  const active = parent ? options[parent] !== false && options[parent] !== "off" : true;
  const modified = visible.filter((key) => options[key] !== defaults[key]);
  const enabled = options.enabled && (group.pane === "overview" || options[group.pane]);
  const showSample = enabled && active && !modifiedOnly && (!filtering || !!parent);
  const label = t(group.title);
  return (
    <section class="t3p-preferences" aria-label={label}>
      {group.title !== "themeColors" && (
        <header>
          <h2>{label}</h2>
          {modified.length > 1 && !filtering && enabled && (
            <Reset
              label={label}
              t={t}
              onClick={() => change(resetChanges({ keys: visible }), group.title)}
            />
          )}
        </header>
      )}
      <div class="t3p-list">
        {showSample && group.title === "messages" && (
          <div class="t3p-bubble-sample" aria-hidden="true">
            <span>{t("sampleMessage")}</span>
            <p>
              {t("sampleReply")} <code>theme.css</code>
            </p>
          </div>
        )}
        {showSample && group.title === "codeAndTools" && <CodePreview {...controls} />}
        {visible.map((setting) => (
          <SettingRow
            key={setting}
            controls={controls}
            setting={setting}
            disabled={!enabled || (setting !== parent && !active)}
          >
            {setting === parent && showSample && (
              <>
                {parent === "glow" && <ComposerPreview {...controls} onPreview={preview} />}
                {parent === "progressOrb" && <OrbPreview {...controls} />}
                {parent === "sidebar" && <SidebarPreview {...controls} />}
              </>
            )}
          </SettingRow>
        ))}
      </div>
    </section>
  );
}

export function FineTune({
  controls,
  pane,
  settings,
  disabled,
}: {
  controls: Controls;
  pane: Pane;
  settings: Setting[];
  disabled: boolean;
}) {
  const { options, change, t } = controls;
  const modified = settings.filter((key) => options[key] !== defaults[key]);
  const hint =
    pane === "composerModule"
      ? "composerFine"
      : pane === "sidebarModule"
        ? "sidebarFine"
        : "chatFine";
  return (
    <details class="t3p-advanced">
      <summary>
        <SettingsIcon name="forward" size={14} />
        {t("fineTune")}
        <span>{t(hint)}</span>
      </summary>
      <div class="t3p-list">
        {settings.map((setting) => (
          <SettingRow key={setting} controls={controls} setting={setting} disabled={disabled} />
        ))}
        {modified.length > 1 && !disabled && (
          <div class="t3p-advanced-actions">
            <Reset
              label={t("fineTune")}
              t={t}
              onClick={() => change(resetChanges({ keys: settings }), "fineTune")}
            />
          </div>
        )}
      </div>
    </details>
  );
}
