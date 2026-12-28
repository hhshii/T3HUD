import { Unzip, UnzipInflate } from "fflate";

export const MAX_DOCUMENT_MIB = 8;
export const DOCUMENT_ACCEPT =
  ".csv,.tsv,.xlsx,.docx,.html,.htm,.txt,.md,.markdown,.log,.json,.xml,.yaml,.yml,text/*";
export type DocumentError = "large" | "invalid" | "unsupported" | "limit";
export class PreviewError extends Error {
  readonly code: DocumentError;
  constructor(code: DocumentError) {
    super(code);
    this.code = code;
  }
}

export type TextBlock = { text: string; level: number };
export type SheetRow = { number: number; cells: string[] };
export type Sheet = { name: string; columns: number; rows: SheetRow[] };
export type DocumentPreview =
  | { kind: "text"; blocks: TextBlock[] }
  | { kind: "table"; sheets: Sheet[] };

function checkLimit(exceeded: boolean) {
  if (exceeded) throw new PreviewError("limit");
}

// Count actual output too. One shared XLSX string can be referenced by many cells.
class PreviewBudget {
  private cells = 0;
  private rows = 0;
  private chars = 0;

  row() {
    checkLimit(++this.rows > 30_000);
  }

  cell(column: number, text: string) {
    this.chars += text.length;
    checkLimit(
      column >= 256 || ++this.cells > 120_000 || text.length > 65_536 || this.chars > 8_388_608,
    );
  }
}

export function parseDelimited(source: string, separator: "," | "\t"): Sheet {
  const sheet: Sheet = { name: "", columns: 0, rows: [] };
  const budget = new PreviewBudget();
  let cells: string[] = [];
  let start = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  let quoted = false;
  let closed = false;
  for (let i = start; i <= source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') i++;
        else {
          quoted = false;
          closed = true;
        }
      }
      continue;
    }
    if (i === start && char === '"') {
      quoted = true;
      continue;
    }
    if (i !== source.length && char !== separator && char !== "\n" && char !== "\r") {
      if (closed) throw new PreviewError("invalid");
      continue;
    }
    if (i === source.length && i === start && !cells.length) break;
    const text = closed
      ? source.slice(start + 1, i - 1).replaceAll('""', '"')
      : source.slice(start, i);
    budget.cell(cells.length, text);
    cells.push(text);
    if (char !== separator) {
      budget.row();
      sheet.columns = Math.max(sheet.columns, cells.length);
      sheet.rows.push({ number: sheet.rows.length + 1, cells });
      cells = [];
      if (char === "\r" && source[i + 1] === "\n") i++;
    }
    closed = false;
    start = i + 1;
  }
  if (quoted) throw new PreviewError("invalid");
  return sheet;
}

function addBlock(blocks: TextBlock[], text: string, level = 0) {
  checkLimit(blocks.length >= 30_000 || text.length > 262_144);
  blocks.push({ text, level });
}

function textPreview(blocks: TextBlock[]): DocumentPreview {
  // Each heading creates a navigation option, even on a different page.
  checkLimit(blocks.filter((block) => block.level).length > 2048);
  return { kind: "text", blocks };
}

function plainText(source: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  for (const [line] of source.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    if (!line) break;
    const text = line.replace(/[\r\n]+$/, "");
    const heading = /^ {0,3}(#{1,6})\s+(.+)$/.exec(text);
    addBlock(blocks, heading?.[2] ?? text, heading?.[1].length);
  }
  return blocks;
}

// Bound node creation before giving markup to a DOM parser.
function checkMarkup(source: string) {
  let tags = 0;
  for (let i = source.indexOf("<"); i !== -1; i = source.indexOf("<", i + 1)) {
    checkLimit(++tags > 250_000);
  }
}

function htmlText(source: string): TextBlock[] {
  checkMarkup(source);
  // A template has inert contents in a separate document. Unlike parsing into an
  // HTML page, even images and frames can't start loading. Never adopt its nodes.
  const template = document.implementation.createHTMLDocument("").createElement("template");
  template.innerHTML = source;
  const blocks: TextBlock[] = [];
  const skip =
    /^(head|title|script|style|template|noscript|iframe|object|embed|svg|math|audio|video|canvas|form|textarea|select|button)$/;
  const boundary =
    /^(p|li|div|main|section|article|header|footer|aside|nav|address|pre|blockquote|tr|ul|ol|table|hr|dl|dt|dd|figure|figcaption)$/;
  let buffer: string[] = [];
  function flush(level: number) {
    const text = buffer.join("").trim();
    if (text) addBlock(blocks, text, level);
    buffer = [];
  }
  function walk(parent: ParentNode, depth: number, level: number, pre: boolean) {
    checkLimit(depth > 128);
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) {
        const text = node.textContent ?? "";
        buffer.push(pre ? text : text.replace(/\s+/g, " "));
      } else if (node.nodeType === 1) {
        const element = node as Element;
        const tag = element.localName;
        if (skip.test(tag) || element.hasAttribute("hidden")) continue;
        const heading = /^h[1-6]$/.test(tag) ? Number(tag[1]) : 0;
        const split = heading || boundary.test(tag) || tag === "br";
        if (split) flush(level);
        walk(element, depth + 1, heading || level, pre || tag === "pre");
        if (tag === "td" || tag === "th") buffer.push("\t");
        if (split) flush(heading || level);
      }
    }
  }
  walk(template.content, 0, 0, false);
  flush(0);
  return blocks;
}

export function columnName(index: number): string {
  let result = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    result = String.fromCharCode(65 + ((n - 1) % 26)) + result;
  }
  return result;
}

export async function readDocument(file: File): Promise<DocumentPreview> {
  if (file.size > MAX_DOCUMENT_MIB * 1024 * 1024) throw new PreviewError("large");
  const ext = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
  if (ext && !DOCUMENT_ACCEPT.split(",").includes(ext) && !file.type.startsWith("text/")) {
    throw new PreviewError("unsupported");
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (ext === ".docx" || ext === ".xlsx") return readOffice(bytes, ext);
    const utf16 =
      bytes[0] === 255 && bytes[1] === 254
        ? "utf-16le"
        : bytes[0] === 254 && bytes[1] === 255
          ? "utf-16be"
          : "utf-8";
    const source = new TextDecoder(utf16, { fatal: true }).decode(bytes);
    if (source.includes("\0")) throw new PreviewError("invalid");
    if (ext === ".csv" || ext === ".tsv") {
      return { kind: "table", sheets: [parseDelimited(source, ext === ".csv" ? "," : "\t")] };
    }
    return textPreview(ext === ".html" || ext === ".htm" ? htmlText(source) : plainText(source));
  } catch (error) {
    if (error instanceof PreviewError) throw error;
    throw new PreviewError("invalid");
  }
}

// Only Office XML used by the text preview is decoded. Never follow relationships
// outside this map. A bounded input chunk limits allocations within one inflate call.
export function officeParts(bytes: Uint8Array, ext: ".docx" | ".xlsx") {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || view.getUint32(0, true) !== 0x04034b50)
    throw new PreviewError("invalid");
  let end = bytes.length - 22;
  while (end > 0 && end >= bytes.length - 65557 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end <= 0 || end < bytes.length - 65557) throw new PreviewError("invalid");
  const count = view.getUint16(end + 10, true);
  const directory = view.getUint32(end + 16, true);
  checkLimit(count > 2048);
  if (
    directory + view.getUint32(end + 12, true) !== end ||
    view.getUint32(directory, true) !== 0x02014b50
  ) {
    throw new PreviewError("invalid");
  }
  const required =
    ext === ".docx"
      ? /^word\/(document|styles)\.xml$/
      : /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/;
  const parts = new Map<string, string>();
  let total = 0;
  let entries = 0;
  let pending = 0;
  const unzip = new Unzip((file) => {
    if (++entries > count) throw new PreviewError("invalid");
    if (!required.test(file.name)) return;
    if (parts.has(file.name)) throw new PreviewError("invalid");
    checkLimit(parts.size >= 67 || (file.originalSize ?? 0) > 8 * 1024 * 1024);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const chunks: string[] = [];
    let size = 0;
    pending++;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      total += chunk.length;
      size += chunk.length;
      checkLimit(size > 8 * 1024 * 1024 || total > 16 * 1024 * 1024);
      chunks.push(decoder.decode(chunk, { stream: !final }));
      if (final) {
        if (file.originalSize !== undefined && size !== file.originalSize)
          throw new PreviewError("invalid");
        parts.set(file.name, chunks.join(""));
        pending--;
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  // Include the directory signature for archives that use data descriptors.
  const stop = directory + 5;
  for (let i = 0; i < stop; i += 4096) {
    unzip.push(bytes.subarray(i, Math.min(i + 4096, stop)), i + 4096 >= stop);
  }
  if (entries !== count || pending) throw new PreviewError("invalid");
  return parts;
}

function xml(parts: Map<string, string>, path: string, root: string): Element {
  const source = parts.get(path);
  if (!source || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source))
    throw new PreviewError("invalid");
  checkMarkup(source);
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (
    doc.documentElement.localName !== root ||
    doc.getElementsByTagNameNS("*", "parsererror").length
  ) {
    throw new PreviewError("invalid");
  }
  return doc.documentElement;
}

// Match local names so both strict and transitional Office namespaces work.
function children(parent: Element | undefined, name: string) {
  return parent ? Array.from(parent.children).filter((e) => e.localName === name) : [];
}
function child(parent: Element | undefined, name: string) {
  return children(parent, name)[0];
}
function attr(node: Element | undefined, name: string) {
  return node ? (Array.from(node.attributes).find((a) => a.localName === name)?.value ?? "") : "";
}

function headingLevel(name: string, properties: Element | undefined) {
  const outline = attr(child(properties, "outlineLvl"), "val");
  if (outline) return /^[0-8]$/.test(outline) ? Number(outline) + 1 : 0;
  if (/^title$/i.test(name)) return 1;
  return Number(/^(?:heading|标题|標題|見出し|제목)\s*([1-9])$/i.exec(name)?.[1] ?? 0);
}

function wordText(parts: Map<string, string>): TextBlock[] {
  const body = child(xml(parts, "word/document.xml", "document"), "body");
  if (!body) throw new PreviewError("invalid");
  const styles = new Map<string, number>();
  if (parts.has("word/styles.xml")) {
    for (const style of children(xml(parts, "word/styles.xml", "styles"), "style")) {
      const level = headingLevel(attr(child(style, "name"), "val"), child(style, "pPr"));
      if (level) styles.set(attr(style, "styleId"), level);
    }
  }
  const blocks: TextBlock[] = [];
  function visit(node: Element, depth: number, runs?: string[]) {
    checkLimit(depth > 128);
    const tag = node.localName;
    if (tag === "p" && !runs) {
      const props = child(node, "pPr");
      const style = attr(child(props, "pStyle"), "val");
      const level = headingLevel(style, props) || styles.get(style) || 0;
      const text: string[] = [];
      for (const run of node.children) visit(run, depth + 1, text);
      if (text.length) addBlock(blocks, text.join(""), level);
    } else if (tag === "t") runs?.push(node.textContent ?? "");
    else if (tag === "tab") runs?.push("\t");
    else if (tag === "br" || tag === "cr") runs?.push("\n");
    else if (!/^(del|moveFrom|pPr|rPr|drawing|object|pict|instrText|fldData)$/.test(tag)) {
      for (const nested of node.children) visit(nested, depth + 1, runs);
    }
  }
  visit(body, 0);
  return blocks;
}

function richText(node?: Element) {
  if (!node) return "";
  return Array.from(node.children, (e) => {
    if (e.localName === "t") return e.textContent;
    return e.localName === "r" ? child(e, "t")?.textContent : "";
  }).join("");
}

function cellText(cell: Element, shared: string[]) {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") return richText(child(cell, "is"));
  const value = child(cell, "v")?.textContent;
  if (value == null) {
    const formula = child(cell, "f")?.textContent;
    return formula ? `=${formula}` : "";
  }
  if (type === "s") {
    if (!/^\d+$/.test(value) || shared[Number(value)] === undefined)
      throw new PreviewError("invalid");
    return shared[Number(value)];
  }
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  return value;
}

function worksheet(root: Element, name: string, shared: string[], budget: PreviewBudget): Sheet {
  const data = child(root, "sheetData");
  if (!data) throw new PreviewError("invalid");
  const sheet: Sheet = { name, columns: 0, rows: [] };
  let number = 0;
  for (const row of children(data, "row")) {
    budget.row();
    const next = Number(row.getAttribute("r") ?? number + 1);
    if (!Number.isInteger(next) || next <= number || next > 1_048_576)
      throw new PreviewError("invalid");
    number = next;
    const cells: string[] = [];
    for (const cell of children(row, "c")) {
      const ref = cell.getAttribute("r");
      let index = cells.length;
      if (ref) {
        const match = /^([A-Z]{1,3})(\d+)$/.exec(ref);
        if (!match || Number(match[2]) !== number) throw new PreviewError("invalid");
        index = -1;
        for (const letter of match[1]) index = (index + 1) * 26 + letter.charCodeAt(0) - 65;
        if (index < cells.length) throw new PreviewError("invalid");
      }
      const text = cellText(cell, shared);
      budget.cell(index, text);
      cells[index] = text;
    }
    sheet.columns = Math.max(sheet.columns, cells.length);
    sheet.rows.push({ number, cells });
  }
  return sheet;
}

function workbook(parts: Map<string, string>): Sheet[] {
  const book = xml(parts, "xl/workbook.xml", "workbook");
  const rels = xml(parts, "xl/_rels/workbook.xml.rels", "Relationships");
  const targets = new Map<string, string>();
  for (const rel of children(rels, "Relationship")) {
    const target = rel.getAttribute("Target") ?? "";
    const id = rel.getAttribute("Id");
    if (
      !id ||
      rel.getAttribute("TargetMode") === "External" ||
      !/^(?:\/xl\/|\.\/)?worksheets\/[^/\\]+\.xml$/.test(target)
    )
      continue;
    targets.set(id, target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, ""));
  }
  const shared = parts.has("xl/sharedStrings.xml")
    ? children(xml(parts, "xl/sharedStrings.xml", "sst"), "si").map(richText)
    : [];
  const sheets: Sheet[] = [];
  const seen = new Set<string>();
  const budget = new PreviewBudget();
  for (const entry of children(child(book, "sheets"), "sheet")) {
    const path = targets.get(attr(entry, "id"));
    const name = entry.getAttribute("name");
    if (!path || !name || seen.has(path)) throw new PreviewError("invalid");
    seen.add(path);
    checkLimit(seen.size > 64 || name.length > 255);
    sheets.push(worksheet(xml(parts, path, "worksheet"), name, shared, budget));
  }
  if (!sheets.length) throw new PreviewError("invalid");
  return sheets;
}

function readOffice(bytes: Uint8Array, ext: ".docx" | ".xlsx"): DocumentPreview {
  const parts = officeParts(bytes, ext);
  return ext === ".docx"
    ? textPreview(wordText(parts))
    : { kind: "table", sheets: workbook(parts) };
}
