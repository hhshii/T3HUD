import { useEffect, useState, type ChangeEvent, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Settings2, Trash2 } from "lucide-react";
import type { HudMode, LocalePreference } from "../core/types.ts";
import type { ModelLeaderboardEntry, TranslatorFn } from "../core/types.ts";
import { LOCALE_OPTIONS, type MessageKey } from "./i18n.ts";

export interface SettingsSharedProps {
  hudMode: HudMode;
  onSelectHudMode: (mode: HudMode) => void;
  showTurnStats: boolean;
  onToggleShowTurnStats: (enabled: boolean) => void;
  localePref: LocalePreference;
  detectedLocale: string;
  onSelectLocale: (pref: LocalePreference) => void;
  leaderboard: ModelLeaderboardEntry[];
  onClearHistory: () => void;
  t: TranslatorFn<MessageKey>;
}

export interface SettingsPopoverProps extends SettingsSharedProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  formatTps: (tps: number) => string;
  formatTtft: (ms: number | null | undefined) => string;
}

export function SettingsPopover(props: SettingsPopoverProps) {
  const { open, onOpenChange, trigger, side = "left", align = "end", hudMode, localePref } = props;
  const { showTurnStats, detectedLocale, leaderboard, onClearHistory, t, formatTps, formatTtft } =
    props;
  const [{ mode, locale, turnStats }, setDraft] = useState({
    mode: hudMode,
    locale: localePref,
    turnStats: showTurnStats,
  });
  useEffect(() => {
    if (open) setDraft({ mode: hudMode, locale: localePref, turnStats: showTurnStats });
  }, [open, hudMode, localePref, showTurnStats]);
  const dirty = mode !== hudMode || locale !== localePref || turnStats !== showTurnStats;
  const save = () => {
    if (locale !== localePref) props.onSelectLocale(locale);
    if (mode !== hudMode) props.onSelectHudMode(mode);
    if (turnStats !== showTurnStats) props.onToggleShowTurnStats(turnStats);
    onOpenChange(false);
  };
  const set = (k: "mode" | "locale") => (e: ChangeEvent<HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [k]: e.target.value }));
  const popProps = { side, align, sideOffset: 8, collisionPadding: 12, className: "t3p-popover" };
  const modeRow = (
    <div className="t3p-popover-section t3p-row-between">
      <label className="t3p-field-label" htmlFor="t3p-mode-select">
        {t("displayMode")}
      </label>
      <select id="t3p-mode-select" className="t3p-select" value={mode} onChange={set("mode")}>
        <option value="thread-details">{t("modeThreadDetails")}</option>
        <option value="model-inline">{t("modeModelInline")}</option>
      </select>
    </div>
  );
  const turnStatsRow = (
    <div className="t3p-popover-section t3p-row-between">
      <label className="t3p-field-label" htmlFor="t3p-turn-stats-switch">
        {t("turnStatsToggle")}
      </label>
      <button
        id="t3p-turn-stats-switch"
        type="button"
        role="switch"
        aria-checked={turnStats}
        className={`t3p-switch${turnStats ? " is-checked" : ""}`}
        onClick={() => setDraft((d) => ({ ...d, turnStats: !d.turnStats }))}
      >
        <span className="t3p-switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );
  const localeRow = (
    <div className="t3p-popover-section t3p-row-between">
      <label className="t3p-field-label" htmlFor="t3p-locale-select">
        {t("language")}
      </label>
      <select id="t3p-locale-select" className="t3p-select" value={locale} onChange={set("locale")}>
        {LOCALE_OPTIONS.map((o) => {
          const lbl = o.labelKey ? t(o.labelKey, { locale: detectedLocale }) : o.label;
          return (
            <option key={o.value} value={o.value}>
              {lbl}
            </option>
          );
        })}
      </select>
    </div>
  );
  const clearBtn = (
    <button type="button" className="t3p-ghost-btn" onClick={onClearHistory} title={t("clear")}>
      <Trash2 className="t3p-icon-xs" />
      <span>{t("clear")}</span>
    </button>
  );
  const historyRows = leaderboard?.slice(0, 4).map((m) => {
    const meta =
      m.avgTtftMs !== null
        ? t("turnsMeta", { turns: m.turns, ttft: formatTtft(m.avgTtftMs) })
        : t("turnsMetaNoTtft", { turns: m.turns });
    return (
      <div key={m.model} className="t3p-history-row">
        <div className="t3p-history-left">
          <span className="t3p-history-model" title={m.model}>
            {m.model}
          </span>
          <span className="t3p-history-meta t3p-mono">{meta}</span>
        </div>
        <span className="t3p-history-tps t3p-mono">{formatTps(m.avgTps)} tok/s</span>
      </div>
    );
  });
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <Popover.Trigger asChild>{trigger}</Popover.Trigger>}
      <Popover.Portal>
        <Popover.Content {...popProps} onOpenAutoFocus={(e) => e.preventDefault()}>
          <div className="t3p-popover-header">
            <div className="t3p-popover-header-top">
              <div className="t3p-popover-title-row">
                <Settings2 className="t3p-icon-sm" />
                <span className="t3p-popover-title">{t("settings")}</span>
              </div>
              <button type="button" className="t3p-save-btn" disabled={!dirty} onClick={save}>
                {t("save")}
              </button>
            </div>
            <span className="t3p-popover-sub">{t("settingsDesc")}</span>
          </div>
          {modeRow}
          {turnStatsRow}
          {localeRow}
          {leaderboard?.length > 0 && (
            <div className="t3p-popover-section">
              <div className="t3p-row-between t3p-section-head">
                <span className="t3p-field-label">{t("modelHistory")}</span>
                {clearBtn}
              </div>
              <div className="t3p-history-list">{historyRows}</div>
            </div>
          )}
          <div className="t3p-popover-footer">
            <span className="t3p-shortcut-note">{t("shortcutHint")}</span>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
