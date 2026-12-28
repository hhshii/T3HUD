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
  title: "TPS|TPS|TPS|TPS|TPS",
  settings: "Settings|设置|設定|設定|설정",
  context: "Context indicator|上下文指示器|上下文指示器|コンテキスト表示|컨텍스트 표시",
  speed: "Show composer speed|输入框显示速度|輸入框顯示速度|入力欄の速度表示|입력창 속도 표시",
  trend:
    "Recent speed and cache trends|近期速度与缓存趋势|近期速度與快取趨勢|最近の速度とキャッシュ|최근 속도 및 캐시 추이",
  standard: "Standard|标准|標準|標準|기본",
  muted: "Grayscale|灰阶|灰階|グレースケール|회색조",
  icon: "Icon only|仅图标|僅圖示|アイコンのみ|아이콘만",
  accent: "Chart accent|统计图表强调色|統計圖表強調色|グラフの強調色|차트 강조 색상",
  chartToggle: "Speed chart|速度曲线|速度曲線|速度グラフ|속도 그래프",
  modelHistory: "Model History|模型速度历史|模型速度歷史|モデル速度履歴|모델 속도 기록",
  clear: "Clear|清空|清除|クリア|지우기",
  turnsMeta:
    "{turns} turns · TTFT {ttft}|{turns} 轮 · TTFT {ttft}|{turns} 輪 · TTFT {ttft}|{turns} ターン · TTFT {ttft}|{turns} 턴 · TTFT {ttft}",
  inlineTooltip:
    "Live speed · Click for settings (Option+T)|实时生成速度 · 点击打开设置 (Option+T)|即時生成速度 · 點擊開啟設定 (Option+T)|リアルタイム速度 · クリックで設定 (Option+T)|실시간 속도 · 클릭하여 설정 열기 (Option+T)",
  recentCache:
    "Cache hits · Last {count} turns|缓存命中率 · 最近 {count} 轮|快取命中率 · 最近 {count} 輪|キャッシュ命中率 · 直近 {count} ターン|캐시 적중률 · 최근 {count}턴",
  sessionAutoCompact:
    "Auto-compact at {tokens}|自动压缩阈值 {tokens}|自動壓縮門檻 {tokens}|自動圧縮しきい値 {tokens}|자동 압축 임계값 {tokens}",
  turnSubagents: "Subagents|含子代理|含子代理|サブエージェント|서브에이전트",
  turnStatsTooltip:
    "Turn usage & speed · Click for details|本轮用量与速度 · 点击查看详情|本輪用量與速度 · 點擊查看詳情|ターン使用量・速度 · クリックで詳細|턴 사용량 및 속도 · 클릭하여 상세 보기",
  oneTurn: "1 turn|1 轮|1 回合|1 ターン|1턴",
  oneTool: "1 tool|1 次工具|1 次工具|ツール 1|도구 1개",
  units: "HUD token units|HUD Token 单位|HUD Token 單位|HUD トークン単位|HUD 토큰 단위",
  chinese: "万 / 亿|万 / 亿|萬 / 億|万 / 億|만 / 억",
  displayMode: "Display Mode|展示模式|顯示模式|表示モード|표시 모드",
  modeThreadDetails: "Thread Details|会话详情|對話詳情|スレッド詳細|스레드 세부정보",
  modeModelInline: "Composer|输入框|輸入框|入力欄|입력창",
  modeBoth:
    "Details and composer|详情与输入框同时显示|詳情與輸入框同時顯示|詳細と入力欄の両方|세부정보 및 입력창",
  lastTurn: "Last turn|上一轮|上一輪|前のターン|이전 턴",
  emptyState: "No data|暂无数据|尚無資料|データなし|데이터 없음",
  waitingFirstToken: "Waiting|等待首字|等待首字|初回トークン待ち|첫 토큰 대기",
  firstTokenLabel: "First {ttft}|首字 {ttft}|首字 {ttft}|初回 {ttft}|첫 토큰 {ttft}",
  outputLabel: "{tokens} tok|输出 {tokens}|輸出 {tokens}|出力 {tokens}|출력 {tokens}",
  sessionTitle: "Session|会话|對話|セッション|세션",
  sessionOverview: "Session overview|会话速览|對話速覽|セッション概要|세션 개요",
  untilCompact:
    "{tokens} tokens until auto-compact|距自动压缩还剩 {tokens} Token|距自動壓縮還剩 {tokens} Token|自動圧縮まで残り {tokens} トークン|자동 압축까지 {tokens} 토큰 남음",
  windowRemaining:
    "{tokens} tokens left in window|窗口剩余 {tokens} Token|視窗剩餘 {tokens} Token|残り {tokens} トークン|컨텍스트 창에 {tokens} 토큰 남음",
  sessionContext: "Context|上下文|上下文|コンテキスト|컨텍스트",
  sessionTokens: "Tokens|Token|Token|トークン|토큰",
  sessionActivity: "Activity|活动|活動|アクティビティ|활동",
  sessionCache: "Cache|缓存|快取|キャッシュ|캐시",
  sessionTotal: "{tokens} total|共 {tokens}|共 {tokens}|合計 {tokens}|총 {tokens}",
  sessionInput: "In {tokens}|输入 {tokens}|輸入 {tokens}|入力 {tokens}|입력 {tokens}",
  sessionOutput: "Out {tokens}|输出 {tokens}|輸出 {tokens}|出力 {tokens}|출력 {tokens}",
  sessionReasoning: "Think {tokens}|思考 {tokens}|思考 {tokens}|思考 {tokens}|사고 {tokens}",
  sessionCached: "{rate}% cached|命中 {rate}%|命中 {rate}%|キャッシュ {rate}%|캐시 {rate}%",
  sessionCacheRead: "Read {tokens}|读取 {tokens}|讀取 {tokens}|読取 {tokens}|읽기 {tokens}",
  sessionCacheWrite: "Write {tokens}|写入 {tokens}|寫入 {tokens}|書込 {tokens}|쓰기 {tokens}",
  sessionTurns: "{turns} turns|{turns} 轮|{turns} 輪|{turns} ターン|{turns} 턴",
  sessionTools: "{tools} tools|{tools} 次工具|{tools} 次工具|ツール {tools}|도구 {tools}",
  sessionOther: "Other {tokens}|其他 {tokens}|其他 {tokens}|その他 {tokens}|기타 {tokens}",
  sessionPartial: "Partial|部分|部分|一部|부분",
  turnStatsToggle: "Reply Stats|回复统计|回覆統計|返信統計|답변 통계",
  turnStatsAria: "Turn statistics|本轮统计|本輪統計|ターン統計|턴 통계",
  turnCacheShort: "{rate}% cache|命中 {rate}%|命中 {rate}%|キャッシュ {rate}%|캐시 {rate}%",
  turnStatsTitle: "Turn Details|本轮详情|本輪詳情|ターン詳細|턴 상세",
  turnSpeed: "Decode speed|解码速度|解碼速度|デコード速度|디코드 속도",
  turnEndToEndSpeed: "Incl. TTFT|含首字等待|含首字等待|初回待ち込み|첫 토큰 포함",
  turnTtft: "TTFT|首字延迟|首字延遲|初回応答|첫 토큰",
  turnDuration: "Duration|总耗时|總耗時|合計時間|총 소요",
  turnDecodeDuration: "Decode|生成耗时|生成耗時|生成時間|생성 시간",
  turnToolWait: "Tools|工具耗时|工具耗時|ツール待機|도구 대기",
  turnTotalTokens: "Total|总 Token|總 Token|合計|합계",
  turnInputTokens: "Input|输入|輸入|入力|입력",
  turnOutputTokens: "Output|输出|輸出|出力|출력",
  turnReasoningTokens: "Reasoning|思考|思考|思考|사고",
  turnCacheRead: "Cache Read|缓存读取|快取讀取|キャッシュ読取|캐시 읽기",
  turnCacheWrite: "Cache Write|缓存写入|快取寫入|キャッシュ書込|캐시 쓰기",
  turnOtherTokens: "Other|其他用量|其他用量|その他|기타",
  turnEstimated: "Estimated|估算|估算|推定|추정",
  turnEstimatedNote:
    "Output tokens estimated from streamed text|输出 Token 根据流式文本估算|輸出 Token 依據串流文字估算|出力トークンはストリームから推定|출력 토큰은 스트림 텍스트로 추정됨",
  turnSpeedEstimatedNote:
    "Speed estimated: some steps only wrote tool arguments, so their wait is inferred|速度为估算：部分步骤只生成了工具参数，其等待时间为推算值|速度為估算：部分步驟只產生工具參數，其等待時間為推算值|速度は推定：ツール引数のみのステップは待ち時間を推測しています|속도는 추정치: 도구 인자만 생성한 단계의 대기 시간은 추론값입니다",
  turnStatusRunning: "Running|生成中|生成中|実行中|실행 중",
  turnStatusInterrupted: "Interrupted|已中断|已中斷|中断|중단됨",
  turnStatusFailed: "Failed|失败|失敗|失敗|실패",
  exactCount: "Exact count|完整数字|完整數字|実数|전체 숫자",
  tokenStats:
    "Token speed and statistics|Token 速度与统计|Token 速度與統計|トークン速度と統計|토큰 속도 및 통계",
  toolWait: "Waiting for tools|等待工具|等待工具|ツール待機中|도구 대기 중",
  partialTokens:
    "Some turn counts are unavailable.|部分轮次缺少 Token 数据。|部分回合缺少 Token 資料。|一部のターンのトークン数を取得できません。|일부 턴의 토큰 수가 없습니다.",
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
