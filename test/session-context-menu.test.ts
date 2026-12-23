import { describe, expect, it } from "vite-plus/test";
import {
  formatShortId,
  isEditableContextTarget,
  parseThreadIdAttr,
  resolveSurfaceThreadId,
} from "../src/ui/SessionContextMenu.tsx";

function fakeEl(map: Record<string, string | null>): Element {
  return {
    closest(sel: string) {
      for (const part of sel.split(",").map((s) => s.trim())) {
        if (Object.hasOwn(map, part)) {
          const val = map[part];
          return {
            getAttribute: () => val,
          } as unknown as Element;
        }
      }
      return null;
    },
  } as unknown as Element;
}

describe("SessionContextMenu helpers", () => {
  it("extracts thread IDs from sidebar data-thread-item and details focus keys", () => {
    const uuid = "52731325-0ca9-4bb1-80da-39f7afc0072b";
    expect(parseThreadIdAttr(`local:${uuid}`)).toBe(uuid);
    expect(parseThreadIdAttr(`env:remote-1:${uuid}`)).toBe(uuid);
    expect(parseThreadIdAttr(uuid)).toBe(uuid);
    expect(parseThreadIdAttr("env-local:custom-thread-42")).toBe("custom-thread-42");
    expect(parseThreadIdAttr("  plain-id  ")).toBe("plain-id");
    expect(parseThreadIdAttr("")).toBeNull();
    expect(parseThreadIdAttr(null)).toBeNull();
  });

  it("formats compact ID previews for context menu details and copy toasts", () => {
    expect(formatShortId("52731325-0ca9-4bb1-80da-39f7afc0072b")).toBe("52731325…");
    expect(formatShortId("short-123")).toBe("short-123");
    expect(formatShortId("123456789012")).toBe("123456789012");
    expect(formatShortId("1234567890123")).toBe("12345678…");
    expect(formatShortId("")).toBe("");
    expect(formatShortId(null)).toBe("");
  });

  it("resolves side-chat, details focus key, and main-chat fallback thread IDs", () => {
    const mainId = "11111111-1111-4111-8111-111111111111";
    const sideId = "22222222-2222-4222-8222-222222222222";

    // Side chat pane takes precedence over main thread fallback
    expect(resolveSurfaceThreadId(fakeEl({ "[data-side-chat-pane]": sideId }), mainId)).toBe(
      sideId,
    );
    // Details panel focus key resolves cleanly
    expect(
      resolveSurfaceThreadId(
        fakeEl({ "[data-workspace-focus-key]": `details:local:${sideId}` }),
        mainId,
      ),
    ).toBe(sideId);
    // Main chat canvas falls back to active main thread
    expect(resolveSurfaceThreadId(fakeEl({}), mainId)).toBe(mainId);
    expect(resolveSurfaceThreadId(fakeEl({ "[data-side-chat-pane]": "true" }), mainId)).toBe(
      mainId,
    );
  });

  it("skips composer and editable inputs so native paste/edit context menus remain intact", () => {
    expect(isEditableContextTarget(fakeEl({ textarea: "" }))).toBe(true);
    expect(isEditableContextTarget(fakeEl({ "[data-chat-composer-surface]": "true" }))).toBe(true);
    expect(isEditableContextTarget(fakeEl({ '[contenteditable="true"]': "" }))).toBe(true);
    expect(isEditableContextTarget(fakeEl({}))).toBe(false);
    expect(isEditableContextTarget(null)).toBe(false);
  });
});
