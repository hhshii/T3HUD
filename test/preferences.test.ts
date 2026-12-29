import { describe, it, expect } from "vite-plus/test";
import { createPluginHost } from "../src/core/plugin-host.ts";
import {
  appearanceStyles,
  resolveAnimationFps,
  resolveBeamColors,
  resolveBubbleColor,
  resolveOrbColors,
  resolveSidebarColors,
} from "../src/core/appearance.ts";
import {
  appearanceStorage,
  choices,
  defaults,
  importPreferences,
  normalizeHexColor,
  preferences,
  presets,
  projectPaletteFor,
  optionKeys,
  LOCALE_OPTIONS,
} from "../src/core/preferences.ts";
import { MESSAGES } from "../src/ui/i18n.ts";
import { hasRunningAction } from "../src/ui/composer-glow.ts";
import {
  applyTitleBadge,
  classifySidebarThread,
  extractEpochMs,
  formatShortDate,
  isArchiveTrigger,
  isLocalMachineLabel,
  stripTitleBadge,
} from "../src/ui/sidebar-enhancer.ts";
import { ORB_STAGES, buildFormation } from "../src/ui/progress-orb.ts";
import {
  createCompactionTracker,
  extractCompactionUpdates,
  isCompactingInDom,
  isCompactingText,
} from "../src/ui/compaction-state.ts";
import {
  extractTurnSnippet,
  shouldAutoCollapseTool,
  shouldAutoExpandThinking,
} from "../src/ui/layout-enhancer.ts";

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
    host.setOptions({ codeSize: 15, accentColor: "#10B981" });
    expect(host.getOptions().accentColor).toBe("#10b981");
    expect(preferences(make())).toEqual(preferences(host));
    expect(JSON.parse(data.get(appearanceStorage)!)).toEqual(host.getOptions());
    expect(data.get("t3hud.devices.v1")).toBe("unrelated");
  });

  it("applies every preset in one update and leaves the locale alone", () => {
    const { make } = fixture();
    const host = make();
    host.setLocalePreference("de");
    const events: string[] = [];
    host.subscribeHud((reason) => events.push(reason));
    host.setOptions(presets.reading);
    host.setOptions(presets.reading);
    expect(events).toEqual(["options"]);
    expect(preferences(make())).toEqual({ ...presets.reading, locale: "de" });

    for (const preset of Object.values(presets)) {
      host.setOptions(preset);
      expect(host.getOptions()).toEqual(preset);
    }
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
          accentColor: "#F43F5E",
          beamPalette: "neon",
          sidebarDensity: "ultra",
          stats: true,
          locale: "ja",
          accent: "#ffeeff",
          currency: "THB",
        },
      }),
    );
    expect(preferences(host)).toEqual({
      ...defaults,
      glow: false,
      tint: 24,
      accentColor: "#f43f5e",
      beamPalette: "neon",
      sidebarDensity: "ultra",
      locale: "ja",
    });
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
      { accentColor: "red" },
      { beamColor: "#12345" },
      { beamPalette: "rainbow" },
      { sidebarPalette: "invalid" },
      { sidebarDensity: "tiny" },
      { sidebarWidth: 100 },
      { headerStyle: "opaque" },
      { composerStyle: "neon" },
      { messageLayout: "grid" },
      { customCss: "x".repeat(40000) },
      { tint: 2, enabled: true, locale: "constructor" },
    ]) {
      expect(() =>
        importPreferences(host, JSON.stringify({ t3hud: 2, preferences: invalid })),
      ).toThrow();
    }
    expect(data.size).toBe(0);
  });

  it("normalizes valid hex colors and rejects invalid ones", () => {
    expect(normalizeHexColor(" #A1B2C3 ")).toBe("#a1b2c3");
    expect(normalizeHexColor("#fff")).toBeNull();
    expect(normalizeHexColor("rgb(0,0,0)")).toBeNull();
    expect(normalizeHexColor(123)).toBeNull();
  });

  it("falls back gracefully if local preferences are malformed or storage cannot be used", () => {
    const { make, data } = fixture();
    data.set(appearanceStorage, "{");
    expect(make().getOptions()).toEqual(defaults);
    data.set(
      appearanceStorage,
      JSON.stringify({ glow: false, codeSize: -5, tint: 36, accentColor: "bad" }),
    );
    expect(make().getOptions()).toEqual({ ...defaults, glow: false, tint: 36 });
    const host = createPluginHost({ storage: null, windowObj: null, documentObj: null });
    host.setOptions({ halo: 25 });
    expect(host.getOptions().halo).toBe(25);
  });

  it("resolves independent theme, beam, sidebar and bubble colors without coupling to T3", () => {
    const base = { ...defaults, accentColor: "#e11d48" };
    const styles = appearanceStyles(base);
    expect(styles.get("--t3p-theme")).toBe("#e11d48");
    expect(styles.get("--t3p-bubble-color")).toBe("#e11d48");
    expect(styles.get("--t3p-beam-c1")).toBe("#e11d48");
    expect(styles.get("--t3p-sidebar-c1")).toBe("#e11d48");

    const beamTheme = resolveBeamColors(base);
    expect(beamTheme[0]).toBe("#e11d48");
    expect(beamTheme.every((stop) => /^#[0-9a-f]{6}$/i.test(stop))).toBe(true);
    expect(resolveBeamColors({ ...base, beamPalette: "aurora" })).toEqual([
      "#22d3ee",
      "#34d399",
      "#818cf8",
    ]);
    const beamCustom = resolveBeamColors({ ...base, beamPalette: "custom", beamColor: "#ff6600" });
    expect(beamCustom[0]).toBe("#ff6600");
    expect(beamCustom.every((stop) => /^#[0-9a-f]{6}$/i.test(stop))).toBe(true);
    expect(resolveSidebarColors({ ...base, sidebarPalette: "emerald" })).toEqual([
      "#10b981",
      "#34d399",
    ]);
    const sideCustom = resolveSidebarColors({
      ...base,
      sidebarPalette: "custom",
      sidebarColor: "#14b8a6",
    });
    expect(sideCustom[0]).toBe("#14b8a6");
    expect(sideCustom.every((stop) => /^#[0-9a-f]{6}$/i.test(stop))).toBe(true);
    expect(resolveBubbleColor({ ...base, bubblePalette: "warm" })).toBe("#d97706");
    expect(resolveBubbleColor({ ...base, bubblePalette: "custom", bubbleColor: "#7c3aed" })).toBe(
      "#7c3aed",
    );
  });

  it("releases all style overrides when disabled and restores the same choices when re-enabled", () => {
    const host = fixture().make();
    host.setOptions(presets.compact);
    const before = appearanceStyles(host.getOptions());
    expect(before.get("--t3p-text-size")).toBe("13px");
    expect(before.get("data-t3p-selection")).toBe("stripe");
    expect(before.get("data-t3p-sidebar-density")).toBe("ultra");
    expect(before.get("data-t3p-compact-layout")).toBe("ultra");
    expect(before.get("data-t3p-header-style")).toBe("compact");
    expect(before.get("--t3p-code-max-height")).toBe("440px");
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
      sidebarWidth: 300,
      hideVoiceButton: true,
    });
    expect(styles.get("--t3p-lap-duration")).toBe("12s");
    expect(styles.get("--t3p-beam-intensity")).toBe("0.2");
    expect(styles.get("--t3p-halo")).toBe("0");
    expect(styles.get("--t3p-beam-width")).toBe("1.5px");
    expect(styles.get("--t3p-sidebar-width")).toBe("300px");
    expect(styles.has("data-t3p-hide-voice")).toBe(true);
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

describe("sidebar enhancer helpers", () => {
  it("formats same-year dates as MM-DD and previous years as YY-MM", () => {
    const now = Date.UTC(2026, 11, 29, 12, 0, 0);
    expect(formatShortDate(Date.UTC(2026, 2, 5, 12, 0, 0), now)).toBe("03-05");
    expect(formatShortDate(Date.UTC(2025, 10, 18, 12, 0, 0), now)).toBe("25-11");
    expect(formatShortDate(0, now)).toBe("");
  });

  it("extracts timestamps from numbers, ISO strings and Temporal-like objects", () => {
    expect(extractEpochMs(1700000000000)).toBe(1700000000000);
    expect(extractEpochMs({ epochMilliseconds: 1700000000123 })).toBe(1700000000123);
    expect(extractEpochMs({ epochMillis: 1700000000456 })).toBe(1700000000456);
    expect(extractEpochMs("2026-12-28T00:00:00.000Z")).toBe(Date.parse("2026-12-28T00:00:00.000Z"));
    expect(extractEpochMs("not-a-date")).toBeNull();
  });

  it("applies and strips window title unread badges idempotently", () => {
    expect(applyTitleBadge("T3 Code", 3)).toBe("(3) T3 Code");
    expect(applyTitleBadge("(3) T3 Code", 5)).toBe("(5) T3 Code");
    expect(applyTitleBadge("(5) T3 Code", 0)).toBe("T3 Code");
    expect(stripTitleBadge("(12) My Thread — T3 Code")).toBe("My Thread — T3 Code");
  });

  it("classifies sidebar thread rows by section and indicator classes", () => {
    const makeItem = (section: string, matched: string[]) =>
      ({
        getAttribute: (name: string) => (name === "data-sidebar-section" ? section : null),
        querySelector: (sel: string) =>
          matched.some((token) => sel.includes(token)) ? ({} as Element) : null,
      }) as unknown as Element;

    expect(classifySidebarThread(makeItem("working", []))).toEqual({
      isRunning: true,
      isWaiting: false,
      isPinned: false,
      isAttention: false,
      isCurrent: false,
    });
    expect(
      classifySidebarThread(
        makeItem("pinned", [".text-warning-foreground", 'aria-current="page"']),
      ),
    ).toEqual({
      isRunning: false,
      isWaiting: true,
      isPinned: true,
      isAttention: true,
      isCurrent: true,
    });
  });

  it("recognizes localized local-machine labels and archive triggers while skipping unarchive", () => {
    expect(isLocalMachineLabel("This computer")).toBe(true);
    expect(isLocalMachineLabel(" 本机 ")).toBe(true);
    expect(isLocalMachineLabel("這台電腦")).toBe(true);
    expect(isLocalMachineLabel("Production VPS")).toBe(false);

    const makeBtn = (aria: string, role = "button", text = "") => {
      const btn = {
        tagName: "BUTTON",
        getAttribute: (name: string) =>
          name === "aria-label" ? aria : name === "role" ? role : null,
        textContent: text,
        closest: (sel: string) => (sel.includes("data-t3p-mount") ? null : btn),
      } as unknown as Element;
      return btn;
    };
    expect(isArchiveTrigger(makeBtn("Archive thread"))).not.toBeNull();
    expect(isArchiveTrigger(makeBtn("归档对话"))).not.toBeNull();
    expect(isArchiveTrigger(makeBtn("", "menuitem", "Archive thread"))).not.toBeNull();
    expect(isArchiveTrigger(makeBtn("Unarchive thread"))).toBeNull();
    expect(isArchiveTrigger(makeBtn("Delete thread"))).toBeNull();
  });

  it("assigns deterministic per-project palettes and resolves orb/FPS settings", () => {
    expect(projectPaletteFor("repo-a")).toEqual(projectPaletteFor("repo-a"));
    expect(projectPaletteFor("repo-a")).toHaveLength(2);
    expect(resolveAnimationFps("auto")).toBe(0);
    expect(resolveAnimationFps("30")).toBe(30);
    expect(resolveOrbColors({ ...defaults, accentColor: "#e11d48", orbPalette: "theme" })).toEqual([
      "#e11d48",
      "#e11d48",
      "#e11d48",
    ]);
    expect(resolveOrbColors({ ...defaults, orbPalette: "neon" })).toEqual([
      "#00f5d4",
      "#38bdf8",
      "#e879f9",
    ]);
    expect(resolveOrbColors({ ...defaults, orbPalette: "custom", orbColor: "#ff9900" })).toEqual([
      "#ff9900",
      "#ff9900",
      "#ff9900",
    ]);
    const capped = appearanceStyles({ ...defaults, animationFps: "24" });
    expect(capped.get("data-t3p-fps")).toBe("24");
    expect(Number(capped.get("--t3p-fps-steps"))).toBeGreaterThanOrEqual(12);
  });

  it("migrates legacy sidebarExpandFolders boolean into projectThreadLimit=all", () => {
    const { make, data } = fixture();
    data.set(appearanceStorage, JSON.stringify({ sidebarExpandFolders: true }));
    expect(make().getOptions().projectThreadLimit).toBe("all");
  });

  it("generates finite 3D particle coordinates for all 6 orb formations including compacting", () => {
    expect(ORB_STAGES).toContain("compacting");
    for (const stage of ORB_STAGES) {
      const pts = buildFormation(stage, 40);
      expect(pts).toHaveLength(40);
      for (const [x, y, z] of pts) {
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        expect(Number.isFinite(z)).toBe(true);
      }
    }
  });

  it("tracks context compaction state without false-positives on completed rows or missing statuses", () => {
    expect(isCompactingText("Compacting context")).toBe(true);
    expect(isCompactingText("Compacting for 4s")).toBe(true);
    expect(isCompactingText("正在压缩…")).toBe(true);
    expect(isCompactingText("正在缓存过期前压缩…")).toBe(true);
    expect(isCompactingText("Context compacted 120k → 34k tokens")).toBe(false);
    expect(isCompactingText("Context compaction")).toBe(false);
    expect(isCompactingText("Context compaction stopped")).toBe(false);
    expect(isCompactingText("Context compaction failed")).toBe(false);
    expect(isCompactingText("上下文压缩")).toBe(false);
    expect(isCompactingText("上下文已压缩 120k → 34k token")).toBe(false);
    expect(isCompactingText("上下文压缩已停止")).toBe(false);
    expect(isCompactingText("无法压缩上下文。")).toBe(false);
    expect(isCompactingText("已在缓存过期前自动压缩")).toBe(false);

    const makeScope = (rows: {
      compaction?: Array<{ label: string; shimmer?: boolean; svgs?: number }>;
      working?: Array<{ text: string; shimmer?: boolean; hasSvg?: boolean }>;
    }) =>
      ({
        querySelectorAll(sel: string) {
          if (sel.includes("context-compaction")) {
            return (rows.compaction ?? []).map((r) => ({
              textContent: r.label,
              querySelector: (s: string) => {
                if (s === ".live-activity-focus") return r.shimmer ? {} : null;
                if (s === '[role="separator"]')
                  return {
                    getAttribute: (a: string) => (a === "aria-label" ? r.label : null),
                    querySelectorAll: () => Array.from({ length: r.svgs ?? 1 }),
                  };
                return null;
              },
            }));
          }
          if (sel.includes("working")) {
            return (rows.working ?? []).map((r) => ({
              textContent: r.text,
              querySelector: (s: string) => {
                if (s === ".live-activity-focus") return r.shimmer ? {} : null;
                if (s === "svg") return r.hasSvg ? {} : null;
                return null;
              },
            }));
          }
          return [];
        },
      }) as unknown as ParentNode;

    // Completed compaction row with 2 SVGs (icon + arrow) and "120k → 34k" must NOT trigger compaction
    expect(
      isCompactingInDom(
        makeScope({
          compaction: [{ label: "Context compacted 120k → 34k tokens", shimmer: false, svgs: 2 }],
        }),
      ),
    ).toBe(false);
    expect(
      isCompactingInDom(
        makeScope({
          compaction: [{ label: "上下文已压缩 120k → 34k token", shimmer: false, svgs: 2 }],
        }),
      ),
    ).toBe(false);
    // Active shimmer row DOES trigger compaction
    expect(
      isCompactingInDom(
        makeScope({
          compaction: [{ label: "Compacting context", shimmer: true, svgs: 2 }],
        }),
      ),
    ).toBe(true);
    // Active working row with shimmer + svg (zh "已压缩 3s") DOES trigger compaction
    expect(
      isCompactingInDom(
        makeScope({
          working: [{ text: "已压缩 3s", shimmer: true, hasSvg: true }],
        }),
      ),
    ).toBe(true);
    // Worktree setup shimmer without svg must NOT trigger compaction
    expect(
      isCompactingInDom(
        makeScope({
          working: [{ text: "Setting up worktree…", shimmer: true, hasSvg: false }],
        }),
      ),
    ).toBe(false);

    const parsed = extractCompactionUpdates([
      {
        _tag: "Chunk",
        values: [
          {
            kind: "turn-item.updated",
            threadId: "t-bg",
            item: { id: "cmp-1", type: "compaction", status: "running" },
          },
          {
            kind: "turn-item.updated",
            threadId: "t-nostatus",
            item: { id: "cmp-2", type: "compaction" },
          },
        ],
      },
    ]);
    expect(parsed).toEqual([
      { threadId: "t-bg", itemId: "cmp-1", running: true },
      { threadId: "t-nostatus", itemId: "cmp-2", running: false },
    ]);

    const host = fixture().make();
    let rpcHandler: ((raw: string, parsed: Record<string, unknown>[] | null) => void) | undefined;
    const ctx = {
      ...host,
      host,
      onRpcOutbound: () => () => {},
      onRpcInbound: (fn: (raw: string, parsed: Record<string, unknown>[] | null) => void) => {
        rpcHandler = fn;
        return () => {
          rpcHandler = undefined;
        };
      },
    };
    const tracker = createCompactionTracker(ctx);
    let notifications = 0;
    tracker.subscribe(() => notifications++);

    rpcHandler?.("", [
      {
        _tag: "Chunk",
        values: [
          {
            kind: "turn-item.updated",
            threadId: "t-1",
            item: { id: "c-1", type: "compaction", status: "running" },
          },
        ],
      },
    ]);
    expect(tracker.isThreadCompacting("t-1")).toBe(true);
    expect(tracker.isThreadCompacting("local:t-1")).toBe(true);
    expect(notifications).toBe(1);

    // Terminal turn completion clears compaction cleanly even if item completed event was missed
    rpcHandler?.("", [
      {
        _tag: "Chunk",
        values: [
          {
            kind: "provider-turn.updated",
            threadId: "t-1",
            turn: { status: "completed" },
          },
        ],
      },
    ]);
    expect(tracker.isThreadCompacting("t-1")).toBe(false);
    expect(notifications).toBe(2);

    // Re-enter running then verify snapshot with completed compaction clears active state cleanly
    rpcHandler?.("", [
      {
        _tag: "Chunk",
        values: [
          {
            kind: "turn-item.updated",
            threadId: "t-1",
            item: { id: "c-2", type: "compaction", status: "running" },
          },
        ],
      },
    ]);
    expect(tracker.isThreadCompacting("t-1")).toBe(true);

    rpcHandler?.("", [
      {
        _tag: "Chunk",
        values: [
          {
            kind: "snapshot",
            projection: {
              thread: { id: "t-1" },
              turnItems: [{ id: "c-2", type: "compaction", status: "completed" }],
            },
          },
        ],
      },
    ]);
    expect(tracker.isThreadCompacting("t-1")).toBe(false);
    expect(notifications).toBe(4);
    tracker.dispose();
  });
});

describe("layout enhancer helpers", () => {
  it("extracts concise single-line turn snippets", () => {
    const row = {
      querySelector: () => ({ textContent: "  Build a\n   responsive   sidebar filter bar  " }),
    } as unknown as Element;
    expect(extractTurnSnippet(row, 20)).toBe("Build a responsive…");
  });

  it("auto-expands reasoning entries only once per work entry id", () => {
    const makeEntry = (type: string, id: string, expanded: boolean) =>
      ({
        getAttribute: (name: string) =>
          name === "data-v2-item-type" ? type : name === "data-work-entry-id" ? id : null,
        querySelector: (sel: string) =>
          sel.includes(`aria-expanded="${expanded}"`) ? ({} as Element) : null,
      }) as unknown as Element;

    const seen = new Set<string>();
    const collapsed = makeEntry("reasoning", "r1", false);
    expect(shouldAutoExpandThinking(collapsed, seen)).toBe("r1");
    seen.add("r1");
    expect(shouldAutoExpandThinking(collapsed, seen)).toBeNull();
    expect(shouldAutoExpandThinking(makeEntry("dynamic_tool", "t1", false), seen)).toBeNull();
  });

  it("auto-collapses completed tool cards while protecting running and failed ones", () => {
    const makeTool = (type: string, id: string, expanded: boolean, protectedSelector?: string) =>
      ({
        getAttribute: (name: string) =>
          name === "data-v2-item-type" ? type : name === "data-work-entry-id" ? id : null,
        querySelector: (sel: string) => {
          if (protectedSelector && sel.includes(protectedSelector)) return {} as Element;
          if (sel.includes(`aria-expanded="${expanded}"`)) return {} as Element;
          return null;
        },
      }) as unknown as Element;

    const seen = new Set<string>();
    expect(shouldAutoCollapseTool(makeTool("dynamic_tool", "t1", true), seen)).toBe("t1");
    expect(
      shouldAutoCollapseTool(
        makeTool("command_execution", "t2", true, ".lucide-circle-dashed"),
        seen,
      ),
    ).toBeNull();
    expect(
      shouldAutoCollapseTool(makeTool("dynamic_tool", "t3", true, ".text-error-foreground"), seen),
    ).toBeNull();
    expect(
      shouldAutoCollapseTool(
        makeTool("dynamic_tool", "t4", true, ".text-warning-foreground"),
        seen,
      ),
    ).toBeNull();
    expect(shouldAutoCollapseTool(makeTool("reasoning", "r1", true), seen)).toBeNull();
  });
});
