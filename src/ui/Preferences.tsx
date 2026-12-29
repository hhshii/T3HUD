import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { defaults, preferences, importPreferences, LOCALE_OPTIONS } from "../core/preferences.ts";
import type { PluginContext } from "../core/types.ts";
import type { LookLibrary, LookList } from "../core/saved-looks.ts";
import type { GlowPreviewState } from "./composer-glow.ts";
import type { MessageKey } from "./i18n.ts";
import { Control, Picker, Toggle, type Controls } from "./PreferenceControls.tsx";
import {
  Presets,
  ComposerPreview,
  OrbPreview,
  SidebarPreview,
  LayoutPreview,
  CodePreview,
} from "./PreferencePreviews.tsx";
import { SettingsIcon } from "./SettingsIcon.tsx";
import { settingsHistory } from "./settings-history.ts";
import {
  groups,
  panes,
  paneIds,
  matchesGeneral,
  matchesTokens,
  matchesPresets,
  isGradientStop,
  visibleControls,
  parentControl,
  resetChanges,
  type Setting,
  type Translate,
  type Group,
  type Pane,
} from "./settings-model.ts";
import icon from "../../assets/icon.svg";

type Props = {
  host: PluginContext;
  library: LookLibrary;
  t: Translate;
  initialPane: Pane;
  routeSearch?: { query: string };
  onPane: (pane: Pane) => void;
  onTitle: (title: string) => void;
  onPreviewGlow: (duration: number, state?: GlowPreviewState) => void;
};

function SettingsTabs({
  pane,
  t,
  onSelect,
}: {
  pane: Pane;
  t: Translate;
  onSelect: (pane: Pane) => void;
}) {
  return (
    <>
      <div
        class="t3p-tabs"
        role="tablist"
        aria-label={t("categories")}
        onKeyDown={(event) => {
          const index = paneIds.indexOf(pane);
          let next;
          switch (event.key) {
            case "ArrowRight":
              next = (index + 1) % paneIds.length;
              break;
            case "ArrowLeft":
              next = (index + paneIds.length - 1) % paneIds.length;
              break;
            case "Home":
              next = 0;
              break;
            case "End":
              next = paneIds.length - 1;
              break;
            default:
              return;
          }
          event.preventDefault();
          event.stopPropagation();
          const target = paneIds[next];
          onSelect(target);
          event.currentTarget.querySelector<HTMLButtonElement>("#t3p-tab-" + target)?.focus();
        }}
      >
        {paneIds.map((id) => (
          <button
            type="button"
            role="tab"
            key={id}
            id={"t3p-tab-" + id}
            tabIndex={pane === id ? 0 : -1}
            aria-selected={pane === id}
            aria-controls="t3p-section"
            onClick={() => onSelect(id)}
          >
            <SettingsIcon name={id} />
            {t(panes[id])}
          </button>
        ))}
      </div>
      <div class="t3p-pane-select">
        <Picker
          label={t("categories")}
          id="t3p-category"
          value={pane}
          onChange={(value) => onSelect(value as Pane)}
        >
          {paneIds.map((id) => (
            <option key={id} value={id}>
              {t(panes[id])}
            </option>
          ))}
        </Picker>
      </div>
    </>
  );
}

function Reset({ label, t, onClick }: { label: string; t: Translate; onClick: () => void }) {
  const title = t("reset") + " " + label;
  return (
    <button type="button" class="t3p-reset" aria-label={title} title={title} onClick={onClick}>
      <SettingsIcon name="reset" size={13} />
      {t("reset")}
    </button>
  );
}

function SettingsGroup({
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
  const modified = group.keys.some((key) => options[key] !== defaults[key]);
  const showSample = options.enabled && active && !modifiedOnly && (!filtering || !!parent);
  const label = t(group.title);
  return (
    <section class="t3p-preferences" aria-label={label}>
      {group.title !== "themeColors" && (
        <header>
          <h2>{label}</h2>
          {modified && !filtering && (
            <Reset label={label} t={t} onClick={() => change(resetChanges(group), group.title)} />
          )}
        </header>
      )}
      <div class="t3p-list">
        {showSample && group.title === "messages" && (
          <div class="t3p-bubble-sample" aria-hidden="true">
            <span>{t("sampleMessage")}</span>
          </div>
        )}
        {showSample && group.title === "layoutSection" && <LayoutPreview options={options} />}
        {showSample && group.title === "codeAndTools" && <CodePreview {...controls} />}
        {visible.map((setting) => {
          const stacked = setting.endsWith("Palette") || setting.endsWith("Color");
          const controlId = "t3p-" + setting;
          const disabled = !options.enabled || (setting !== parent && !active);
          const title = t(setting);
          const isCustom = options[setting] !== defaults[setting];
          return (
            <div
              class={isGradientStop(setting) ? "t3p-setting t3p-stop" : "t3p-setting"}
              key={setting}
            >
              <div
                class="t3p-row"
                data-stacked={stacked}
                data-disabled={disabled}
                data-setting={setting}
              >
                <div class="t3p-row-name">
                  <div class="t3p-row-label">
                    {setting.endsWith("Palette") ? (
                      <span>{title}</span>
                    ) : (
                      <label for={controlId}>{title}</label>
                    )}
                    {setting === "accentColor" && <p class="t3p-hint">{t("accentColorHint")}</p>}
                  </div>
                  {isCustom && (
                    <button
                      type="button"
                      class="t3p-reset-row"
                      title={t("reset") + " " + title}
                      aria-label={t("reset") + " " + title}
                      onClick={() => change({ [setting]: defaults[setting] }, setting)}
                    >
                      <SettingsIcon name="reset" size={13} />
                    </button>
                  )}
                </div>
                <Control {...controls} setting={setting} disabled={disabled} />
              </div>
              {setting === parent && showSample && (
                <>
                  {parent === "glow" && <ComposerPreview {...controls} onPreview={preview} />}
                  {parent === "progressOrb" && <OrbPreview {...controls} />}
                  {parent === "sidebar" && <SidebarPreview {...controls} />}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

type RecordChange = (label: MessageKey, action: () => void, continuous?: boolean) => void;

function LanguagePicker({
  host,
  t,
  record,
  id,
}: {
  host: PluginContext;
  t: Translate;
  record: RecordChange;
  id: string;
}) {
  return (
    <>
      <label for={id}>{t("language")}</label>
      <Picker
        id={id}
        value={host.getLocalePreference()}
        onChange={(locale) => record("language", () => host.setLocalePreference(locale))}
      >
        <option value="auto">{t("followT3", { locale: host.getDetectedLocale() })}</option>
        {Object.entries(LOCALE_OPTIONS).map(([code, name]) => (
          <option value={code} key={code}>
            {name}
          </option>
        ))}
      </Picker>
    </>
  );
}

function TokenPreferences({
  host,
  t,
  record,
  modified,
}: {
  host: PluginContext;
  t: Translate;
  record: RecordChange;
  modified: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  function cancelClear() {
    setConfirm(false);
    requestAnimationFrame(() => clearButton.current?.focus({ preventScroll: true }));
  }
  const tps = globalThis.__T3_TPS__;
  const models = tps?.getLeaderboard().slice(0, 4) ?? [];
  const mode = host.getHudMode(),
    stats = host.getShowTurnStats();
  const changed = mode !== "thread-details" || !stats;
  return (
    <section class="t3p-preferences" aria-label={t("tokenStats")}>
      <header>
        <h2>{t("tokenStats")}</h2>
        {changed && (
          <Reset
            label={t("tokenStats")}
            t={t}
            onClick={() =>
              record("tokenStats", () => {
                host.setHudMode("thread-details");
                host.setShowTurnStats(true);
              })
            }
          />
        )}
      </header>
      <div class="t3p-list">
        {(!modified || mode !== "thread-details") && (
          <div class="t3p-row">
            <label for="t3p-mode">{t("displayMode")}</label>
            <Picker
              id="t3p-mode"
              value={mode}
              onChange={(value) => record("displayMode", () => host.setHudMode(value))}
            >
              <option value="thread-details">{t("modeThreadDetails")}</option>
              <option value="model-inline">{t("modeModelInline")}</option>
            </Picker>
          </div>
        )}
        {(!modified || !stats) && (
          <div class="t3p-row">
            <label for="t3p-stats">{t("turnStatsToggle")}</label>
            <Toggle
              id="t3p-stats"
              checked={stats}
              onChange={(v) => record("turnStatsToggle", () => host.setShowTurnStats(v))}
            />
          </div>
        )}
      </div>
      {tps && models.length > 0 && !modified && (
        <div class="t3p-history">
          <header>
            <h2>{t("modelHistory")}</h2>
            {confirm ? (
              <div
                class="t3p-history-confirm"
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.stopPropagation();
                  event.preventDefault();
                  cancelClear();
                }}
              >
                <button type="button" autoFocus onClick={cancelClear}>
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  class="t3p-danger"
                  onClick={() => {
                    tps.store.clearHistory();
                    setConfirm(false);
                    host.requestHudRender();
                    document.getElementById("t3p-stats")?.focus({ preventScroll: true });
                  }}
                >
                  {t("clearHistory")}
                </button>
              </div>
            ) : (
              <button ref={clearButton} type="button" onClick={() => setConfirm(true)}>
                {t("clear")}
              </button>
            )}
          </header>
          <div class="t3p-list">
            {models.map(({ model, turns, avgTps, avgTtftMs }) => (
              <div class="t3p-row" key={model}>
                <span>
                  {model}
                  <small>
                    {avgTtftMs === null
                      ? t("sessionTurns", { turns })
                      : t("turnsMeta", { turns, ttft: tps.engine.formatTtft(avgTtftMs) })}
                  </small>
                </span>
                <strong>{tps.engine.formatTps(avgTps)} tok/s</strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function Preferences({
  host,
  library,
  t,
  initialPane,
  onPane,
  onTitle,
  onPreviewGlow,
  routeSearch,
}: Props) {
  const [pane, setPane] = useState(initialPane);
  const [search, setSearch] = useState(routeSearch?.query ?? "");
  const [modified, setModified] = useState(false);
  const [notice, setNotice] = useState<{
    action: "imported" | "settingsError" | "undo" | "redo" | "lookError";
    label?: MessageKey;
  }>();
  const [previewState, setPreviewState] = useState<GlowPreviewState | null>(null);
  const peeking = previewState !== null;
  const [history] = useState(() => settingsHistory(host));
  const picker = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const peekButton = useRef<HTMLButtonElement>(null);
  const previewOrigin = useRef<HTMLElement | null>(null);
  const generation = useRef(0);
  const query = search.trim();
  const filtering = !!query || modified;
  const options = host.getOptions();
  const looks = library.looks;
  const title = t(query ? "searchOptions" : modified ? "modified" : panes[pane]);
  useLayoutEffect(() => onTitle(title), [title, onTitle]);

  useLayoutEffect(() => {
    if (!routeSearch) return;
    setSearch(routeSearch.query);
    setModified(false);
    filter.current?.focus();
  }, [routeSearch]);

  function record(label: MessageKey, action: () => void, continuous = false) {
    generation.current++;
    setNotice(undefined);
    history.record(label, action, continuous);
  }
  const controls: Controls = {
    options,
    t,
    change: (patch, label, continuous) => record(label, () => host.setOptions(patch), continuous),
    end: history.end,
  };
  function editLooks(label: MessageKey, next: LookList) {
    try {
      history.editLooks(label, library, looks, next);
      if (label === "deleteLook" || (query && label === "renameLook")) {
        body.current?.focus({ preventScroll: true });
      }
      setNotice(undefined);
      return true;
    } catch {
      setNotice({ action: "lookError" });
      return false;
    }
  }
  function travel(redo = false) {
    try {
      const label = redo ? history.redo() : history.undo();
      if (label) {
        generation.current++;
        setNotice({ action: redo ? "redo" : "undo", label });
      }
    } catch {
      setNotice({ action: "lookError" });
    }
  }
  function select(id: Pane) {
    setPane(id);
    onPane(id);
    setModified(false);
    setSearch("");
  }
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [pane, query, modified]);
  useLayoutEffect(() => {
    if (!previewState) return;
    const previous = previewOrigin.current;
    const overlay = peekButton.current?.closest('[data-slot="dialog-popup"]')?.parentElement
      ?.parentElement;
    overlay?.setAttribute("data-t3p-peeking", "");
    peekButton.current?.focus();
    onPreviewGlow(4000, previewState);
    const timer = window.setTimeout(() => setPreviewState(null), 4000);
    return () => {
      window.clearTimeout(timer);
      overlay?.removeAttribute("data-t3p-peeking");
      onPreviewGlow(0);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [previewState]);
  useLayoutEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented) return;
      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('[data-workspace-area="settings-nav"],.t3p-history-confirm') &&
        key === "escape"
      )
        return;
      if (peeking && key === "escape") setPreviewState(null);
      else if (peeking) return;
      else if (command && key === "f") {
        menu.current?.hidePopover();
        body.current?.querySelector<HTMLElement>(":popover-open")?.hidePopover();
        filter.current?.focus();
        filter.current?.select();
      } else if (key === "escape" && body.current?.querySelector(":popover-open")) {
        body.current.querySelector<HTMLElement>(":popover-open")?.hidePopover();
      } else if (key === "escape" && menu.current?.matches(":popover-open")) {
        menu.current.hidePopover();
      } else if (key === "escape" && target instanceof HTMLInputElement && target.type === "text") {
        return;
      } else if (key === "escape" && filtering) {
        select(pane);
        filter.current?.focus();
      } else if (
        command &&
        key === "z" &&
        target instanceof Element &&
        body.current?.closest(".t3p-settings-page")?.contains(target) &&
        !target.closest('input[type="text"],input[type="search"],[contenteditable="true"]')
      ) {
        travel(event.shiftKey);
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [pane, filtering, peeking]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), notice.label ? 2000 : 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function download() {
    const tokens = { mode: host.getHudMode(), stats: host.getShowTurnStats() };
    const blob = new Blob(
      [JSON.stringify({ t3hud: 2, preferences: preferences(host), tokens }, null, 2)],
      { type: "application/json" },
    );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "T3HUD-appearance.json";
    try {
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  }
  async function upload(file: File) {
    const request = ++generation.current;
    setNotice(undefined);
    try {
      if (file.size > 65536) throw new Error("File too large");
      const text = await file.text();
      if (!picker.current || generation.current !== request) return;
      history.record("settingsImport", () => importPreferences(host, text));
      setNotice({ action: "imported" });
    } catch {
      if (picker.current && generation.current === request) setNotice({ action: "settingsError" });
    }
  }

  const showPresets =
    !modified &&
    (filtering || pane === "colors" || pane === "all") &&
    matchesPresets(query, t, looks);
  const canPreview =
    (pane === "motion" || pane === "all" || !!query) &&
    !modified &&
    !!document.querySelector("[data-chat-composer-main-surface]");
  const sections = groups.map((group) => {
    if (!filtering && pane !== "all" && group.pane !== pane) return null;
    const visible = visibleControls(group, options, t, query, modified);
    if (!visible.length) return null;
    return (
      <SettingsGroup
        key={group.keys[0]}
        group={group}
        visible={visible}
        controls={controls}
        filtering={filtering}
        modifiedOnly={modified}
        preview={
          canPreview
            ? (state, origin) => {
                previewOrigin.current = origin;
                setPreviewState(state);
              }
            : undefined
        }
      />
    );
  });

  const historyKeys = query
    ? globalThis.__T3_TPS__
        ?.getLeaderboard()
        .slice(0, 4)
        .map((row) => row.model)
    : undefined;
  const showTokens =
    (!modified || host.getHudMode() !== "thread-details" || !host.getShowTurnStats()) &&
    (filtering || pane === "tokens" || pane === "all") &&
    matchesTokens(query, t, historyKeys);
  const showEnabled =
    filtering && (!modified || !options.enabled) && matchesGeneral("enabled", query, t);
  const showLanguage =
    filtering &&
    (!modified || host.getLocalePreference() !== "auto") &&
    matchesGeneral("language", query, t);
  const showImport = !!query && !modified && matchesGeneral("settingsImport", query, t);
  const showExport = !!query && !modified && matchesGeneral("settingsExport", query, t);
  const showGeneral = showEnabled || showLanguage || showImport || showExport;
  const noResults = !showGeneral && !showTokens && !showPresets && !sections.some(Boolean);
  const changeEnabled = (enabled: boolean) => controls.change({ enabled }, "enabled");
  const importButton = () => (
    <button
      type="button"
      onClick={() => {
        menu.current?.hidePopover();
        picker.current?.click();
      }}
    >
      <SettingsIcon name="import" />
      {t("settingsImport")}
    </button>
  );
  const exportButton = () => (
    <button
      type="button"
      onClick={() => {
        menu.current?.hidePopover();
        download();
      }}
    >
      <SettingsIcon name="export" />
      {t("settingsExport")}
    </button>
  );
  const undoTitle = history.undoLabel ? t("undo") + " · " + t(history.undoLabel) : t("undo");
  const redoTitle = history.redoLabel ? t("redo") + " · " + t(history.redoLabel) : t("redo");
  return (
    <div class="t3p-page-content" style={{ "--pref-color": options.accentColor }}>
      <div class="t3p-bar" inert={peeking}>
        <div class="t3p-tools">
          <div class="t3p-master">
            <img src={icon} width="30" height="30" alt="" />
            <label for="t3p-enabled">{t("enabled")}</label>
            <Toggle id="t3p-enabled" checked={options.enabled} onChange={changeEnabled} />
          </div>
          <div class="t3p-actions">
            <div class="t3p-search">
              <SettingsIcon name="search" />
              <input
                type="search"
                aria-label={t("searchOptions")}
                placeholder={t("searchOptions")}
                ref={filter}
                autoComplete="off"
                spellcheck={false}
                value={search}
                onInput={(e) => setSearch(e.currentTarget.value)}
              />
              {search && (
                <button
                  type="button"
                  title={t("clear")}
                  aria-label={t("clear")}
                  onClick={() => {
                    setSearch("");
                    filter.current?.focus();
                  }}
                >
                  <SettingsIcon name="close" size={14} />
                </button>
              )}
            </div>
            <button
              type="button"
              class="t3p-icon-button"
              title={undoTitle + " (⌘Z)"}
              aria-label={undoTitle}
              aria-disabled={!history.undoLabel}
              tabIndex={history.undoLabel ? 0 : -1}
              onClick={() => travel()}
            >
              <SettingsIcon name="undo" />
            </button>
            <button
              type="button"
              class="t3p-icon-button"
              title={redoTitle + " (⇧⌘Z)"}
              aria-label={redoTitle}
              aria-disabled={!history.redoLabel}
              tabIndex={history.redoLabel ? 0 : -1}
              onClick={() => travel(true)}
            >
              <SettingsIcon name="redo" />
            </button>
            <button
              type="button"
              class="t3p-icon-button"
              title={t("moreOptions")}
              aria-label={t("moreOptions")}
              popovertarget="t3p-settings-menu"
              aria-haspopup="dialog"
            >
              <SettingsIcon name="more" size={19} />
            </button>
            <div
              ref={menu}
              id="t3p-settings-menu"
              popover="auto"
              role="dialog"
              aria-label={t("moreOptions")}
            >
              <LanguagePicker host={host} t={t} id="t3p-language" record={record} />
              <hr />
              {importButton()}
              {exportButton()}
            </div>
            <input
              hidden
              ref={picker}
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (file) void upload(file);
              }}
            />
          </div>
        </div>
        <div class="t3p-nav">
          <SettingsTabs pane={filtering ? "all" : pane} t={t} onSelect={select} />
          <button
            type="button"
            class="t3p-modified"
            aria-pressed={modified}
            onClick={() => setModified((value) => !value)}
          >
            {modified && <SettingsIcon name="check" size={13} />}
            {t("modified")}
          </button>
        </div>
      </div>
      <div
        ref={body}
        id="t3p-section"
        role="tabpanel"
        aria-label={t(panes[filtering ? "all" : pane])}
        tabIndex={0}
        class="t3p-settings-scroll"
        inert={peeking}
      >
        <div class="t3p-settings-inner">
          {showGeneral && (
            <div class="t3p-list">
              {showEnabled && (
                <div class="t3p-row">
                  <label for="t3p-enabled-result">{t("enabled")}</label>
                  <Toggle
                    id="t3p-enabled-result"
                    checked={options.enabled}
                    onChange={changeEnabled}
                  />
                </div>
              )}
              {showLanguage && (
                <div class="t3p-row">
                  <LanguagePicker host={host} t={t} id="t3p-language-result" record={record} />
                </div>
              )}
              {(showImport || showExport) && (
                <div class="t3p-row">
                  {showImport && importButton()}
                  {showExport && exportButton()}
                </div>
              )}
            </div>
          )}
          {showPresets && (
            <Presets {...controls} query={query} looks={looks} editLooks={editLooks} />
          )}
          {sections}
          {showTokens && <TokenPreferences host={host} t={t} record={record} modified={modified} />}
          {noResults && (
            <div role="status" class="t3p-no-results">
              <SettingsIcon name="search" size={32} />
              <h2>{t(modified && !query ? "noChanges" : "noOptions")}</h2>
              <button
                type="button"
                onClick={() => {
                  select("all");
                  body.current?.focus({ preventScroll: true });
                }}
              >
                {t("filterShowAll")}
              </button>
            </div>
          )}
        </div>
      </div>
      {notice && (
        <div class="t3p-notice" role="status">
          <SettingsIcon
            name={
              notice.action === "settingsError" || notice.action === "lookError" ? "error" : "check"
            }
          />
          {t(notice.action)}
          {notice.label && " · " + t(notice.label)}
        </div>
      )}
      {peeking && (
        <button
          class="t3p-peek"
          type="button"
          ref={peekButton}
          onClick={() => setPreviewState(null)}
        >
          {t("previewingGlow")} <kbd>Esc</kbd>
        </button>
      )}
    </div>
  );
}
