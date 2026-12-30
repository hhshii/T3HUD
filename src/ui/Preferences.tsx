import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  choices,
  defaults,
  preferences,
  importPreferences,
  LOCALE_OPTIONS,
  type Appearance,
} from "../core/preferences.ts";
import type { PluginContext } from "../core/types.ts";
import type { LookLibrary, LookList } from "../core/saved-looks.ts";
import type { GlowPreviewState } from "./composer-glow.ts";
import type { MessageKey } from "./i18n.ts";
import { Picker, Toggle, type Controls } from "./PreferenceControls.tsx";
import { Presets, WorkspacePreview } from "./PreferencePreviews.tsx";
import { FineTune, Reset, SettingRow, SettingsGroup } from "./SettingsSections.tsx";
import { SettingsIcon } from "./SettingsIcon.tsx";
import { SettingsModules, TokenLink } from "./SettingsModules.tsx";
import { settingsHistory } from "./settings-history.ts";
import {
  settingsPage,
  choiceLabel,
  panes,
  matchesGeneral,
  matchesTokens,
  matchesPresets,
  type Translate,
  type Pane,
} from "./settings-model.ts";
import icon from "../../assets/icon.svg";

type Props = {
  host: PluginContext;
  library: LookLibrary;
  t: Translate;
  destination: { pane: Pane; query?: string };
  onTitle: (title: string) => void;
  onPreviewGlow: (duration: number, state?: GlowPreviewState) => void;
  onPreviewLook: (values?: Partial<Appearance>) => void;
};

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
  destination,
  onTitle,
  onPreviewGlow,
  onPreviewLook,
}: Props) {
  const [pane, setPane] = useState(destination.pane);
  const [search, setSearch] = useState(destination.query ?? "");
  const [modified, setModified] = useState(false);
  const [notice, setNotice] = useState<{
    action: "imported" | "settingsError" | "undo" | "redo" | "lookError";
    label?: MessageKey;
  }>();
  const [previewState, setPreviewState] = useState<GlowPreviewState | "workspace" | null>(null);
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
  const home = pane === "overview" && !filtering;
  const mainSwitch = filtering || pane === "tokens" ? null : pane === "overview" ? "enabled" : pane;
  const backButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<Pane | null>(null);
  const scrollPosition = useRef(0);
  const openingDetail = useRef(false);
  useLayoutEffect(() => onTitle(home ? "" : title), [title, home, onTitle]);

  useLayoutEffect(() => {
    setPane(destination.pane);
    setSearch(destination.query ?? "");
    setModified(false);
    if (destination.query !== undefined) filter.current?.focus();
  }, [destination]);

  function record(label: MessageKey, action: () => void, continuous = false) {
    generation.current++;
    setNotice(undefined);
    const active = document.activeElement;
    history.record(label, action, continuous);
    if (filtering && !continuous && active && body.current?.contains(active)) {
      // Enabling a module or restoring a default can remove the row that
      // owned focus. Keep keyboard navigation inside the remaining results.
      requestAnimationFrame(() => {
        if (!active.isConnected && !body.current?.contains(document.activeElement))
          body.current?.focus({ preventScroll: true });
      });
    }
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
    if (id !== pane) {
      openingDetail.current = id !== "overview";
      if (openingDetail.current)
        scrollPosition.current = filtering ? 0 : (body.current?.scrollTop ?? 0);
      else returnTo.current = pane;
    }
    setPane(id);
    setModified(false);
    setSearch("");
  }
  useLayoutEffect(() => {
    if (!body.current) return;
    if (pane === "overview" && returnTo.current && !filtering) {
      body.current.scrollTop = scrollPosition.current;
      const row = body.current.querySelector<HTMLElement>(
        '[data-t3p-pane="' + returnTo.current + '"]',
      );
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
      returnTo.current = null;
      return;
    }
    body.current.scrollTop = 0;
    if (openingDetail.current) {
      openingDetail.current = false;
      backButton.current?.focus({ preventScroll: true });
    }
  }, [pane, query, modified]);
  useLayoutEffect(() => {
    if (!previewState) return;
    const previous = previewOrigin.current;
    const overlay = peekButton.current?.closest('[data-slot="dialog-popup"]')?.parentElement
      ?.parentElement;
    overlay?.setAttribute("data-t3p-peeking", "");
    document.documentElement.setAttribute("data-t3p-preview", "");
    host.requestHudRender();
    peekButton.current?.focus();
    const live = previewState === "workspace";
    if (!live) onPreviewGlow(4000, previewState);
    const timer = live ? undefined : window.setTimeout(() => setPreviewState(null), 4000);
    return () => {
      window.clearTimeout(timer);
      overlay?.removeAttribute("data-t3p-peeking");
      document.documentElement.removeAttribute("data-t3p-preview");
      host.requestHudRender();
      if (!live) onPreviewGlow(0);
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
      } else if (key === "escape" && pane !== "overview") {
        select("overview");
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

  const showPresets = !modified && (filtering || home) && matchesPresets(query, t, looks);
  const hasComposer = !!document.querySelector("[data-chat-composer-main-surface]");
  const folders = !!document.querySelector("[data-app-sidebar] [data-project-folder]");
  const { sections, modules, advanced } = settingsPage(pane, options, t, query, modified, folders);
  const openPreview = (state: GlowPreviewState | "workspace", origin: HTMLButtonElement) => {
    previewOrigin.current = origin;
    setPreviewState(state);
  };
  const historyKeys = query
    ? globalThis.__T3_TPS__
        ?.getLeaderboard()
        .slice(0, 4)
        .map((row) => row.model)
    : undefined;
  const showTokens =
    (!modified || host.getHudMode() !== "thread-details" || !host.getShowTurnStats()) &&
    (filtering || pane === "tokens") &&
    matchesTokens(query, t, historyKeys);
  const showEnabled =
    filtering &&
    ((!options.enabled && (modules.length > 0 || sections.length > 0 || showPresets)) ||
      ((!modified || !options.enabled) && matchesGeneral("enabled", query, t)));
  const showLanguage =
    filtering &&
    (!modified || host.getLocalePreference() !== "auto") &&
    matchesGeneral("language", query, t);
  const showImport = !!query && !modified && matchesGeneral("settingsImport", query, t);
  const showExport = !!query && !modified && matchesGeneral("settingsExport", query, t);
  const showFps =
    filtering &&
    (!modified || options.animationFps !== defaults.animationFps) &&
    matchesGeneral("animationFps", query, t);
  const showGeneral = showEnabled || showLanguage || showImport || showExport || showFps;
  const noResults =
    filtering && !showGeneral && !showTokens && !showPresets && !sections.length && !modules.length;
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
            {pane === "overview" || filtering ? (
              <img src={icon} width="30" height="30" alt="" />
            ) : (
              <button
                ref={backButton}
                type="button"
                class="t3p-icon-button t3p-back"
                title={t("backToAppearance")}
                aria-label={t("backToAppearance")}
                onClick={() => select("overview")}
              >
                <SettingsIcon name="back" size={19} />
              </button>
            )}
            {mainSwitch ? (
              <>
                <label for={"t3p-" + mainSwitch}>{t(mainSwitch)}</label>
                <Toggle
                  id={"t3p-" + mainSwitch}
                  checked={options[mainSwitch]}
                  disabled={mainSwitch !== "enabled" && !options.enabled}
                  onChange={(value) => controls.change({ [mainSwitch]: value }, mainSwitch)}
                />
              </>
            ) : (
              <span>{title}</span>
            )}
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
              class="t3p-modified"
              aria-pressed={modified}
              aria-label={t("modified")}
              title={t("modified")}
              onClick={() => setModified((value) => !value)}
            >
              <SettingsIcon name={modified ? "check" : "filter"} size={14} />
              <span>{t("modified")}</span>
            </button>
            {hasComposer && options.enabled && pane !== "tokens" && (
              <button
                type="button"
                class="t3p-icon-button"
                aria-label={t("viewWorkspace")}
                title={t("viewWorkspace")}
                onClick={(event) => openPreview("workspace", event.currentTarget)}
              >
                <SettingsIcon name="eye" size={17} />
              </button>
            )}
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
              <label for="t3p-fps-menu">{t("animationFps")}</label>
              <Picker
                id="t3p-fps-menu"
                value={options.animationFps}
                onChange={(value) =>
                  controls.change(
                    { animationFps: value as typeof options.animationFps },
                    "animationFps",
                  )
                }
              >
                {choices.animationFps.map((value) => (
                  <option key={value} value={value}>
                    {choiceLabel(t, "animationFps", value)}
                  </option>
                ))}
              </Picker>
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
      </div>
      <div
        ref={body}
        id="t3p-section"
        role="region"
        aria-label={title}
        data-pane={filtering ? "results" : pane}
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
              {showFps && (
                <SettingRow controls={controls} setting="animationFps" disabled={false} />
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
          {filtering && modules.length > 0 && (
            <SettingsModules items={modules} controls={controls} onSelect={select} />
          )}
          {sections.map(({ group, visible }) => (
            <SettingsGroup
              key={group.keys[0]}
              group={group}
              visible={visible}
              controls={controls}
              filtering={filtering}
              modifiedOnly={modified}
              preview={hasComposer ? openPreview : undefined}
            />
          ))}
          {home && (
            <>
              <SettingsModules items={modules} controls={controls} onSelect={select} />
              <TokenLink t={t} mode={host.getHudMode()} open={() => select("tokens")} />
            </>
          )}
          {advanced.length > 0 && (
            <FineTune
              key={pane}
              pane={pane}
              controls={controls}
              settings={advanced}
              disabled={!options.enabled || (!!mainSwitch && !options[mainSwitch])}
            />
          )}
          {showTokens && <TokenPreferences host={host} t={t} record={record} modified={modified} />}
          {noResults && (
            <div role="status" class="t3p-no-results">
              <SettingsIcon name="search" size={32} />
              <h2>{t(modified && !query ? "noChanges" : "noOptions")}</h2>
              <button
                type="button"
                onClick={() => {
                  select("overview");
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
      {previewState === "workspace" ? (
        <WorkspacePreview
          controls={controls}
          looks={looks}
          backRef={peekButton}
          preview={onPreviewLook}
          close={() => setPreviewState(null)}
        />
      ) : (
        peeking && (
          <button
            class="t3p-peek"
            type="button"
            ref={peekButton}
            onClick={() => setPreviewState(null)}
          >
            {t("previewingGlow")} <kbd>Esc</kbd>
          </button>
        )
      )}
    </div>
  );
}
