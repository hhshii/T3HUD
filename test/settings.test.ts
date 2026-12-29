import { describe, expect, it } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import {
  choices,
  defaults,
  importPreferences,
  optionKeys,
  presetChanges,
  presets,
  ranges,
  selectedPreset,
} from "../src/core/preferences.ts";
import { MESSAGES } from "../src/ui/i18n.ts";
import { settingsHistory } from "../src/ui/settings-history.ts";
import {
  colorChanges,
  groups,
  presetNames,
  rangeValue,
  readColorInput,
  readRangeInput,
  resetChanges,
  settingsMatch,
  visibleControls,
  type RangeKey,
} from "../src/ui/settings-model.ts";

function createHost() {
  return createPluginHost({ windowObj: null, documentObj: null, storage: null });
}

describe("settings navigation", () => {
  const composer = groups.find((group) => group.keys[0] === "glow")!;
  const t = createHost().createTranslator(MESSAGES);

  it("places every appearance option exactly once below the main switch", () => {
    const fields = groups.flatMap((group) => [...group.keys]);
    expect(fields.sort()).toEqual(optionKeys.filter((key) => key !== "enabled").sort());
    for (let count = 1; count <= 10; count++)
      expect(choices.projectThreadLimit).toContain(String(count));
  });

  it("finds a disabled glow's controls in the active language, Chinese and English", () => {
    const host = createHost();
    const translate = host.createTranslator(MESSAGES);
    host.setLocalePreference("fr");
    const options = { ...defaults, glow: false };
    expect(visibleControls(composer, options, translate, "")).toEqual(["glow"]);
    for (const query of ["流光", "glow", "halo"]) {
      expect(visibleControls(composer, options, translate, query)).toContain("halo");
    }
    expect(visibleControls(composer, options, translate, "流光 width")).toEqual([
      "glow",
      "thickness",
    ]);
    expect(visibleControls(composer, options, translate, "自定义流光颜色")).toEqual([
      "glow",
      "beamPalette",
      "beamColor",
    ]);
    expect(settingsMatch("ＴＰＳ", translate, options)).toBe(translate("tokenStats"));
    expect(settingsMatch("导入", translate, options)).toBe(translate("settingsImport"));
    expect(settingsMatch("Language", translate, options)).toBe(translate("language"));
    expect(settingsMatch("something unrelated", translate, options)).toBeNull();
  });

  it("keeps an inactive custom color discoverable and activates its palette on edit", () => {
    const saved = { ...defaults, beamColor: "#00aacc" };
    expect(visibleControls(composer, saved, t, "", true)).toEqual([
      "glow",
      "beamPalette",
      "beamColor",
    ]);
    expect(colorChanges("beamColor", "#aabbcc")).toEqual({
      beamPalette: "custom",
      beamColor: "#aabbcc",
    });
    expect(colorChanges("accentColor", "#aabbcc")).toEqual({ accentColor: "#aabbcc" });
    expect(visibleControls(composer, { ...saved, ...resetChanges(composer) }, t, "", true)).toEqual(
      [],
    );
  });

  it("applies a look without changing filters, project limits or independent switches", () => {
    const behavior = {
      sidebarFilter: false,
      projectThreadLimit: "7" as const,
      expandThinking: true,
      glow: false,
    };
    const host = createHost();
    host.setOptions(behavior);
    for (const name of presetNames) {
      host.setOptions(presetChanges(name));
      expect(host.getOptions()).toMatchObject(behavior);
      expect(selectedPreset(host.getOptions())).toBe(name);
    }
    host.setOptions({ accentColor: "#123456" });
    expect(selectedPreset(host.getOptions())).toBeUndefined();
  });
});

describe("precise settings input", () => {
  it("reads every preset value back exactly, including native sizing and 88% bubble width", () => {
    for (const preset of Object.values(presets)) {
      for (const key of Object.keys(ranges) as RangeKey[]) {
        expect(readRangeInput(key, rangeValue(key, preset[key]))).toBe(preset[key]);
      }
    }
    expect(readRangeInput("intensity", "75%")).toBe(0.75);
    expect(readRangeInput("lineHeight", "1,62x")).toBe(1.62);
    expect(readRangeInput("codeMaxHeight", "517px")).toBe(517);
    expect(readRangeInput("beamSpeed", "T3")).toBeNull();
    for (const bad of ["101", "2px", "0.5x", "75px", "4e1", "", "-50"]) {
      expect(readRangeInput("intensity", bad)).toBeNull();
    }
  });

  it("expands shorthand colors and rejects invalid text", () => {
    expect(readColorInput(" #Fa5 ")).toBe("#ffaa55");
    expect(readColorInput("00AAff")).toBe("#00aaff");
    for (const invalid of ["#12", "#1234", "#fffffff", "#FF00QQ", "rgb(0,0,0)"]) {
      expect(readColorInput(invalid)).toBeNull();
    }
  });
});

describe("settings undo and redo", () => {
  it("coalesces a drag, ignores an unchanged drag and drops redo after a new edit", () => {
    const host = createHost();
    const history = settingsHistory(host);
    const drag = (halo: number) => history.record("halo", () => host.setOptions({ halo }), true);
    drag(10);
    drag(defaults.halo);
    expect(history.undoLabel).toBeUndefined();
    drag(30);
    drag(40);
    history.end();
    drag(50);
    expect(history.undo()).toBe("halo");
    expect(host.getOptions().halo).toBe(40);
    history.undo();
    expect(host.getOptions().halo).toBe(defaults.halo);
    expect(history.redo()).toBe("halo");
    expect(host.getOptions().halo).toBe(40);
    history.record("glow", () => host.setOptions({ glow: false }));
    expect(history.redoLabel).toBeUndefined();
    expect(history.undoLabel).toBe("glow");
  });

  it("restores the whole imported configuration in one step and preserves redo after an invalid import", () => {
    const host = createHost();
    const history = settingsHistory(host);
    const upload = (mode: string) =>
      history.record("settingsImport", () =>
        importPreferences(
          host,
          JSON.stringify({
            t3hud: 2,
            preferences: { ...presetChanges("reading"), locale: "ja" },
            tokens: { stats: false, mode },
          }),
        ),
      );
    upload("model-inline");
    expect(selectedPreset(host.getOptions())).toBe("reading");
    history.undo();
    expect(() => upload("invalid")).toThrow();
    expect(host.getOptions()).toEqual(defaults);
    expect(host.getLocalePreference()).toBe("auto");
    expect(host.getHudMode()).toBe("thread-details");
    expect(host.getShowTurnStats()).toBe(true);
    expect(history.redo()).toBe("settingsImport");
    expect(host.getHudMode()).toBe("model-inline");
    expect(host.getShowTurnStats()).toBe(false);
    expect(host.getLocalePreference()).toBe("ja");
    expect(host.getOptions().bubbleWidth).toBe(88);
  });
});
