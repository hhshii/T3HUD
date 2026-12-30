import { describe, expect, it } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { appearanceStyles, resolveBeamColors } from "../src/core/appearance.ts";
import {
  captureLook,
  createLookLibrary,
  lookNameTaken,
  looksStorage,
  matchesLook,
} from "../src/core/saved-looks.ts";
import {
  choices,
  defaults,
  gradientStops,
  importPreferences,
  moduleKeys,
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
  settingsPage,
  matchesGeneral,
  visibleControls,
  type RangeKey,
} from "../src/ui/settings-model.ts";

function createHost() {
  return createPluginHost({ windowObj: null, documentObj: null, storage: null });
}

describe("settings navigation", () => {
  const composer = groups.find((group) => group.keys[0] === "glow")!;
  const t = createHost().createTranslator(MESSAGES);

  it("exposes every setting exactly once across the overview, menu and detail groups", () => {
    const overview = settingsPage("overview", defaults, t, "", false, false);
    expect(overview.modules).toEqual(moduleKeys);
    expect(overview.sections.flatMap((section) => section.visible)).toEqual(["accentColor"]);
    expect(overview.advanced).toEqual([]);
    expect(matchesGeneral("animationFps", "FPS", t)).toBe(true);
    expect(settingsMatch("宽表格", t, defaults)).toBe(t("chatModule"));
    expect(settingsMatch("Fast mode", t, defaults)).toBe(t("modelPicker"));
    const fields = [
      ...overview.modules,
      "animationFps",
      ...groups.flatMap((group) => [...group.keys]),
    ];
    expect(fields.sort()).toEqual(optionKeys.filter((key) => key !== "enabled").sort());
    for (let count = 1; count <= 10; count++)
      expect(choices.projectThreadLimit).toContain(String(count));
  });

  it("shows relevant controls for the current layout and keeps inactive settings discoverable", () => {
    const sidebar = (folders: boolean) =>
      settingsPage("sidebarModule", defaults, t, "", false, folders);
    expect(sidebar(false).sections.flatMap((section) => section.visible)).not.toContain(
      "projectThreadLimit",
    );
    expect(sidebar(true).sections.flatMap((section) => section.visible)).toContain(
      "projectThreadLimit",
    );
    expect(sidebar(false).advanced).toContain("sidebarFontSize");
    const hidden = { ...defaults, composerModule: false, glow: false, halo: 12 };
    const results = settingsPage("overview", hidden, t, "外层光晕", false, false);
    expect(results.modules).toEqual(["composerModule"]);
    expect(results.sections.flatMap((section) => section.visible)).toEqual(["glow", "halo"]);
    expect(results.advanced).toEqual([]);
    const inactive = settingsPage("composerModule", hidden, t, "", false, false);
    expect(inactive.advanced).not.toContain("halo");
    expect(settingsPage("overview", hidden, t, "", true, false).modules).toEqual([
      "composerModule",
    ]);
  });

  it("turns modules off independently and keeps those switches across saved looks", () => {
    const options = {
      ...presets.neon,
      modelPicker: false,
      workspaceModule: false,
      composerModule: false,
      chatModule: false,
    };
    const style = appearanceStyles(options);
    for (const name of [
      "data-t3p-picker",
      "--t3p-beam-c1",
      "data-t3p-focus",
      "data-t3p-header-style",
      "data-t3p-chat",
      "--t3p-orb-color",
      "--t3p-bubble-color",
    ]) {
      expect(style.has(name)).toBe(false);
    }
    expect(style.get("data-t3p-sidebar")).toBe("border");
    const look = captureLook("Bright", presets.mineral);
    for (const name of moduleKeys) expect(look.values).not.toHaveProperty(name);
    const next = appearanceStyles({
      ...options,
      ...look.values,
      sidebarModule: false,
      composerModule: true,
    });
    expect(next.has("data-t3p-sidebar")).toBe(false);
    expect(next.get("--t3p-beam-c1")).toBe("#22d3ee");
  });

  it("resets only the visible controls in a section, independently of fine-tuning", () => {
    const options = { ...presets.mineral, lineHeight: 1.74, bubbleWidth: 78 };
    const page = settingsPage("chatModule", options, t, "", false, true);
    const messages = page.sections.find(({ group }) => group.title === "messages")!;
    const basic = resetChanges({ keys: messages.visible });
    expect(basic.messageLayout).toBe(defaults.messageLayout);
    expect(basic).not.toHaveProperty("lineHeight");
    expect(basic).not.toHaveProperty("bubbleWidth");
    const fine = resetChanges({ keys: page.advanced });
    expect(fine).toMatchObject({ lineHeight: 0, bubbleWidth: 0 });
    expect(fine).not.toHaveProperty("messageLayout");
    expect(fine).not.toHaveProperty("bubblePalette");
  });

  it("exposes all three gradient colors on selection, direct search and modified-only review", () => {
    const options = { ...defaults, beamMiddleColor: "#aa00ff" };
    const controls = ["glow", "beamPalette", ...gradientStops];
    expect(visibleControls(composer, options, t, "")).not.toContain("beamMiddleColor");
    expect(visibleControls(composer, options, t, "中间色")).toEqual(controls);
    expect(visibleControls(composer, options, t, "", true)).toEqual(controls);
    expect(visibleControls(composer, { ...options, beamPalette: "gradient" }, t, "")).toEqual(
      expect.arrayContaining(controls),
    );
    expect(colorChanges("beamEndColor", "#ff0000")).toEqual({
      beamPalette: "gradient",
      beamEndColor: "#ff0000",
    });
  });

  it("restores gradient stops and direction from JSON and still supports a single custom color", () => {
    const host = createHost();
    const gradient = {
      beamPalette: "gradient",
      beamReverse: true,
      beamStartColor: "#FFAA33",
      beamMiddleColor: "#11c48e",
      beamEndColor: "#5588ef",
    };
    importPreferences(host, JSON.stringify({ t3hud: 2, preferences: gradient }));
    const options = host.getOptions();
    const styles = appearanceStyles(options);
    expect(resolveBeamColors(options)).toEqual(["#ffaa33", "#11c48e", "#5588ef"]);
    expect(styles.has("data-t3p-reverse-beam")).toBe(true);
    expect(appearanceStyles({ ...options, glow: false }).has("data-t3p-reverse-beam")).toBe(false);
    expect(() =>
      importPreferences(
        host,
        JSON.stringify({ t3hud: 2, preferences: { beamReverse: false, beamStartColor: "bad" } }),
      ),
    ).toThrow();
    expect(host.getOptions()).toBe(options);
    host.setOptions(resetChanges(composer));
    importPreferences(
      host,
      JSON.stringify({ t3hud: 1, preferences: { beamPalette: "custom", beamColor: "#ff3344" } }),
    );
    expect(resolveBeamColors(host.getOptions())[0]).toBe("#ff3344");
    expect(appearanceStyles(host.getOptions()).has("data-t3p-reverse-beam")).toBe(false);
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

describe("saved appearance presets", () => {
  const setup = () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
    };
    const open = () => createLookLibrary(storage, () => {});
    return { open, data, storage };
  };
  it("loads named looks and preserves unrelated preferences when switching", () => {
    const { open } = setup();
    const host = createHost();
    const library = open();
    const look = captureLook("  Warm  ", {
      ...presets.reading,
      beamPalette: "gradient",
      beamReverse: true,
    });
    library.replace(library.looks, [look]);
    const saved = open().looks;
    expect(saved[0].name).toBe("Warm");
    expect(lookNameTaken(saved, " ＷＡＲＭ ")).toBe(true);
    expect(lookNameTaken(saved, "Warm", saved[0])).toBe(false);
    const t = host.createTranslator(MESSAGES);
    expect(settingsMatch("方案 warm", t, defaults, saved)).toBe(t("presets"));
    host.setOptions({ sidebarFilter: false, projectThreadLimit: "9", expandThinking: true });
    host.setHudMode("model-inline");
    host.setLocalePreference("fr");
    host.setOptions(saved[0].values);
    expect(host.getOptions()).toMatchObject({
      bubbleWidth: 88,
      beamReverse: true,
      beamPalette: "gradient",
      sidebarFilter: false,
      projectThreadLimit: "9",
      expandThinking: true,
    });
    expect(matchesLook(look, host.getOptions())).toBe(true);
    expect(host.getHudMode()).toBe("model-inline");
    expect(host.getLocalePreference()).toBe("fr");
  });

  it("undoes updates and deletions in order without overwriting a concurrent edit", () => {
    const { open } = setup();
    const library = open();
    const host = createHost();
    const history = settingsHistory(host);
    const look = captureLook("Night", presets.neon);
    history.record("glow", () => host.setOptions({ glow: false }));
    history.editLooks("saveLook", library, library.looks, [look]);
    history.editLooks("renameLook", library, library.looks, [{ ...look, name: "Evening" }]);
    history.editLooks("deleteLook", library, library.looks, []);
    history.undo();
    expect(open().looks[0].name).toBe("Evening");
    history.undo();
    expect(open().looks).toEqual([look]);
    history.redo();
    expect(open().looks[0].name).toBe("Evening");
    const second = open();
    second.replace(second.looks, [look]);
    expect(() => history.undo()).toThrow();
    expect(open().looks).toEqual([look]);
    expect(history.undo()).toBe("glow");
    expect(host.getOptions().glow).toBe(true);
  });

  it("skips malformed saved looks and preserves history when a write fails", () => {
    const { data, open, storage } = setup();
    const look = captureLook("Paper", presets.reading);
    data.set(
      looksStorage,
      JSON.stringify([null, { name: "x", values: { beamColor: "invalid" } }, look, look]),
    );
    const library = open();
    expect(library.looks).toEqual([look]);
    const history = settingsHistory(createHost());
    history.editLooks("deleteLook", library, library.looks, []);
    const write = storage.setItem;
    storage.setItem = () => {
      throw new Error("quota");
    };
    expect(() => history.undo()).toThrow();
    expect(history.undoLabel).toBe("deleteLook");
    expect(library.looks).toEqual([]);
    storage.setItem = write;
    history.undo();
    expect(open().looks).toEqual([look]);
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
