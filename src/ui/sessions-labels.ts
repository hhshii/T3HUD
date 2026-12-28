import type { TranslatorFn } from "../core/types.ts";
import { translations } from "./i18n.ts";

const copy = {
  title: "Sessions|会话|對話|セッション|세션",
  source: "Source|数据来源|資料來源|データソース|데이터 출처",
  cache: "Local cache|本地缓存|本機快取|ローカルキャッシュ|로컬 캐시",
  recent: "Recent|最近会话|最近對話|最近のセッション|최근 세션",
  archived: "Archived|已归档|已封存|アーカイブ|보관됨",
  project: "All projects|所有项目|所有專案|すべてのプロジェクト|모든 프로젝트",
  search:
    "Filter by title, session ID or thread ID|按标题、会话 ID 或线程 ID 筛选|依標題、對話 ID 或討論串 ID 篩選|タイトル、セッション ID、スレッド ID で絞り込み|제목, 세션 ID 또는 스레드 ID로 필터링",
  history: "Search T3 index|搜索 T3 索引|搜尋 T3 索引|T3 索引を検索|T3 색인 검색",
  range:
    "Enter 2–200 characters to search messages.|请输入 2–200 个字符搜索消息正文。|請輸入 2–200 個字元搜尋訊息內容。|メッセージ検索には 2～200 文字を入力してください。|메시지를 검색하려면 2~200자를 입력하세요.",
  matches: "Matches|正文匹配|符合項目|検索結果|검색 결과",
  limit:
    "T3 returned 50 matches. Scan transcripts to look beyond the index.|T3 已返回 50 条匹配。可扫描会话，查找索引以外的结果。|T3 已傳回 50 筆結果。可掃描對話，查找索引以外的結果。|T3 の検索上限は 50 件です。本文スキャンでさらに検索できます。|T3가 50개 결과를 반환했습니다. 대화를 스캔해 더 찾아보세요.",
  current: "Current|当前|目前|現在|현재",
  more: "Show more|显示更多|顯示更多|さらに表示|더 보기",
  none: "No matching sessions.|没有匹配的会话。|沒有符合的對話。|一致するセッションがありません。|일치하는 세션이 없습니다.",
  empty:
    "No sessions in this view.|这里还没有会话。|這裡還沒有對話。|ここにはセッションがありません。|이 보기에는 세션이 없습니다.",
  loading: "Loading…|加载中…|載入中…|読み込み中…|불러오는 중…",
  retry: "Retry|重试|重試|再試行|다시 시도",
  listError:
    "Couldn’t load sessions. Check your connection.|无法加载会话，请检查连接。|無法載入對話，請檢查連線。|セッションを読み込めません。接続を確認してください。|세션을 불러올 수 없습니다. 연결을 확인하세요.",
  thread: "Thread ID|线程 ID|討論串 ID|スレッド ID|스레드 ID",
  session: "Session ID|会话 ID|對話 ID|セッション ID|세션 ID",
  lookup:
    "Retrieve session ID|读取 Session ID|讀取 Session ID|セッション ID を取得|세션 ID 가져오기",
  noSession:
    "No provider session ID reported.|服务商尚未提供 Session ID。|供應商尚未提供 Session ID。|セッション ID は未報告です。|제공업체 세션 ID가 없습니다.",
  copy: "Copy|复制|複製|コピー|복사",
  copied: "Copied|已复制|已複製|コピーしました|복사됨",
  open: "Open in T3|在 T3 中打开|在 T3 開啟|T3 で開く|T3에서 열기",
  openError:
    "Couldn’t open this session in T3.|无法在 T3 中打开此会话。|無法在 T3 開啟此對話。|T3 でこのセッションを開けません。|T3에서 이 세션을 열 수 없습니다.",
  preview: "Preview text|预览文本|預覽文字|テキストをプレビュー|텍스트 미리보기",
  hide: "Hide preview|收起预览|收合預覽|プレビューを閉じる|미리보기 닫기",
  shortened:
    "Preview shortened. Copy or download for all available text.|预览已截短，复制或下载可获取所有可用文本。|預覽已截短，複製或下載可取得所有可用文字。|プレビューは一部です。全文はコピーまたはダウンロードできます。|미리보기는 일부만 표시됩니다. 복사하거나 다운로드하면 전체 텍스트를 볼 수 있습니다.",
  markdown: "Copy Markdown|复制 Markdown|複製 Markdown|Markdown をコピー|Markdown 복사",
  export: "Download Markdown|下载 Markdown|下載 Markdown|Markdown をダウンロード|Markdown 다운로드",
  downloaded: "Download started|已开始下载|已開始下載|ダウンロードを開始しました|다운로드 시작됨",
  native:
    "Reads user and assistant text from T3 on request.|按需从 T3 读取用户与助手文本。|按需從 T3 讀取使用者與助理文字。|操作時に T3 からユーザーとアシスタントの本文を取得します。|요청 시 T3에서 사용자와 어시스턴트의 텍스트를 불러옵니다.",
  partial:
    "Partial cache. Earlier messages may be missing.|仅有部分缓存，可能缺少早期消息。|僅有部分快取，可能缺少較早的訊息。|キャッシュの一部です。以前のメッセージが含まれない場合があります。|일부 캐시입니다. 이전 메시지가 누락될 수 있습니다.",
  unloaded:
    "No cached text. Open this session in T3 first.|暂无缓存文本，请先在 T3 打开此会话。|尚無快取文字，請先在 T3 開啟此對話。|キャッシュがありません。まず T3 で開いてください。|캐시된 텍스트가 없습니다. 먼저 T3에서 세션을 여세요.",
  noText:
    "No user or assistant text to export.|没有可导出的用户或助手文本。|沒有可匯出的使用者或助理文字。|書き出せる会話の本文がありません。|내보낼 사용자 또는 어시스턴트 텍스트가 없습니다.",
  readError:
    "Couldn’t read the conversation. Retry or select the local cache.|读取会话失败，请重试或切换到本地缓存。|讀取對話失敗，請重試或切換到本機快取。|会話を取得できません。再試行するかローカルキャッシュを選択してください。|대화를 읽을 수 없습니다. 다시 시도하거나 로컬 캐시를 선택하세요.",
  downloadError:
    "Couldn’t start download. Try copying Markdown.|无法下载，请尝试复制 Markdown。|無法下載，請嘗試複製 Markdown。|ダウンロードできません。Markdown のコピーをお試しください。|다운로드할 수 없습니다. Markdown 복사를 시도하세요.",
  scan: "Scan {n} transcripts|扫描 {n} 个会话|掃描 {n} 個對話|{n} 件の本文をスキャン|대화 {n}개 스캔",
  scanSelected:
    "Scan {n} selected|扫描选中的 {n} 个会话|掃描已選的 {n} 個對話|選択した {n} 件をスキャン|선택한 {n}개 스캔",
  scanRange:
    "Scan with 1–200 characters.|扫描关键词限 1–200 个字符。|掃描關鍵字限 1–200 個字元。|スキャンには 1～200 文字を入力してください。|스캔하려면 1~200자를 입력하세요.",
  scanHelp:
    "Scan reads the selected chats or this entire project view, including titles that don't match.|扫描会读取已勾选的会话。未勾选时读取当前分组和项目下的全部会话，包括标题不匹配的会话。|掃描會讀取已勾選的對話。未勾選時讀取目前分組和專案下的全部對話，包含標題不符的對話。|選択した会話をスキャンします。未選択ならタイトルに関係なく現在の一覧とプロジェクト全体を読み取ります。|선택한 대화를 읽습니다. 선택하지 않으면 제목과 관계없이 현재 목록과 프로젝트의 대화를 모두 읽습니다.",
  scope: "Scan filter|扫描范围|掃描範圍|スキャン対象|스캔 범위",
  all: "All text|全部正文|所有文字|すべての本文|모든 텍스트",
  user: "User|用户|使用者|ユーザー|사용자",
  assistant: "Assistant|助手|助理|アシスタント|어시스턴트",
  code: "Code|代码|程式碼|コード|코드",
  command: "Commands|命令|指令|コマンド|명령어",
  exactCase: "Match case|区分大小写|區分大小寫|大文字小文字を区別|대소문자 구분",
  reset: "Back to list|返回列表|返回清單|一覧に戻る|목록으로",
  previous: "Previous match|上一处|上一筆|前の一致|이전 일치",
  next: "Next match|下一处|下一筆|次の一致|다음 일치",
  location:
    "Item {item} · Line {line}|第 {item} 项 · 第 {line} 行|第 {item} 項 · 第 {line} 行|項目 {item} · {line} 行目|항목 {item} · {line}행",
  matchCount: "{n} matches|{n} 处匹配|{n} 筆符合|{n} 件の一致|{n}개 일치",
  capped:
    "Showing {shown} of {n} matches. Narrow the scan to see more.|显示 {n} 处匹配中的 {shown} 处。缩小扫描范围可查看更多。|顯示 {n} 筆符合中的 {shown} 筆。縮小掃描範圍可查看更多。|{n} 件中 {shown} 件を表示。対象を絞って再検索してください。|{n}개 중 {shown}개를 표시합니다. 범위를 좁혀 다시 스캔하세요.",
  select:
    "Select {title} for batch actions|勾选 {title} 进行批量操作|勾選 {title} 進行批次操作|{title} を一括操作の対象にする|일괄 작업에 {title} 선택",
  selectAll: "Select all ({n})|全选（{n}）|全選（{n}）|すべて選択（{n}）|모두 선택({n})",
  clear: "Clear selection|清空选择|清除選取|選択を解除|선택 해제",
  selected: "{n} selected|已选 {n} 个|已選 {n} 個|{n} 件選択中|{n}개 선택됨",
  format: "Export format|导出格式|匯出格式|書き出し形式|내보내기 형식",
  batch: "Download selected|下载所选|下載所選|選択分をダウンロード|선택 항목 다운로드",
  json: "Download JSON|下载 JSON|下載 JSON|JSON をダウンロード|JSON 다운로드",
  cancel: "Cancel|取消|取消|キャンセル|취소",
  cancelled: "Cancelled|已取消|已取消|キャンセルしました|취소됨",
  failed: "Read failed for {n}|读取失败 {n} 个|讀取失敗 {n} 個|読込失敗 {n} 件|읽기 실패 {n}개",
  skipped: "Skipped threads|跳过的会话|略過的對話|スキップした会話|건너뛴 대화",
  emptyCount: "No text in {n}|无正文 {n} 个|無正文 {n} 個|本文なし {n} 件|본문 없음 {n}개",
  partialCount: "{n} partial|部分记录 {n} 个|部分紀錄 {n} 個|不完全な会話 {n} 件|일부 기록 {n}개",
  disclosure:
    "Exports include only user and assistant text. Review for sensitive details before sharing.|仅导出用户和助手正文。分享前请检查敏感信息。|僅匯出使用者和助理文字。分享前請檢查敏感資訊。|ユーザーとアシスタントの本文のみ書き出します。共有前に機密情報をご確認ください。|사용자와 어시스턴트 텍스트만 내보냅니다. 공유 전에 민감한 정보를 확인하세요.",
};
export const messages = translations(copy);
export type Translate = TranslatorFn<keyof typeof copy>;
