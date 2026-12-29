import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { resolveBeamColors } from "../core/appearance.ts";
import { defaults } from "../core/preferences.ts";
import {
  captureLook,
  lookNameTaken,
  matchesLook,
  type LookList,
  type SavedLook,
} from "../core/saved-looks.ts";
import { SettingsIcon } from "./SettingsIcon.tsx";
import type { Controls } from "./PreferenceControls.tsx";
import { matchesPresets, matchesSavedLook } from "./settings-model.ts";
import type { MessageKey } from "./i18n.ts";

export type SavedLookProps = Controls & {
  query: string;
  looks: LookList;
  editLooks: (label: MessageKey, next: LookList) => boolean;
};

function LookChip({
  look,
  options,
  t,
  change,
  looks,
  editLooks,
  rename,
  selected,
  select,
}: SavedLookProps & {
  look: SavedLook;
  rename: () => void;
  selected: boolean;
  select: () => void;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const colors = resolveBeamColors({ ...defaults, ...look.values });
  const name = look.name;
  return (
    <div class="t3p-look-chip" data-selected={selected}>
      <button
        type="button"
        title={name}
        disabled={!options.enabled}
        aria-pressed={selected}
        onClick={() => {
          select();
          change(look.values, "presets");
        }}
      >
        <i style={{ background: "linear-gradient(125deg, " + colors.join(", ") + ")" }} />
        <span>{name}</span>
        {selected && <SettingsIcon name="check" size={13} />}
      </button>
      <button
        type="button"
        popovertarget={id}
        aria-haspopup="dialog"
        aria-label={t("moreLookActions", { name })}
      >
        <SettingsIcon name="more" />
      </button>
      <div id={id} ref={menu} popover="auto" role="dialog" class="t3p-look-menu" aria-label={name}>
        <button
          type="button"
          onClick={() => {
            menu.current?.hidePopover();
            rename();
          }}
        >
          {t("renameLook")}
        </button>
        <button
          type="button"
          disabled={matchesLook(look, options) || !options.enabled}
          onClick={() => {
            menu.current?.hidePopover();
            editLooks(
              "updateLook",
              looks.map((item) => (item === look ? captureLook(name, options) : item)),
            );
          }}
        >
          {t("updateLook")}
        </button>
        <button
          type="button"
          class="t3p-danger"
          onClick={() => {
            menu.current?.hidePopover();
            editLooks(
              "deleteLook",
              looks.filter((item) => item !== look),
            );
          }}
        >
          {t("deleteLook")}
        </button>
      </div>
    </div>
  );
}

export function SavedLooks(props: SavedLookProps) {
  const { t, options, looks, query, editLooks } = props;
  const [editor, setEditor] = useState<{ original?: SavedLook }>();
  const [draft, setDraft] = useState("");
  const [preferred, setPreferred] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const name = draft.trim();
  const duplicate = !!editor && lookNameTaken(looks, name, editor.original);
  const visible = matchesPresets(query, t)
    ? looks
    : looks.filter((look) => matchesSavedLook(query, t, look));
  const matches = visible.filter((look) => matchesLook(look, options));
  const selected = matches.find((look) => look.name === preferred) ?? matches[0];

  function begin(original?: SavedLook) {
    setDraft(original?.name ?? "");
    setEditor({ original });
  }
  useLayoutEffect(() => {
    if (editor) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editor]);
  function close() {
    setEditor(undefined);
    add.current?.focus({ preventScroll: true });
  }
  function save() {
    if (!editor || !name || duplicate) return;
    const { original } = editor;
    if (original) {
      if (!looks.includes(original) || original.name === name) {
        close();
        return;
      }
      if (
        editLooks(
          "renameLook",
          looks.map((item) => (item === original ? { ...item, name } : item)),
        )
      ) {
        setPreferred(name);
        close();
      }
    } else if (editLooks("saveLook", [captureLook(name, options), ...looks])) {
      setPreferred(name);
      close();
    }
  }
  return (
    <>
      <div class="t3p-look-heading">
        <h2>{t("presets")}</h2>
        <button type="button" ref={add} disabled={!options.enabled} onClick={() => begin()}>
          <SettingsIcon name="plus" size={14} />
          {t("saveLook")}
        </button>
      </div>
      {editor && (
        <form
          class="t3p-look-editor"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <input
            ref={input}
            type="text"
            maxLength={48}
            spellcheck={false}
            autoComplete="off"
            aria-label={t("lookName")}
            placeholder={t("lookName")}
            value={draft}
            aria-invalid={duplicate}
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
          <button type="button" onClick={close}>
            {t("cancel")}
          </button>
          <button
            type="submit"
            disabled={!name || duplicate || (!editor.original && !options.enabled)}
          >
            {t("save")}
          </button>
          {duplicate && <span role="alert">{t("lookExists")}</span>}
        </form>
      )}
      {visible.length > 0 && (
        <div class="t3p-saved-looks">
          {visible.map((look) => (
            <LookChip
              key={look.name}
              {...props}
              look={look}
              selected={look === selected}
              select={() => setPreferred(look.name)}
              rename={() => begin(look)}
            />
          ))}
        </div>
      )}
    </>
  );
}
