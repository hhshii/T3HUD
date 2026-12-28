import { describe, it, expect } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import { appearanceStyles } from "../src/core/appearance.ts";
import {
  appearanceStorage,
  choices,
  defaults,
  importPreferences,
  preferences,
  presets,
  optionKeys,
  LOCALE_OPTIONS,
} from "../src/core/preferences.ts";
import { MESSAGES } from "../src/ui/i18n.ts";
import { hasRunningAction } from "../src/ui/composer-glow.ts";

function fixture() {
  const data = new Map<string, string>();
  const reads: string[] = [];
  const make = () =>
    createPluginHost({
      documentObj: null,
      windowObj: null,
      storage: {
        getItem(k) {
          reads.push(k);
          return data.get(k) ?? null;
        },
        setItem(k, v) {
          data.set(k, v);
        },
      },
    });
  return { make, data, reads };
}

describe("appearance settings", () => {
  it("restores only visual preferences from previous installations", () => {
    const { make, data, reads } = fixture();
    data.set("t3code-plugin:glow:v1", "false");
    data.set(
      "t3code-plugin:options:v1",
      JSON.stringify({
        beamSpeed: 1.25,
        intensity: 0.8,
        tint: 14,
        sidebar: "inner",
        quotaMode: "both",
        navigator: true,
      }),
    );
    data.set("t3code-plugin:locale:v1", "zh");
    data.set("t3hud.devices.v1", "unrelated");
    const host = make();
    expect(preferences(host)).toEqual({
      ...defaults,
      locale: "zh",
      glow: false,
      beamSpeed: 1.25,
      intensity: 0.8,
      tint: 14,
      sidebar: "inner",
    });
    expect(reads).not.toContain("t3hud.devices.v1");
    host.setGlow(true);
    host.setOptions({ codeSize: 15 });
    expect(preferences(make())).toEqual(preferences(host));
    expect(JSON.parse(data.get(appearanceStorage)!)).toEqual(host.getOptions());
    expect(data.get("t3hud.devices.v1")).toBe("unrelated");
  });
  it("applies a preset in one update and leaves the locale alone", () => {
    const { make } = fixture();
    const host = make();
    host.setLocalePreference("de");
    const events: string[] = [];
    host.subscribeHud((reason) => events.push(reason));
    host.setOptions(presets.reading);
    host.setOptions(presets.reading);
    expect(events).toEqual(["options"]);
    expect(preferences(make())).toEqual({ ...presets.reading, locale: "de" });
  });
  it.each([1, 2])("imports version %i appearance settings and drops unrelated keys", (version) => {
    const { make } = fixture();
    const host = make();
    importPreferences(
      host,
      JSON.stringify({
        t3hud: version,
        preferences: {
          glow: false,
          tint: 24,
          stats: true,
          locale: "ja",
          accent: "#ffeeff",
          currency: "THB",
        },
      }),
    );
    expect(preferences(host)).toEqual({ ...defaults, glow: false, tint: 24, locale: "ja" });
    const restored = fixture().make();
    importPreferences(restored, JSON.stringify({ t3hud: 2, preferences: preferences(host) }));
    expect(preferences(restored)).toEqual(preferences(host));
  });
  it("validates a whole import before modifying settings", () => {
    const { make, data } = fixture();
    const host = make();
    for (const invalid of [
      null,
      [],
      {},
      { currency: "USD" },
      { tint: 41 },
      { glow: "false" },
      { beamSpeed: 0 },
      { intensity: 1.1 },
      { codeSize: 2 },
      { locale: "fr-invalid" },
      { weight: "300" },
      { codeWrap: "invalid" },
      { sidebar: "fixed" },
      { tint: 2, enabled: true, locale: "constructor" },
    ]) {
      expect(() =>
        importPreferences(host, JSON.stringify({ t3hud: 2, preferences: invalid })),
      ).toThrow();
    }
    expect(data.size).toBe(0);
  });
  it("falls back gracefully if local preferences are malformed or storage cannot be used", () => {
    const { make, data } = fixture();
    data.set(appearanceStorage, "{");
    expect(make().getOptions()).toEqual(defaults);
    data.set(appearanceStorage, JSON.stringify({ glow: false, codeSize: -5, tint: 36 }));
    expect(make().getOptions()).toEqual({ ...defaults, glow: false, tint: 36 });
    const host = createPluginHost({ storage: null, windowObj: null, documentObj: null });
    host.setOptions({ halo: 25 });
    expect(host.getOptions().halo).toBe(25);
  });
  it("releases all style overrides when disabled and restores the same choices when re-enabled", () => {
    const host = fixture().make();
    host.setOptions(presets.compact);
    const before = appearanceStyles(host.getOptions());
    expect(before.get("--t3p-text-size")).toBe("13px");
    expect(before.get("data-t3p-selection")).toBe("both");
    host.setOptions({ enabled: false });
    expect(appearanceStyles(host.getOptions()).size).toBe(0);
    host.setOptions({ enabled: true });
    expect(appearanceStyles(host.getOptions())).toEqual(before);
  });
  it("preserves native typography and scales the lap independently of intensity", () => {
    const styles = appearanceStyles({
      ...defaults,
      beamSpeed: 0.25,
      intensity: 0.2,
      halo: 0,
      thickness: 1.5,
    });
    expect(styles.get("--t3p-lap-duration")).toBe("12s");
    expect(styles.get("--t3p-beam-intensity")).toBe("0.2");
    expect(styles.get("--t3p-halo")).toBe("0");
    expect(styles.get("--t3p-beam-width")).toBe("1.5px");
    expect(styles.has("--t3p-text-size")).toBe(false);
    expect(styles.has("data-t3p-width")).toBe(false);
    expect(appearanceStyles({ ...defaults, glow: false }).has("--t3p-lap-duration")).toBe(false);
  });
  it("provides every setting, option and placeholder in all supported languages", () => {
    expect(Object.keys(MESSAGES)).toEqual(Object.keys(LOCALE_OPTIONS));
    const tokens = (s: string) => s.match(/\{\w+\}/g)?.sort() ?? [];
    for (const dict of Object.values(MESSAGES)) {
      for (const key of [
        ...optionKeys,
        ...Object.values(choices).flat(),
        ...Object.keys(presets),
      ]) {
        if (!/^\d+$/.test(key)) expect(dict[key as keyof typeof dict]).toBeTruthy();
      }
      for (const [key, line] of Object.entries(dict))
        expect(tokens(line)).toEqual(tokens(MESSAGES.en[key as keyof typeof MESSAGES.en]));
    }
  });
});

describe("composer actions", () => {
  it.each([
    "Stop generation",
    "Queue message",
    "Steer message",
    "正在停止",
    "加入队列",
    "引导当前执行",
    "生成を停止",
    "Mettre le message en file d’attente",
  ])("recognizes %s during an active run", (ariaLabel) => {
    expect(hasRunningAction([{ ariaLabel: null }, { ariaLabel }])).toBe(true);
  });
  it("ignores unrelated labels, idle messages and draft editing", () => {
    expect(
      hasRunningAction(
        [
          "Submit message",
          "Stop voice input",
          "Update queued message",
          "发送",
          "Resume thread",
          "Stop generation settings",
        ].map((ariaLabel) => ({ ariaLabel })),
      ),
    ).toBe(false);
  });
});
