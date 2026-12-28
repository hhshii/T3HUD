import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  columnName,
  DOCUMENT_ACCEPT,
  MAX_DOCUMENT_MIB,
  PreviewError,
  readDocument,
  type DocumentError,
  type DocumentPreview,
  type Sheet,
  type TextBlock,
} from "../core/documents.ts";
import type { TranslatorFn } from "../core/types.ts";
import type { Hud } from "./App.tsx";
import { translations } from "./i18n.ts";
import "./documents.css";

const labels = {
  title: "Document preview|文档预览|文件預覽|ドキュメントプレビュー|문서 미리 보기",
  open: "Choose file|选择文件|選擇檔案|ファイルを選択|파일 선택",
  close: "Close|关闭|關閉|閉じる|닫기",
  drop: "Drop a file here|将文件拖到这里|將檔案拖到這裡|ここにファイルをドロップ|여기에 파일을 놓으세요",
  local:
    "Local preview only. Nothing is uploaded or sent to chat.|仅在本地预览，文件不会上传或发送到聊天。|僅在本機預覽，檔案不會上傳或傳送到對話。|ローカルでのみ表示します。アップロードやチャットへの送信は行いません。|로컬에서만 표시하며 파일을 업로드하거나 채팅으로 보내지 않습니다.",
  text: "Text|文本|文字|テキスト|텍스트",
  reading: "Reading file…|正在读取文件…|正在讀取檔案…|読み込み中…|파일을 읽는 중…",
  large:
    "Choose a file up to {n} MiB.|请选择不超过 {n} MiB 的文件。|請選擇不超過 {n} MiB 的檔案。|{n} MiB 以下のファイルを選んでください。|{n} MiB 이하의 파일을 선택하세요.",
  limit:
    "Too much content to preview. Try a smaller section.|内容过多，无法预览。请截取一部分重试。|內容過多，無法預覽。請擷取部分內容再試。|内容が多すぎます。分割してお試しください。|내용이 너무 많습니다. 파일을 나눠서 다시 시도하세요.",
  invalid:
    "Couldn’t read this file. Check its format and encoding.|无法读取文件，请检查格式和编码。|無法讀取檔案，請檢查格式和編碼。|ファイルを読み込めません。形式と文字コードを確認してください。|파일을 읽을 수 없습니다. 형식과 인코딩을 확인하세요.",
  unsupported:
    "Unsupported file type.|暂不支持此文件类型。|不支援此檔案類型。|未対応のファイル形式です。|지원하지 않는 파일 형식입니다.",
  single:
    "Drop one local file at a time.|请一次拖入一个本地文件。|請一次拖入一個本機檔案。|ローカルファイルを 1 つずつドロップしてください。|로컬 파일을 한 번에 하나씩 놓으세요.",
  sheet: "Worksheet|工作表|工作表|シート|워크시트",
  heading: "Jump to heading|跳转到标题|跳至標題|見出しへ移動|제목으로 이동",
  searchTable:
    "Filter rows in this sheet|筛选当前表中的行|篩選目前工作表中的列|このシートの行を絞り込み|현재 시트의 행 필터링",
  searchText: "Filter paragraphs|筛选段落|篩選段落|段落を絞り込み|단락 필터링",
  rows: "{n} rows|{n} 行|{n} 列|{n} 行|{n}행",
  paragraphs: "{n} paragraphs|{n} 个段落|{n} 個段落|{n} 段落|단락 {n}개",
  empty:
    "No content to preview.|没有可预览的内容。|沒有可預覽的內容。|表示できる内容がありません。|미리 볼 내용이 없습니다.",
  none: "No matches.|没有匹配项。|沒有符合項目。|一致する項目はありません。|일치하는 항목이 없습니다.",
  prev: "Previous page|上一页|上一頁|前のページ|이전 페이지",
  next: "Next page|下一页|下一頁|次のページ|다음 페이지",
};
const messages = translations(labels);
type Translate = TranslatorFn<keyof typeof labels>;
type Issue = DocumentError | "single";
type OpenFile = { name: string; preview: DocumentPreview };

export function Documents({ host }: Pick<Hud, "host">) {
  const t = useMemo(() => host.createTranslator(messages), [host]);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<Issue>();
  const [opened, setOpened] = useState<OpenFile>();
  const [sheet, setSheet] = useState(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  async function open(files?: FileList | null) {
    const request = ++generation.current;
    setOpened(undefined);
    setIssue(undefined);
    setBusy(false);
    setSheet(0);
    if (!files) return;
    if (files.length !== 1) {
      setIssue("single");
      return;
    }
    const file = files[0];
    setBusy(true);
    try {
      const preview = await readDocument(file);
      if (request === generation.current) setOpened({ name: file.name, preview });
    } catch (error) {
      if (request === generation.current)
        setIssue(error instanceof PreviewError ? error.code : "invalid");
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  const preview = opened?.preview;
  return (
    <section
      class="t3p-docs"
      aria-label={t("title")}
      data-drag={dragging || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        ))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        void open(event.dataTransfer?.files);
      }}
    >
      <header>
        <strong dir="auto" title={opened?.name}>
          {opened?.name ?? t("title")}
        </strong>
        <input
          type="file"
          hidden
          ref={input}
          accept={DOCUMENT_ACCEPT}
          onChange={(event) => {
            const picker = event.currentTarget;
            if (picker.files?.length) void open(picker.files);
            picker.value = "";
          }}
        />
        <button type="button" onClick={() => input.current?.click()}>
          {t("open")}
        </button>
        {(opened || busy) && (
          <button type="button" onClick={() => void open()}>
            {t("close")}
          </button>
        )}
      </header>
      {issue && <p role="alert">{t(issue, { n: MAX_DOCUMENT_MIB })}</p>}
      {!opened && (
        <div class="t3p-docs-drop" role="status">
          <strong>{busy ? t("reading") : t("drop")}</strong>
          <span>
            CSV · TSV · XLSX · DOCX · HTML · {t("text")} · ≤ {MAX_DOCUMENT_MIB} MiB
          </span>
        </div>
      )}
      {preview && (
        <Preview
          key={sheet}
          t={t}
          content={preview.kind === "table" ? preview.sheets[sheet] : preview.blocks}
          sheetPicker={
            preview.kind === "table" &&
            preview.sheets.length > 1 && (
              <select
                aria-label={t("sheet")}
                value={sheet}
                onChange={(event) => setSheet(Number(event.currentTarget.value))}
              >
                {preview.sheets.map((item, i) => (
                  <option key={i} value={i}>
                    {item.name}
                  </option>
                ))}
              </select>
            )
          }
        />
      )}
      <small>{t("local")}</small>
    </section>
  );
}

function Preview({
  content,
  t,
  sheetPicker,
}: {
  content: Sheet | TextBlock[];
  t: Translate;
  sheetPicker: preact.ComponentChildren;
}) {
  const sheet = !Array.isArray(content) ? content : null;
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [target, jump] = useState<number | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const search = useMemo(() => {
    const literal = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return literal ? new RegExp(literal, "iu") : null;
  }, [query]);
  const pageSize = sheet ? Math.min(50, Math.floor(2048 / Math.max(1, sheet.columns))) : 60;
  const headings = useMemo(
    () =>
      !Array.isArray(content)
        ? []
        : content.flatMap((block, i) =>
            block.level ? [{ i, text: block.text.slice(0, 100), level: block.level }] : [],
          ),
    [content],
  );
  const rows = useMemo(() => {
    const items = Array.isArray(content) ? content : content.rows;
    if (!search) return items;
    return items.filter((row) =>
      "cells" in row ? row.cells.some((value) => search.test(value)) : search.test(row.text),
    );
  }, [content, search]);
  const pages = Math.ceil(rows.length / pageSize);
  const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
  const placeholder = t(sheet ? "searchTable" : "searchText");
  const columns = Array.from({ length: sheet?.columns ?? 0 }, (_, i) => columnName(i));
  useLayoutEffect(() => {
    const area = pane.current;
    if (!area) return;
    area.scrollTop =
      target === null ? 0 : ((area.children[target % pageSize] as HTMLElement)?.offsetTop ?? 0);
    area.scrollLeft = 0;
    const first = search && area.querySelector("mark");
    if (first) {
      const hit = first.getBoundingClientRect();
      const bounds = area.getBoundingClientRect();
      area.scrollTop = Math.max(0, hit.top - bounds.top - 48);
      area.scrollLeft = Math.max(0, hit.left - bounds.left - 80);
    }
  }, [page, search, target, pageSize]);
  // Highlight one hit per paragraph or cell, keeping the DOM bounded for repeated text.
  const highlight = (text: string) => {
    const hit = search?.exec(text);
    if (!hit) return text;
    return (
      <>
        {text.slice(0, hit.index)}
        <mark>{hit[0]}</mark>
        {text.slice(hit.index + hit[0].length)}
      </>
    );
  };
  const move = (index: number) => {
    jump(null);
    setPage(index);
  };
  return (
    <>
      <div class="t3p-docs-filter">
        {sheetPicker}
        {headings.length > 0 && (
          <select
            aria-label={t("heading")}
            value={target ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setQuery("");
              setPage(Math.floor(Number(value) / pageSize));
              jump(value === "" ? null : Number(value));
            }}
          >
            <option value="">{t("heading")}</option>
            {headings.map(({ i, text, level }) => (
              <option key={i} value={i}>
                {"\u00a0".repeat((level - 1) * 2)}
                {text}
              </option>
            ))}
          </select>
        )}
        <input
          type="search"
          maxLength={200}
          spellcheck={false}
          autoComplete="off"
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            move(0);
          }}
        />
      </div>
      {!visible.length ? (
        <p role="status">{t(search ? "none" : "empty")}</p>
      ) : (
        <div
          class="t3p-docs-pane"
          ref={pane}
          tabIndex={0}
          role="region"
          aria-label={sheet?.name || t("title")}
        >
          {sheet ? (
            <table>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  {columns.map((col) => (
                    <th key={col} scope="col">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map(
                  (row) =>
                    "cells" in row && (
                      <tr key={row.number}>
                        <th scope="row">{row.number}</th>
                        {columns.map((col, i) => (
                          <td dir="auto" key={col}>
                            {highlight(row.cells[i] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ),
                )}
              </tbody>
            </table>
          ) : (
            visible.map(
              (block, i) =>
                "text" in block && (
                  <p
                    key={i}
                    dir="auto"
                    role={block.level ? "heading" : undefined}
                    aria-level={block.level || undefined}
                    data-target={target === page * pageSize + i || undefined}
                  >
                    {highlight(block.text || "\u00a0")}
                  </p>
                ),
            )
          )}
        </div>
      )}
      <footer>
        <span role="status">{t(sheet ? "rows" : "paragraphs", { n: rows.length })}</span>
        {pages > 1 && (
          <>
            <button
              type="button"
              disabled={!page}
              aria-label={t("prev")}
              title={t("prev")}
              onClick={() => move(page - 1)}
            >
              ←
            </button>
            <span>
              {page + 1} / {pages}
            </span>
            <button
              type="button"
              disabled={page + 1 >= pages}
              aria-label={t("next")}
              title={t("next")}
              onClick={() => move(page + 1)}
            >
              →
            </button>
          </>
        )}
      </footer>
    </>
  );
}
