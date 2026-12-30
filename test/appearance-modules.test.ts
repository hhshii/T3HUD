import { describe, expect, it, vi } from "vite-plus/test";
import * as native from "../src/core/native-modules.ts";
import { codeLineCount } from "../src/ui/reading.ts";
import { selectedModelSlug } from "../src/ui/model-picker.ts";
import { indexModels, modelFeatures } from "../src/ui/model-details.ts";
import { taskProgress } from "../src/ui/progress-orb.ts";
import {
  createThreadAppearanceSource,
  currentItemType,
  observeCurrentItem,
  threadAppearance,
} from "../src/ui/thread-appearance.ts";
import { classifySidebarThread } from "../src/ui/sidebar-enhancer.ts";

describe("model picker", () => {
  it("uses only unambiguous entries from the current environment", () => {
    const model = { name: "Sol", slug: "local:sol" };
    const provider = { displayName: "Local", models: [model] };
    const catalog = new Map([["a", [provider]]]);
    const key = JSON.stringify(["Local", "Sol"]);
    expect(indexModels(catalog).get(key)).toBe(model);
    catalog.set("b", [{ ...provider, models: [model, { ...model, slug: "other" }] }]);
    expect(indexModels(catalog).size).toBe(0);
    expect(indexModels(catalog, "a").get(key)).toBe(model);
    expect(indexModels(catalog, "b").get(key)).toBeNull();
    expect(indexModels(catalog, "missing").size).toBe(0);
  });
  it("derives effort, fast mode and window options from declared capabilities", () => {
    const features = (...optionDescriptors: unknown[]) =>
      modelFeatures({ capabilities: { optionDescriptors } });
    expect(
      features(
        { id: "effort", options: [{ id: "low" }, { id: "high" }] },
        { id: "contextWindow", options: [{ label: "200k" }, { label: "1M" }] },
        { id: "fastMode", type: "boolean" },
      ),
    ).toEqual({ levels: 2, windows: "200k / 1M", fast: true });
    expect(features({ id: "serviceTier", options: [{ id: "priority" }] }).fast).toBe(true);
    expect(features({ id: "serviceTier", options: [{ id: "default" }] }, {}, null)).toEqual({
      levels: 0,
      windows: "",
      fast: false,
    });
  });
  it("uses the length of the provider ID when locating an exact native model", () => {
    expect(selectedModelSlug("model:5:codexgpt-6")).toBe("gpt-6");
    expect(selectedModelSlug("model:6:acp:01local:a/b")).toBe("local:a/b");
    for (const key of [
      "legacy-models:5:codex",
      "sub-provider:5:codexmain",
      "model::id",
      "model:0:slug",
      "model:50:id",
      "model:2:ab",
      "",
    ]) {
      expect(selectedModelSlug(key)).toBe("");
    }
  });
});

describe("thread appearance", () => {
  it("scopes the same thread id by environment and ignores late shell updates when disabled", async () => {
    const atom = {};
    const row = { id: "thread:one", environmentId: "a", runtime: { status: "running" } };
    const rows = [row, { ...row, environmentId: "b", runtime: { status: "completed" } }];
    const stop = vi.fn();
    const subscribe = vi.fn((_atom: unknown, _read: () => void) => stop);
    const load = vi.spyOn(native, "loadNativeModules").mockResolvedValue({
      registry: { get: () => rows, subscribe },
      threads: { shells: { threadShellsAtom: {}, quietThreadShellsAtom: atom } },
      owner: {},
      bindings: {},
      providers: undefined,
      details: undefined,
    });
    const source = createThreadAppearanceSource();
    const change = vi.fn();
    const off = source.subscribe(change);
    try {
      source.setEnabled(true);
      source.setEnabled(false);
      source.setEnabled(true);
      await Promise.resolve();
      expect(subscribe).toHaveBeenCalledExactlyOnceWith(atom, expect.any(Function));
      expect(source.get("a:thread:one")?.running).toBe(true);
      expect(source.get("b:thread:one")?.running).toBe(false);
      const read = subscribe.mock.calls[0][1];
      rows[0] = { ...row };
      read();
      expect(change).toHaveBeenCalledOnce();
      source.setEnabled(false);
      read();
      expect(source.get("a:thread:one")).toBeUndefined();
      expect(stop).toHaveBeenCalledOnce();
    } finally {
      off();
      source.dispose();
      load.mockRestore();
    }
  });
  it("finds concurrent tools only within the current prompt and thread", () => {
    const active = { type: "web_search", status: "running", threadId: "t" };
    const ended = { type: "reasoning", status: "completed" };
    const final = { type: "assistant_message", phase: "final_answer", status: "completed" };
    expect(currentItemType([{ item: active }, ended], "t")).toBe("web_search");
    expect(currentItemType([active, { type: "tool_call", status: "waiting" }], "t")).toBe(
      "tool_call",
    );
    expect(currentItemType([active, final], "t")).toBeUndefined();
    expect(currentItemType([active, { type: "user_message" }, ended], "t")).toBeUndefined();
    expect(currentItemType([{ item: active, visibility: "inherited" }], "t")).toBeUndefined();
    expect(currentItemType([active], "elsewhere")).toBeUndefined();
    expect(currentItemType([null, { ...active, status: "interrupted" }], "t")).toBeUndefined();
  });
  it("updates once per type, clears on disconnect and releases subscriptions across navigation", async () => {
    const item = { type: "reasoning", status: "running" };
    const data = { thread: { id: "thread:one" }, turnItems: [], visibleTurnItems: [{ item }] };
    const state = { status: "live", data: { value: data } };
    const stop = vi.fn();
    const subscribe = vi.fn((_atom: unknown, _read: () => void) => stop);
    const stateAtom = vi.fn((ref: native.ThreadRef) => ref);
    const load = vi.spyOn(native, "loadNativeModules").mockResolvedValue({
      registry: { get: () => state, subscribe },
      details: { stateAtom },
      providers: undefined,
      threads: {},
      owner: {},
      bindings: {},
    });
    try {
      const change = vi.fn();
      expect(observeCurrentItem("desk:", change)).toBeUndefined();
      const cancel = observeCurrentItem("desk:thread:two", change);
      cancel?.();
      const dispose = observeCurrentItem("desk:thread:one", change);
      await Promise.resolve();
      expect(stateAtom).toHaveBeenCalledExactlyOnceWith({
        environmentId: "desk",
        threadId: "thread:one",
      });
      expect(subscribe).toHaveBeenCalledOnce();
      const read = subscribe.mock.calls[0][1];
      for (let i = 0; i < 250; i++) read();
      item.type = "file_search";
      read();
      state.status = "offline";
      read();
      state.status = "live";
      data.thread.id = "thread:two";
      read();
      data.thread.id = "thread:one";
      read();
      dispose?.();
      dispose?.();
      item.type = "command";
      read();
      expect(stop).toHaveBeenCalledOnce();
      expect(change.mock.calls.flat()).toEqual([
        "reasoning",
        "file_search",
        undefined,
        "file_search",
      ]);
    } finally {
      load.mockRestore();
    }
  });
  it("shares working, waiting and project information even with no sidebar icon", () => {
    const row = threadAppearance({
      projectId: "p",
      createdAt: "2026-12-29T01:00:00Z",
      pinnedAt: 1,
      runtime: { status: "running" },
      pendingSubagentRequest: "approval",
    });
    expect(row).toMatchObject({
      project: "p",
      running: true,
      waiting: true,
      pinned: true,
      createdAt: Date.parse("2026-12-29T01:00:00Z"),
    });
    const item = { getAttribute: () => "active", querySelector: () => null } as unknown as Element;
    expect(classifySidebarThread(item, row)).toMatchObject({
      isPinned: true,
      isWaiting: true,
      isRunning: true,
      isAttention: true,
    });
    expect(threadAppearance({ hasPendingUserInput: true }).waiting).toBe(true);
    expect(threadAppearance({ remoteWorking: true }).running).toBe(true);
  });
  it("includes work holding completion but ignores detached commands and old icon state", () => {
    const idle = { runtime: { status: "idle" } };
    const active = (task: object) =>
      threadAppearance({ ...idle, pendingBackgroundTasks: [task] }).running;
    expect(active({ kind: "background_task" })).toBe(true);
    expect(active({ kind: "command", awaited: true })).toBe(true);
    expect(active({ kind: "command", awaited: false })).toBe(false);
    expect(active({ kind: "monitor" })).toBe(false);
    expect(
      threadAppearance({
        runtime: { status: "completed" },
        pendingBackgroundTasks: [{ kind: "subagent" }],
      }).running,
    ).toBe(false);
    const stale = {
      getAttribute: () => "working",
      querySelector: (selector: string) => (selector.includes("circle-dashed") ? {} : null),
    } as unknown as Element;
    expect(classifySidebarThread(stale, threadAppearance(idle)).isRunning).toBe(false);
  });
  it("accepts progress only from a valid native task count", () => {
    expect(taskProgress(" 2 / 4 ")).toEqual({ completedSteps: 2, totalSteps: 4 });
    expect(taskProgress("0/12")).toEqual({ completedSteps: 0, totalSteps: 12 });
    for (const label of [
      null,
      "0/0",
      "1/0",
      "4/3",
      "1/4 tools",
      "3",
      "-1/6",
      "0/999999999999999999",
    ]) {
      expect(taskProgress(label)).toEqual({ completedSteps: 0, totalSteps: 0 });
    }
  });
});

describe("code block controls", () => {
  it("keeps the header count consistent across plain and highlighted code", () => {
    const plain = (textContent: string) => codeLineCount({ textContent } as Element);
    expect(plain("a\nb\n")).toBe(2);
    expect(plain("a\n\nb")).toBe(3);
    expect(plain("")).toBe(0);
    const highlighted = {
      firstElementChild: { classList: { contains: (s: string) => s === "line" } },
      childElementCount: 4,
      lastElementChild: { textContent: "" },
    };
    expect(codeLineCount(highlighted as unknown as Element)).toBe(3);
    highlighted.lastElementChild.textContent = "end";
    expect(codeLineCount(highlighted as unknown as Element)).toBe(4);
  });
});
