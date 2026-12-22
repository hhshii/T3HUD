import { describe, expect, it } from "vite-plus/test";
import { formatShortId, parseThreadIdAttr } from "../src/ui/SessionContextMenu.tsx";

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
});
