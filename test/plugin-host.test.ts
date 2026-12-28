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
});
