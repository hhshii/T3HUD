import { describe, it, expect } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import {
  applyPreferences,
  formatCount,
  importPreferences,
  preferenceDefaults,
  preferences,
} from "../src/core/preferences.ts";
import { activityIndex } from "../src/core/activity.ts";
import { shellThreads } from "../src/core/native.ts";
import { completionTracker } from "../src/ui/WorkspaceTools.tsx";
import { LOCALE_OPTIONS, MESSAGES } from "../src/ui/i18n.ts";

function fixture() {
  const map = new Map<string, string>();
  const make = () =>
    createPluginHost({
      windowObj: null,
      documentObj: null,
      storage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) },
    });
  return { map, make };
}

describe("T3HUD display preferences", () => {
  it("imports a validated set, restores legacy keys and keeps unrelated data out of exports", () => {
    const { map, make } = fixture();
    map.set("t3code-plugin:glow:v1", "false");
    map.set("t3code-plugin:hud:mode:v1", "model-inline");
    map.set("unrelated", "private value");
    const host = make();
    expect(preferences(host)).toEqual({ ...preferenceDefaults, glow: false, mode: "model-inline" });
    applyPreferences(host, {
      dates: true,
      beamSpeed: 1.25,
      quotaMode: "weekly",
      sidebar: "inner",
      locale: "de",
    });
    const exported = JSON.stringify({ t3hud: 1, preferences: preferences(host) });
    expect(exported).not.toContain("private value");
    expect(preferences(make())).toEqual(preferences(host));
    const other = fixture().make();
    importPreferences(other, exported);
    expect(preferences(other)).toEqual(preferences(host));
    applyPreferences(other, preferenceDefaults);
    expect(preferences(other)).toEqual(preferenceDefaults);
  });
  it("rejects malformed imports before changing the first switch", () => {
    const { map, make } = fixture();
    const host = make();
    for (const patch of [
      {},
      null,
      [],
      { stats: false, sidebar: "unknown" },
      { glow: false, beamSpeed: 0 },
      { compact: true, intensity: 4 },
      { currency: "<span>" },
      { glow: true, tint: 50 },
      { locale: "../../invalid" },
      { stats: false, locale: "xx-1234567" },
      { locale: "toString" },
    ]) {
      expect(() =>
        importPreferences(host, JSON.stringify({ t3hud: 1, preferences: patch })),
      ).toThrow();
    }
    expect(map.size).toBe(0);
    expect(preferences(host)).toEqual(preferenceDefaults);
  });
  it("formats full and compact CJK token counts independently", () => {
    expect(formatCount(15000, "chinese", String)).toBe("1.5万");
    expect(formatCount(142000000, "chinese", String)).toBe("1.4亿");
    expect(formatCount(15000, "full", String)).toBe("15,000");
    expect(formatCount(15000, "compact", String)).toBe("15000");
  });
  it("keeps placeholders and all settings readable in each supported language", () => {
    const tokens = (s: string) => s.match(/\{\w+\}/g)?.sort() ?? [];
    expect(Object.keys(LOCALE_OPTIONS)).toHaveLength(13);
    for (const lang of Object.keys(LOCALE_OPTIONS)) {
      for (const [key, line] of Object.entries(MESSAGES[lang])) {
        expect(line.length).toBeGreaterThan(0);
        expect(tokens(line)).toEqual(tokens(MESSAGES.en[key as keyof typeof MESSAGES.en]));
      }
    }
  });
  it("counts new background completions once, clears visits and tracks native workspace metadata", () => {
    const count = completionTracker();
    const rows = (completed: number, visited: number) =>
      activityIndex({
        environments: [{ id: "a", connected: true, label: "Mac", providers: [], sources: [] }],
        threads: shellThreads("a", {
          projects: [{ id: "p", title: "Demo", workspaceRoot: "/repo" }],
          threads: [
            {
              id: "worker",
              projectId: "p",
              branch: "main",
              createdAt: 1,
              status: "completed",
              latestRunCompletedAt: completed,
              lastVisitedAt: visited,
            },
          ],
        }),
      });
    expect(rows(20, 0)[0]).toMatchObject({
      branch: "main",
      workspaceRoot: "/repo",
      createdAt: 1,
      completedAt: 20,
    });
    expect(count(rows(20, 0), "other")).toBe(0);
    expect(count(rows(30, 0), "other")).toBe(1);
    expect(count(rows(30, 0), null)).toBe(1);
    expect(count(rows(30, 30), null)).toBe(0);
    expect(count(rows(40, 30), "worker")).toBe(0);
    expect(count(rows(50, 40), "other")).toBe(1);
    expect(count([], null)).toBe(0);
  });
});
