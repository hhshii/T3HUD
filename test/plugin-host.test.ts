import { describe, expect, it } from "vite-plus/test";
import { createPluginHost, resolveDictionaryLocale } from "../src/core/plugin-host.ts";
import type { StorageLike } from "../src/core/types.ts";

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("T3HUD Host", () => {
  it("restores HUD appearance and rejects invalid accent values", () => {
    const storage = makeMemoryStorage();
    const options = { storage, windowObj: null, documentObj: null };
    const host = createPluginHost(options);
    expect(host.getGlow()).toBe(true);
    host.setGlow(false);
    expect(createPluginHost(options).getGlow()).toBe(false);
    host.setCompact(true);
    host.setGlow(true);
    host.setAccent("#4361ee");
    const restored = createPluginHost(options);
    expect(restored.getCompact()).toBe(true);
    expect(restored.getGlow()).toBe(true);
    expect(restored.getAccent()).toBe("#4361ee");
    expect(restored.setAccent("invalid")).toBe("#10b981");
  });

  it("follows desktop hash routes when side chats subscribe and settings open", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const location = {
      protocol: "file:",
      pathname: "/index.html",
      hash: `#/threads/env/${id}?panel=right`,
    };
    const host = createPluginHost({ storage: null, documentObj: null, windowObj: { location } });
    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        id: "2",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "side" },
      }),
    );
    expect(host.getActiveThreadId()).toBe(id);
    location.hash = "#/settings/general#t3hud";
    host.syncActiveThreadFromLocation();
    expect(host.getActiveThreadId()).toBe(id);
  });

  it("refreshes the composer when switching to a draft and back to the same thread", () => {
    const location = { hash: "#/threads/env/main" };
    const host = createPluginHost({ storage: null, documentObj: null, windowObj: { location } });
    host.syncActiveThreadFromLocation();
    const drafts: boolean[] = [];
    host.subscribeHud(() => drafts.push(host.isDraft()));
    location.hash = "#/draft/new";
    host.syncActiveThreadFromLocation();
    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        tag: "orchestration.subscribeThread",
        id: "2",
        payload: { threadId: "side" },
      }),
    );
    expect(host.getActiveThreadId()).toBe("main");
    location.hash = "#/threads/env/main";
    host.syncActiveThreadFromLocation();
    expect(drafts).toEqual([true, false]);
  });

  it("registers plugins, fans out RPC frames, and handles enable/disable lifecycle", () => {
    const storage = makeMemoryStorage();
    const host = createPluginHost({ storage, windowObj: null, documentObj: null });

    const seenInbound: string[] = [];
    const seenThreads: string[] = [];
    let disposedCount = 0;

    host.registerPlugin({
      id: "sample",
      name: "Sample Plugin",
      description: "Test plugin",
      setup(ctx) {
        ctx.onRpcInbound((raw) => seenInbound.push(raw));
        ctx.onThreadChange((id) => seenThreads.push(id));
        return {
          dispose() {
            disposedCount += 1;
          },
        };
      },
    });

    expect(host.listPlugins()).toHaveLength(1);
    expect(host.listPlugins()[0].active).toBe(true);

    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        id: "1",
        tag: "orchestration.subscribeThread",
        payload: { threadId: "thread-xyz" },
      }),
    );
    host.emitInbound('{"_tag":"Chunk","requestId":"1","values":[]}');

    expect(seenThreads).toEqual(["thread-xyz"]);
    expect(seenInbound).toHaveLength(1);
    expect(host.getActiveThreadId()).toBe("thread-xyz");

    host.setEnabled("sample", false);
    expect(disposedCount).toBe(1);
    expect(host.listPlugins()[0].active).toBe(false);

    host.emitInbound('{"_tag":"Chunk","requestId":"1","values":[]}');
    expect(seenInbound).toHaveLength(1);

    host.setEnabled("sample", true);
    expect(host.listPlugins()[0].active).toBe(true);
    host.emitInbound('{"_tag":"Chunk","requestId":"1","values":[]}');
    expect(seenInbound).toHaveLength(2);
  });

  it("follows T3 Code <html lang> automatically and supports manual locale override", () => {
    const storage = makeMemoryStorage();
    const fakeDoc = { documentElement: { lang: "zh-CN" } };
    const host = createPluginHost({ storage, windowObj: null, documentObj: fakeDoc });

    const dicts = {
      en: { greeting: "Hello {name}" },
      zh: { greeting: "你好 {name}" },
      "zh-TW": { greeting: "哈囉 {name}" },
      ja: { greeting: "こんにちは {name}" },
    };

    const t = host.createTranslator(dicts);
    const changes: string[] = [];
    host.onLocaleChange((locale) => changes.push(locale));

    expect(host.getLocalePreference()).toBe("auto");
    expect(host.getLocale()).toBe("zh-CN");
    expect(t("greeting", { name: "T3" })).toBe("你好 T3");

    fakeDoc.documentElement.lang = "ja-JP";
    host.syncLocaleFromHost();
    expect(host.getLocale()).toBe("ja-JP");
    expect(t("greeting", { name: "T3" })).toBe("こんにちは T3");
    expect(changes).toEqual(["ja-JP"]);

    host.setLocalePreference("zh-TW");
    expect(host.getLocale()).toBe("zh-TW");
    expect(t("greeting", { name: "T3" })).toBe("哈囉 T3");

    fakeDoc.documentElement.lang = "en-US";
    host.syncLocaleFromHost();
    expect(host.getLocale()).toBe("zh-TW");
    expect(host.getDetectedLocale()).toBe("en-US");

    host.setLocalePreference("auto");
    expect(host.getLocale()).toBe("en-US");
    expect(t("greeting", { name: "T3" })).toBe("Hello T3");
  });

  it("resolves BCP-47 locale variants cleanly", () => {
    const dicts = { en: {}, zh: {}, "zh-TW": {}, ja: {}, ko: {} };
    expect(resolveDictionaryLocale("zh-Hans-CN", dicts)).toBe("zh");
    expect(resolveDictionaryLocale("zh-Hant-HK", dicts)).toBe("zh-TW");
    expect(resolveDictionaryLocale("zh-TW", dicts)).toBe("zh-TW");
    expect(resolveDictionaryLocale("ja-JP", dicts)).toBe("ja");
    expect(resolveDictionaryLocale("ko-KR", dicts)).toBe("ko");
    expect(resolveDictionaryLocale("fr-FR", dicts)).toBe("en");
  });

  it("manages HUD tabs and pill segments and auto-cleans them on plugin disable", () => {
    const storage = makeMemoryStorage();
    const host = createPluginHost({ storage, windowObj: null, documentObj: null });
    const hudEvents: string[] = [];
    host.subscribeHud((reason) => hudEvents.push(reason));

    host.registerPlugin({
      id: "alpha",
      name: "Alpha",
      setup(ctx) {
        ctx.registerHudTab({ id: "tab-b", order: 20, label: "B" });
        ctx.registerPillSegment({ id: "pill-b", order: 20, render: () => "B" });
      },
    });

    host.registerPlugin({
      id: "beta",
      name: "Beta",
      setup(ctx) {
        ctx.registerHudTab({ id: "tab-a", order: 10, label: "A" });
        ctx.registerPillSegment({ id: "pill-a", order: 10, render: () => "A" });
      },
    });

    expect(host.listHudTabs().map((t) => t.id)).toEqual(["tab-a", "tab-b"]);
    expect(host.listPillSegments().map((s) => s.id)).toEqual(["pill-a", "pill-b"]);

    host.requestHudRender();
    expect(hudEvents).toContain("render");

    host.setEnabled("beta", false);
    expect(host.listHudTabs().map((t) => t.id)).toEqual(["tab-b"]);
    expect(host.listPillSegments().map((s) => s.id)).toEqual(["pill-b"]);

    host.setEnabled("beta", true);
    expect(host.listHudTabs().map((t) => t.id)).toEqual(["tab-a", "tab-b"]);
  });

  it("persists HUD display mode (thread-details/model-inline), migrates legacy modes, and notifies listeners", () => {
    const storage = makeMemoryStorage();
    const host = createPluginHost({ storage, windowObj: null, documentObj: null });
    const modes: string[] = [];
    const hudReasons: string[] = [];
    host.onHudModeChange((mode) => modes.push(mode));
    host.subscribeHud((reason) => hudReasons.push(reason));

    expect(host.getHudMode()).toBe("thread-details");

    host.setHudMode("floating");
    host.setHudMode("sidebar");
    expect(host.getHudMode()).toBe("thread-details");
    expect(modes).toEqual([]);

    host.setHudMode("model-inline");
    expect(host.getHudMode()).toBe("model-inline");
    expect(modes).toEqual(["model-inline"]);
    expect(hudReasons).toContain("mode");

    const host2 = createPluginHost({ storage, windowObj: null, documentObj: null });
    expect(host2.getHudMode()).toBe("model-inline");

    storage.setItem("t3code-plugin:hud:mode:v1", "sidebar");
    const host3 = createPluginHost({ storage, windowObj: null, documentObj: null });
    expect(host3.getHudMode()).toBe("thread-details");
  });

  it("pre-parses relevant inbound frames once and skips parsing irrelevant noise frames", () => {
    const storage = makeMemoryStorage();
    const host = createPluginHost({ storage, windowObj: null, documentObj: null });
    const received: Array<{ raw: string; parsed: unknown }> = [];

    host.registerPlugin({
      id: "inspector",
      name: "Inspector",
      setup(ctx) {
        ctx.onRpcInbound((raw, parsed) => received.push({ raw, parsed }));
      },
    });

    host.emitInbound(
      '{"_tag":"Chunk","requestId":"term-1","values":[{"kind":"terminal-output","data":"hello"}]}',
    );
    expect(received).toHaveLength(1);
    expect(received[0].parsed).toBeNull();

    host.emitInbound(
      '{"_tag":"Chunk","requestId":"req-1","values":[{"kind":"text-delta","chunk":"hi"}]}',
    );
    expect(received).toHaveLength(2);
    expect(Array.isArray(received[1].parsed)).toBe(true);

    host.emitInbound(
      '{"_tag":"Chunk","requestId":"req-1","values":[{"kind":"event","sequence":2,"event":{"type":"provider-thread.updated","payload":{"id":"pt-1","contextUsage":{"usedTokens":1200,"maxTokens":100000}}}}]}',
    );
    expect(received).toHaveLength(3);
    expect(Array.isArray(received[2].parsed)).toBe(true);
  });

  it("locks activeThreadId to the URL main thread so side-chat subscribeThread does not hijack it", () => {
    const mainId = "11111111-1111-4111-8111-111111111111";
    const sideId = "22222222-2222-4222-8222-222222222222";
    const storage = makeMemoryStorage();
    const fakeWin = {
      location: { protocol: "t3code:", pathname: `/threads/${mainId}` },
      history: { pushState() {}, replaceState() {} },
      addEventListener() {},
    };
    const host = createPluginHost({ storage, windowObj: fakeWin, documentObj: null });
    host.syncActiveThreadFromLocation();

    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        id: "1",
        tag: "orchestration.subscribeThread",
        payload: { threadId: mainId },
      }),
    );
    expect(host.getActiveThreadId()).toBe(mainId);

    host.emitOutbound(
      JSON.stringify({
        _tag: "Request",
        id: "2",
        tag: "orchestration.subscribeThread",
        payload: { threadId: sideId },
      }),
    );
    expect(host.getActiveThreadId()).toBe(mainId);
  });

  it("persists showTurnStats, defaults to true on absent/unrecognized values, notifies listeners, and auto-cleans plugin subscriptions", () => {
    const storage = makeMemoryStorage();
    const host = createPluginHost({ storage, windowObj: null, documentObj: null });
    const seen: boolean[] = [];
    const hudReasons: string[] = [];
    const unsub = host.onShowTurnStatsChange((enabled) => seen.push(enabled));
    host.subscribeHud((reason) => hudReasons.push(reason));

    expect(host.getShowTurnStats()).toBe(true);

    // Setting same value is a no-op
    expect(host.setShowTurnStats(true)).toBe(true);
    expect(seen).toEqual([]);
    expect(hudReasons).toEqual([]);
    expect(storage.getItem("t3code-plugin:turn-stats:v1")).toBeNull();

    // Toggling off persists and notifies
    expect(host.setShowTurnStats(false)).toBe(false);
    expect(host.getShowTurnStats()).toBe(false);
    expect(storage.getItem("t3code-plugin:turn-stats:v1")).toBe("false");
    expect(seen).toEqual([false]);
    expect(hudReasons).toEqual(["turn-stats"]);

    // Fresh host restores persisted false
    const host2 = createPluginHost({ storage, windowObj: null, documentObj: null });
    expect(host2.getShowTurnStats()).toBe(false);

    // "0" also disables; unrecognized values default to true
    storage.setItem("t3code-plugin:turn-stats:v1", "0");
    expect(
      createPluginHost({ storage, windowObj: null, documentObj: null }).getShowTurnStats(),
    ).toBe(false);

    storage.setItem("t3code-plugin:turn-stats:v1", "1");
    expect(
      createPluginHost({ storage, windowObj: null, documentObj: null }).getShowTurnStats(),
    ).toBe(true);

    storage.setItem("t3code-plugin:turn-stats:v1", "unexpected");
    expect(
      createPluginHost({ storage, windowObj: null, documentObj: null }).getShowTurnStats(),
    ).toBe(true);

    // Unsubscribe stops direct notifications
    unsub();
    expect(host.setShowTurnStats(true)).toBe(true);
    expect(seen).toEqual([false]);
    expect(hudReasons).toEqual(["turn-stats", "turn-stats"]);

    // Plugin subscription is auto-cleaned when plugin is disabled
    const pluginSeen: boolean[] = [];
    host.registerPlugin({
      id: "turn-stats-watcher",
      name: "Turn Stats Watcher",
      setup(ctx) {
        ctx.onShowTurnStatsChange((enabled) => pluginSeen.push(enabled));
      },
    });

    host.setShowTurnStats(false);
    expect(pluginSeen).toEqual([false]);

    host.setEnabled("turn-stats-watcher", false);
    host.setShowTurnStats(true);
    expect(pluginSeen).toEqual([false]);

    host.setEnabled("turn-stats-watcher", true);
    host.setShowTurnStats(false);
    expect(pluginSeen).toEqual([false, false]);
  });
});
