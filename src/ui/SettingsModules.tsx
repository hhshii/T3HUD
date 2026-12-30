import type { Appearance, AppearanceModule } from "../core/preferences.ts";
import { Toggle, type Controls } from "./PreferenceControls.tsx";
import { SettingsIcon } from "./SettingsIcon.tsx";
import { moduleHints, type Pane, type Translate } from "./settings-model.ts";

const icons = {
  modelPicker: "models",
  composerModule: "motion",
  sidebarModule: "sidebar",
  chatModule: "chat",
  workspaceModule: "layout",
} as const;

function summary(key: AppearanceModule, options: Appearance, t: Translate) {
  if (!options[key]) return t("off");
  switch (key) {
    case "modelPicker":
    case "chatModule":
    case "workspaceModule":
      return t(moduleHints[key]);
    case "composerModule":
      return options.glow
        ? t(options.composerStyle) + " · " + t(options.beamPalette)
        : t(options.composerStyle);
    case "sidebarModule":
      return t(options.sidebarDensity) + " · " + t(options.sidebar);
  }
}

type Props = {
  items: AppearanceModule[];
  controls: Controls;
  onSelect: (pane: Pane) => void;
};
export function SettingsModules({ items, controls, onSelect }: Props) {
  const { options, t, change } = controls;
  return (
    <section class="t3p-list t3p-module-list" aria-label={t("modules")}>
      {items.map((id) => {
        const controlId = "t3p-" + id;
        const content = (
          <>
            <span class="t3p-module-icon">
              <SettingsIcon name={icons[id]} size={17} />
            </span>
            <span class="t3p-module-name">{t(id)}</span>
            <span class="t3p-module-value">{summary(id, options, t)}</span>
          </>
        );
        return (
          <div class="t3p-module" key={id} data-setting={id}>
            {id === "modelPicker" ? (
              <label class="t3p-module-link" for={controlId}>
                {content}
              </label>
            ) : (
              <button
                type="button"
                class="t3p-module-link"
                data-t3p-pane={id}
                aria-label={t(id)}
                disabled={!options.enabled}
                onClick={() => onSelect(id)}
              >
                {content}
                <SettingsIcon name="forward" size={15} />
              </button>
            )}
            <Toggle
              id={controlId}
              label={t(id)}
              checked={options[id]}
              disabled={!options.enabled}
              onChange={(checked) => change({ [id]: checked }, id)}
            />
          </div>
        );
      })}
    </section>
  );
}

export function TokenLink({ t, mode, open }: { t: Translate; mode: string; open: () => void }) {
  return (
    <div class="t3p-list t3p-module-list">
      <button
        type="button"
        class="t3p-module-link"
        data-t3p-pane="tokens"
        aria-label={t("tokenStats")}
        onClick={open}
      >
        <span class="t3p-module-icon">
          <SettingsIcon name="tokens" size={17} />
        </span>
        <span class="t3p-module-name">{t("tokenStats")}</span>
        <span class="t3p-module-value">
          {t(mode === "model-inline" ? "modeModelInline" : "modeThreadDetails")}
        </span>
        <SettingsIcon name="forward" size={15} />
      </button>
    </div>
  );
}
