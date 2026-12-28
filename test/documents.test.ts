import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { columnName, officeParts, parseDelimited, readDocument } from "../src/core/documents.ts";

const doc = (name: string, bytes: string | Uint8Array) =>
  new File([typeof bytes === "string" ? bytes : Uint8Array.from(bytes)], name);
const archive = (entries: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(entries).map(([key, text]) => [key, strToU8(text)])));

afterEach(() => vi.unstubAllGlobals());

describe("offline document preview", () => {
  it("keeps escaped quotes, multiline cells, empty columns, and formulas as text", () => {
    const source = '\ufeffA,B,C\r\n"x,y","a""b\r\nc",\n,=1+2,\r';
    expect(parseDelimited(source, ",")).toEqual({
      name: "",
      columns: 3,
      rows: [
        { number: 1, cells: ["A", "B", "C"] },
        { number: 2, cells: ["x,y", 'a"b\r\nc', ""] },
        { number: 3, cells: ["", "=1+2", ""] },
      ],
    });
    expect(parseDelimited("", ",").rows).toEqual([]);
    expect(parseDelimited("a,", ",").rows[0].cells).toEqual(["a", ""]);
    expect([0, 25, 26, 255].map(columnName)).toEqual(["A", "Z", "AA", "IV"]);
  });

  it("accepts UTF-16 TSV from Excel and preserves tabs inside quoted cells", async () => {
    const bytes = Buffer.from('\ufeff姓名\t"one\ttwo"', "utf16le");
    const result = await readDocument(doc("表.TSV", bytes));
    expect(result).toMatchObject({
      kind: "table",
      sheets: [{ rows: [{ cells: ["姓名", "one\ttwo"] }] }],
    });
  });

  it("keeps markup literal in plain text and indexes Markdown headings", async () => {
    const file = doc("readme.md", "## Quick start\r\n\n<script>test()</script>\n");
    expect(await readDocument(file)).toEqual({
      kind: "text",
      blocks: [
        { level: 2, text: "Quick start" },
        { level: 0, text: "" },
        { level: 0, text: "<script>test()</script>" },
      ],
    });
  });

  it("rejects unsupported, corrupt, and oversized files before rendering", async () => {
    for (const [name, data, code] of [
      ["a.pdf", "bytes", "unsupported"],
      ["a.txt", "a\0b", "invalid"],
      ["a.txt", new Uint8Array([255]), "invalid"],
      ["a.csv", '"abc', "invalid"],
      ["a.csv", '"abc"garbage', "invalid"],
      ["a.csv", ",".repeat(256), "limit"],
      ["a.csv", "\n".repeat(30_001), "limit"],
      ["a.docx", "not a zip", "invalid"],
    ] as const) {
      await expect(readDocument(doc(name, data))).rejects.toMatchObject({ code });
    }
    const arrayBuffer = vi.fn();
    await expect(
      readDocument({ size: 8 * 1024 * 1024 + 1, arrayBuffer } as unknown as File),
    ).rejects.toMatchObject({ code: "large" });
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("inflates only the relevant XML parts and refuses truncated archives", async () => {
    const xml =
      "<document>" + Array.from({ length: 9000 }, (_, n) => `段落 ${n}`).join(" ") + "</document>";
    const bytes = archive({
      "word/document.xml": xml,
      "word/media/payload": "unused",
      "xl/workbook.xml": "unused",
      "../word/styles.xml": "ignored",
    });
    expect(officeParts(bytes, ".docx")).toEqual(new Map([["word/document.xml", xml]]));
    await expect(readDocument(doc("bad.docx", bytes.slice(0, -10)))).rejects.toMatchObject({
      code: "invalid",
    });
  });

  it("limits actual streamed output even with a forged uncompressed size", async () => {
    const bytes = archive({ "word/document.xml": "X".repeat(8 * 1024 * 1024 + 1) });
    new DataView(bytes.buffer, bytes.byteOffset).setUint32(22, 1, true);
    await expect(readDocument(doc("large.docx", bytes))).rejects.toMatchObject({ code: "limit" });
  });

  it("rejects DTDs and stylesheet instructions before XML parsing", async () => {
    const parse = vi.fn();
    vi.stubGlobal(
      "DOMParser",
      class {
        parseFromString = parse;
      },
    );
    for (const xml of [
      '<!DOCTYPE x SYSTEM "https://invalid.test/">',
      '<?xml-stylesheet href="https://invalid.test/"?>',
    ]) {
      await expect(
        readDocument(doc("bad.docx", archive({ "word/document.xml": xml }))),
      ).rejects.toMatchObject({ code: "invalid" });
    }
    expect(parse).not.toHaveBeenCalled();
  });
});

// Node has no DOM. Supply only the DOM properties used for text extraction,
// keeping actual file decoding, ZIP streaming, and relationship handling in scope.
function el(
  localName: string,
  attrs: Record<string, string> = {},
  ...items: (Element | string)[]
): Element {
  return {
    localName,
    nodeType: 1,
    attributes: Object.entries(attrs).map(([name, value]) => ({
      localName: name.split(":").pop(),
      value,
    })),
    getAttribute: (key: string) => attrs[key] ?? null,
    hasAttribute: (key: string) => Object.hasOwn(attrs, key),
    children: items.filter((item) => typeof item !== "string"),
    childNodes: items.map((item) =>
      typeof item === "string" ? { nodeType: 3, textContent: item } : item,
    ),
    textContent: items.map((item) => (typeof item === "string" ? item : item.textContent)).join(""),
  } as unknown as Element;
}
function office(name: string, roots: Record<string, Element>) {
  vi.stubGlobal(
    "DOMParser",
    class {
      parseFromString(path: string, type: string) {
        expect(type).toBe("application/xml");
        return { documentElement: roots[path], getElementsByTagNameNS: () => [] };
      }
    },
  );
  return doc(name, archive(Object.fromEntries(Object.keys(roots).map((key) => [key, key]))));
}

describe("document structure", () => {
  it("extracts headings, styled paragraphs, tabs and breaks, skipping field instructions", async () => {
    const file = office("a.docx", {
      "word/styles.xml": el(
        "styles",
        {},
        el("style", { "w:styleId": "custom" }, el("name", { "w:val": "heading 2" })),
      ),
      "word/document.xml": el(
        "document",
        {},
        el(
          "body",
          {},
          el(
            "p",
            {},
            el("pPr", {}, el("pStyle", { "w:val": "custom" })),
            el("r", {}, el("t", {}, "Overview")),
          ),
          el(
            "p",
            {},
            el(
              "r",
              {},
              el("t", {}, "A"),
              el("tab"),
              el("t", {}, "B"),
              el("br"),
              el("instrText", {}, "ignore"),
            ),
            el("hyperlink", {}, el("r", {}, el("t", {}, "label"))),
          ),
        ),
      ),
    });
    expect(await readDocument(file)).toEqual({
      kind: "text",
      blocks: [
        { text: "Overview", level: 2 },
        { text: "A\tB\nlabel", level: 0 },
      ],
    });
  });

  it("resolves workbook order, shared and inline strings, sparse references and cached formula results", async () => {
    const file = office("report.xlsx", {
      "xl/workbook.xml": el(
        "workbook",
        {},
        el(
          "sheets",
          {},
          el("sheet", { name: "Plan", "r:id": "b" }),
          el("sheet", { name: "Empty", "r:id": "a" }),
        ),
      ),
      "xl/_rels/workbook.xml.rels": el(
        "Relationships",
        {},
        el("Relationship", { Id: "a", Target: "worksheets/sheet1.xml" }),
        el("Relationship", { Id: "b", Target: "/xl/worksheets/sheet2.xml" }),
      ),
      "xl/sharedStrings.xml": el(
        "sst",
        {},
        el("si", {}, el("r", {}, el("t", {}, "Hello")), el("r", {}, el("t", {}, "!"))),
      ),
      "xl/worksheets/sheet1.xml": el("worksheet", {}, el("sheetData")),
      "xl/worksheets/sheet2.xml": el(
        "worksheet",
        {},
        el(
          "sheetData",
          {},
          el(
            "row",
            { r: "5" },
            el("c", { r: "A5", t: "s" }, el("v", {}, "0")),
            el("c", { r: "C5", t: "inlineStr" }, el("is", {}, el("t", {}, "item"))),
            el("c", { r: "AA5" }, el("f", {}, "1+2"), el("v", {}, "3")),
          ),
        ),
      ),
    });
    const preview = await readDocument(file);
    if (preview.kind !== "table") throw new Error("Expected table");
    expect(preview.sheets.map((s) => s.name)).toEqual(["Plan", "Empty"]);
    const sheet = preview.sheets[0];
    expect(sheet.columns).toBe(27);
    expect(sheet.rows[0].number).toBe(5);
    expect([0, 1, 2, 26].map((i) => sheet.rows[0].cells[i])).toEqual([
      "Hello!",
      undefined,
      "item",
      "3",
    ]);
  });

  it("refuses external worksheet relationships", async () => {
    const file = office("external.xlsx", {
      "xl/workbook.xml": el(
        "workbook",
        {},
        el("sheets", {}, el("sheet", { name: "A", "r:id": "x" })),
      ),
      "xl/_rels/workbook.xml.rels": el(
        "Relationships",
        {},
        el("Relationship", { Id: "x", TargetMode: "External", Target: "worksheets/a.xml" }),
      ),
      "xl/worksheets/a.xml": el("worksheet", {}, el("sheetData")),
    });
    await expect(readDocument(file)).rejects.toMatchObject({ code: "invalid" });
  });

  it("extracts only inert HTML text and heading levels from the detached template", async () => {
    const content = el(
      "fragment",
      {},
      el("script", {}, "ignore"),
      el("style", {}, "ignore"),
      el("h1", {}, "Intro"),
      el(
        "p",
        {},
        "See ",
        el("a", { href: "https://invalid.test" }, "label"),
        el("img", { src: "https://invalid.test" }),
      ),
      el("iframe", {}, "ignore"),
      el("div", { hidden: "" }, "ignore"),
    );
    const createElement = vi.fn(() => ({ content }));
    vi.stubGlobal("document", {
      implementation: { createHTMLDocument: () => ({ createElement }) },
    });
    const data = await readDocument(doc("a.html", "<h1>Intro</h1>"));
    expect(createElement).toHaveBeenCalledWith("template");
    expect(data).toEqual({
      kind: "text",
      blocks: [
        { text: "Intro", level: 1 },
        { text: "See label", level: 0 },
      ],
    });
  });
});
