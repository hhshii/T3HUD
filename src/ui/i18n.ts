import { LOCALE_OPTIONS } from "../core/preferences.ts";
import fr from "./locales/fr.json";
import de from "./locales/de.json";
import es from "./locales/es.json";
import pt from "./locales/pt.json";
import ru from "./locales/ru.json";
import tr from "./locales/tr.json";
import vi from "./locales/vi.json";
import th from "./locales/th.json";

const dictionaries: Record<string, Record<string, string>> = { fr, de, es, pt, ru, tr, vi, th };

const ENTRIES = {
  searchOptions: "Search preferences|搜索设置项|搜尋設定|設定を検索|설정 검색",
  noOptions:
    "No matching preferences|没有匹配的设置|找不到相關設定|該当する設定なし|일치하는 설정 없음",
  motion: "Composer and motion|输入框与动效|輸入框與動效|入力欄と動き|입력창 및 동작",
  beamSpeed: "Glow speed|流光速度|流光速度|光の速度|발광 속도",
  intensity: "Glow intensity|流光强度|流光強度|光の強さ|발광 강도",
  sidebar: "Active thread highlight|运行中会话高亮|執行中對話高亮|実行中の強調|실행 중인 세션 강조",
  tint: "User message tint|用户气泡主题色强度|使用者氣泡主題色強度|ユーザーメッセージの色の濃さ|사용자 메시지 강조",
  auto: "Automatic|自动|自動|自動|자동",
  off: "Off|关闭|關閉|オフ|끄기",
  sweep: "Sweep|底部扫光|底部掃光|スイープ|하단 스윕",
  inner: "Inner pulse|内发光脉冲|內發光脈衝|内側の光|내부 맥동",
  outer: "Outer pulse|外光晕脉冲|外光暈脈衝|外側の光|외부 맥동",
  settingsExport: "Export preferences|导出设置|匯出設定|設定を書き出す|설정 내보내기",
  settingsImport: "Import preferences|导入设置|匯入設定|設定を読み込む|설정 가져오기",
  settingsError:
    "Unable to read this settings file.|无法读取这份设置文件。|無法讀取這份設定檔。|この設定を読み込めません。|설정 파일을 읽을 수 없습니다.",
  imported: "Preferences imported|设置已导入|設定已匯入|設定を読み込みました|설정을 가져왔습니다",
  beamTheme: "Follows T3 theme|跟随 T3 主题色|跟隨 T3 主題色|T3 テーマに連動|T3 테마 색상 사용",
  glow: "Composer glow while the session runs|会话运行时显示输入框流光|對話執行時顯示輸入框流光|セッション実行中に入力欄の枠を光らせる|세션 실행 중 입력창 테두리 발광",
  reset: "Reset|重置|重設|リセット|초기화",
  language: "Language|界面语言|介面語言|表示言語|언어",
  followT3:
    "Follow T3 ({locale})|跟随 T3 ({locale})|跟隨 T3 ({locale})|T3 に合わせる ({locale})|T3 설정 따름 ({locale})",
  enabled: "Appearance enhancements|外观增强|外觀增強|外観のカスタマイズ|화면 꾸미기",
  presets: "Presets|外观预设|外觀預設|プリセット|프리셋",
  soft: "Soft|轻盈|輕盈|ソフト|부드럽게",
  reading: "Reading|阅读|閱讀|読書|읽기",
  compact: "Compact|紧凑|緊湊|コンパクト|간결하게",
  thickness: "Glow width|流光线宽|流光線寬|光の太さ|발광선 두께",
  halo: "Outer glow|外层光晕|外層光暈|外側の光|바깥 광채",
  focusRing:
    "Highlight focused input|聚焦时高亮输入框|聚焦時醒目標示輸入框|入力時の枠を強調|입력창 포커스 강조",
  composerRadius: "Composer corners|输入框圆角|輸入框圓角|入力欄の角丸|입력창 모서리",
  messages: "Messages|消息样式|訊息樣式|メッセージ|메시지",
  bubbleRadius: "Message corners|用户气泡圆角|使用者氣泡圓角|吹き出しの角丸|말풍선 모서리",
  bubbleWidth:
    "Maximum bubble width|用户气泡最大宽度|使用者氣泡最大寬度|吹き出しの最大幅|말풍선 최대 너비",
  replyRule:
    "Accent line beside replies|答复侧边强调线|回覆側邊強調線|回答の横にラインを表示|답변 옆 강조선",
  width: "Chat width|对话宽度|對話寬度|チャットの幅|대화 너비",
  typeface: "Text font|正文字体|內文字型|本文のフォント|본문 글꼴",
  textSize: "Text size|正文字号|內文字級|本文のサイズ|본문 크기",
  lineHeight: "Line height|正文行高|內文行高|行の高さ|줄 높이",
  weight: "Text weight|正文字重|內文字重|文字の太さ|글자 굵기",
  code: "Code|代码|程式碼|コード|코드",
  codeSize: "Code size|代码字号|程式碼字級|コードのサイズ|코드 크기",
  codeRadius: "Code block corners|代码块圆角|程式碼區塊圓角|コードブロックの角丸|코드 블록 모서리",
  codeWrap: "Long lines|代码长行|程式碼長行|長い行|긴 줄",
  lineNumbers: "Code line numbers|代码行号|程式碼行號|コードの行番号|코드 줄 번호",
  inlineCode: "Tint inline code|行内代码着色|行內程式碼著色|インラインコードの色|인라인 코드 색상",
  navigation: "Sidebar|侧栏|側欄|サイドバー|사이드바",
  selection: "Selected thread|当前会话样式|目前對話樣式|選択したスレッド|선택한 대화",
  rowRadius: "Row corners|侧栏行圆角|側欄列圓角|行の角丸|행 모서리",
  native: "T3 default|跟随 T3|跟隨 T3|T3 の設定|T3 기본값",
  stripe: "Accent line|强调线|強調線|ライン|강조선",
  tinted: "Tinted background|主题色底纹|主題色底紋|背景色|배경색",
  both: "Line and tint|强调线与底纹|強調線與底紋|ラインと背景色|선과 배경색",
  narrow: "Narrow|窄栏|窄欄|狭い|좁게",
  wide: "Wide|宽栏|寬欄|広い|넓게",
  full: "Full width|全宽|全寬|全幅|전체 너비",
  sans: "Sans serif|无衬线|無襯線|ゴシック体|고딕체",
  serif: "Serif|衬线|襯線|明朝体|명조체",
  mono: "Monospace|等宽|等寬|等幅|고정폭",
  wrap: "Wrap|自动换行|自動換行|折り返す|줄 바꿈",
  scroll: "Horizontal scroll|横向滚动|水平捲動|横スクロール|가로 스크롤",
} as const;

export type MessageKey = keyof typeof ENTRIES;
export { LOCALE_OPTIONS };
export function translations<K extends string>(entries: Record<K, string>) {
  const columns = Object.entries<string>(entries).map(
    ([key, values]) => [key, values.split("|")] as const,
  );
  return Object.fromEntries(
    Object.keys(LOCALE_OPTIONS).map((loc, i) => [
      loc,
      Object.fromEntries(
        columns.map(([key, text]) => [key, text[i] ?? dictionaries[loc]?.[text[0]] ?? text[0]]),
      ),
    ]),
  ) as Record<string, Record<K, string>>;
}
export const MESSAGES = translations(ENTRIES);
