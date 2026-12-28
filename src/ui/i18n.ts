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
  currency: "Display currency|显示币种|顯示幣別|表示通貨|표시 통화",
  workingDirectory: "Working directory|工作目录|工作目錄|作業ディレクトリ|작업 디렉터리",
  branches: "Local branches|本地分支|本機分支|ローカルブランチ|로컬 브랜치",
  switchBranch:
    "Switch branch in T3|在 T3 中切换分支|在 T3 切換分支|T3 でブランチを切り替える|T3에서 브랜치 전환",
  branchSearch: "Search branches|搜索分支|搜尋分支|ブランチを検索|브랜치 검색",
  branchError:
    "Branches unavailable|无法读取分支|無法讀取分支|ブランチを取得できません|브랜치를 불러올 수 없습니다",
  occupied: "In use|已占用|使用中|使用中|사용 중",
  more: "Load more|加载更多|載入更多|さらに読み込む|더 보기",
  noBranches: "No branches found|没有匹配分支|找不到分支|ブランチが見つかりません|브랜치 없음",
  connectionStatus: "Connection status|连接状态|連線狀態|接続状態|연결 상태",
  connections: "T3 connections|T3 连接|T3 連線|T3 接続|T3 연결",
  diagnostics: "Diagnostics|诊断|診斷|診断|진단",
  providerSettings: "Provider settings|服务商设置|供應商設定|プロバイダー設定|제공업체 설정",
  quotaBorder: "Quota border|输入框额度边线|輸入框額度邊線|入力欄の使用枠バー|입력창 한도 라인",
  title: "TPS|TPS|TPS|TPS|TPS",
  settings: "Settings|设置|設定|設定|설정",
  preferences: "Preferences|偏好设置|偏好設定|環境設定|환경설정",
  nativeFallback:
    "Using cached data. Rebuild T3HUD with npm run build:clean for this T3 version.|正在使用缓存。请运行 npm run build:clean，按当前 T3 版本重新构建 T3HUD。|正在使用快取。請執行 npm run build:clean，依目前 T3 版本重新建置 T3HUD。|キャッシュを使用中です。npm run build:clean で現在の T3 用に再ビルドしてください。|캐시 사용 중입니다. npm run build:clean 으로 현재 T3에 맞게 다시 빌드하세요.",
  usage: "Usage & limits|用量与额度|用量與額度|使用量と上限|사용량 및 한도",
  activity: "Agents|Agent 监控|Agent 監控|エージェント|에이전트",
  sessions: "Sessions|会话工具|對話工具|セッション|세션",
  devices: "Devices|跨设备|跨裝置|デバイス|기기",
  documents: "Documents|文档预览|文件預覽|ドキュメント|문서",
  searchOptions: "Search preferences|搜索设置项|搜尋設定|設定を検索|설정 검색",
  noOptions:
    "No matching preferences|没有匹配的设置|找不到相關設定|該当する設定なし|일치하는 설정 없음",
  layout: "Layout and appearance|布局与外观|版面與外觀|表示と外観|레이아웃 및 모양",
  motion: "Composer and motion|输入框与动效|輸入框與動效|入力欄と動き|입력창 및 동작",
  navigation: "Sidebar and navigation|侧栏与导航|側欄與導覽|サイドバーと移動|사이드바 및 탐색",
  metrics: "Metrics and tasks|统计与任务|統計與任務|統計とタスク|통계 및 작업",
  beamSpeed: "Glow speed|流光速度|流光速度|光の速度|발광 속도",
  intensity: "Glow intensity|流光强度|流光強度|光の強さ|발광 강도",
  sidebar: "Active thread highlight|运行中会话高亮|執行中對話高亮|実行中の強調|실행 중인 세션 강조",
  dates: "Thread creation date|侧栏显示创建日期|側欄顯示建立日期|作成日を表示|생성 날짜 표시",
  workingGroup:
    "Group active threads at the top|侧栏顶部汇总运行中会话|側欄頂端彙整執行中對話|実行中を上にまとめる|실행 중인 세션 상단 그룹",
  unread:
    "Count background completions in window title|窗口标题显示后台完成数|視窗標題顯示背景完成數|背景で完了した件数をタイトルに表示|제목에 백그라운드 완료 건수 표시",
  workspace:
    "Show workspace and branch above input|输入框上方显示工作目录和分支|輸入框上方顯示工作目錄和分支|入力欄の上に作業場所とブランチを表示|입력창 위에 작업 경로와 브랜치 표시",
  quick: "Header quick overview|顶栏快捷概览|頂欄快速概覽|ヘッダーの概要|상단 빠른 개요",
  navigator: "Thread navigator|会话速查|對話速查|スレッドナビ|대화 탐색기",
  overview:
    "Task progress in thread details|会话详情显示任务进度|對話詳情顯示任務進度|詳細に進捗を表示|세부 정보에 진행 상황 표시",
  orb: "Animated task status|任务状态球|任務狀態球|タスク状態アニメーション|작업 상태 애니메이션",
  quotaMode: "Composer quota rings|输入框额度环|輸入框額度環|入力欄の使用枠|입력창 한도 표시",
  context: "Context indicator|上下文指示器|上下文指示器|コンテキスト表示|컨텍스트 표시",
  speed: "Show composer speed|输入框显示速度|輸入框顯示速度|入力欄の速度表示|입력창 속도 표시",
  trend:
    "Recent speed and cache trends|近期速度与缓存趋势|近期速度與快取趨勢|最近の速度とキャッシュ|최근 속도 및 캐시 추이",
  units: "HUD token units|HUD Token 单位|HUD Token 單位|HUD トークン単位|HUD 토큰 단위",
  tint: "User message tint|用户气泡主题色强度|使用者氣泡主題色強度|ユーザーメッセージの色の濃さ|사용자 메시지 강조",
  weight: "HUD font weight|HUD 字重|HUD 字重|HUD の文字の太さ|HUD 글꼴 굵기",
  standard: "Standard|标准|標準|標準|기본",
  muted: "Grayscale|灰阶|灰階|グレースケール|회색조",
  icon: "Icon only|仅图标|僅圖示|アイコンのみ|아이콘만",
  auto: "Automatic|自动|自動|自動|자동",
  off: "Off|关闭|關閉|オフ|끄기",
  short: "Short window|短周期|短週期|短期|단기",
  weekly: "Weekly|周额度|週額度|週間|주간",
  both: "Dual rings|双环|雙環|二重リング|이중 링",
  sweep: "Sweep|底部扫光|底部掃光|スイープ|하단 스윕",
  inner: "Inner pulse|内发光脉冲|內發光脈衝|内側の光|내부 맥동",
  outer: "Outer pulse|外光晕脉冲|外光暈脈衝|外側の光|외부 맥동",
  full: "Exact count|完整数字|完整數字|実数|전체 숫자",
  chinese: "万 / 亿|万 / 亿|萬 / 億|万 / 億|만 / 억",
  settingsExport: "Export preferences|导出设置|匯出設定|設定を書き出す|설정 내보내기",
  settingsImport: "Import preferences|导入设置|匯入設定|設定を読み込む|설정 가져오기",
  settingsError:
    "Unable to read this settings file.|无法读取这份设置文件。|無法讀取這份設定檔。|この設定を読み込めません。|설정 파일을 읽을 수 없습니다.",
  imported: "Preferences imported|设置已导入|設定已匯入|設定を読み込みました|설정을 가져왔습니다",
  copied: "Copied|已复制|已複製|コピー済み|복사됨",
  copyPath: "Copy workspace path|复制工作目录|複製工作目錄|作業パスをコピー|작업 경로 복사",
  copyBranch: "Copy branch|复制分支名|複製分支名|ブランチ名をコピー|브랜치 이름 복사",
  activeGroup: "Active threads|进行中|進行中|進行中|진행 중",
  needsAction: "Needs attention|待处理|待處理|要対応|확인 필요",
  openFailed:
    "Could not open thread|无法打开会话|無法開啟對話|開けませんでした|세션을 열 수 없습니다",
  currentWorkspace: "Workspace|工作区|工作區|ワークスペース|작업 공간",
  quickTitle: "Quick overview|快捷概览|快速概覽|概要|빠른 개요",
  beamTheme: "Follows T3 theme|跟随 T3 主题色|跟隨 T3 主題色|T3 テーマに連動|T3 테마 색상 사용",
  compact: "Compact HUD|紧凑布局|緊湊佈局|コンパクト表示|간결한 레이아웃",
  glow: "Composer glow while the session runs|会话运行时显示输入框流光|對話執行時顯示輸入框流光|セッション実行中に入力欄の枠を光らせる|세션 실행 중 입력창 테두리 발광",
  accent: "Chart accent|统计图表强调色|統計圖表強調色|グラフの強調色|차트 강조 색상",
  reset: "Reset|重置|重設|リセット|초기화",
  displayMode: "Display Mode|展示模式|顯示模式|表示モード|표시 모드",
  modeThreadDetails: "Thread Details|会话详情|對話詳情|スレッド詳細|스레드 세부정보",
  modeModelInline: "Composer|输入框|輸入框|入力欄|입력창",
  modeBoth:
    "Details and composer|详情与输入框同时显示|詳情與輸入框同時顯示|詳細と入力欄の両方|세부정보 및 입력창",
  chartToggle: "Speed chart|速度曲线|速度曲線|速度グラフ|속도 그래프",
  limitsToggle:
    "Show provider limits in HUD|在 HUD 中显示服务商额度|在 HUD 中顯示供應商額度|HUD に利用上限を表示|HUD에서 제공업체 한도 표시",
  limitsLeft: "Remaining|剩余额度|剩餘額度|残り|남은 한도",
  activeAgents: "{n} active|{n} 个活跃|{n} 個活躍|{n} 件実行中|{n}개 활성",
  attention: "{n} waiting|{n} 个待处理|{n} 個待處理|{n} 件対応待ち|{n}개 대기",
  agentTools: "Agents|Agent|Agent|エージェント|에이전트",
  shortUsage: "Usage|用量|用量|使用量|사용량",
  shortSessions: "Sessions|会话工具|對話工具|セッション|세션",
  lastTurn: "Last turn|上一轮|上一輪|前のターン|이전 턴",
  language: "Language|界面语言|介面語言|表示言語|언어",
  followT3:
    "Follow T3 ({locale})|跟随 T3 ({locale})|跟隨 T3 ({locale})|T3 に合わせる ({locale})|T3 설정 따름 ({locale})",
  modelHistory: "Model History|模型速度历史|模型速度歷史|モデル速度履歴|모델 속도 기록",
  clear: "Clear|清空|清除|クリア|지우기",
  emptyState: "No data|暂无数据|尚無資料|データなし|데이터 없음",
  waitingFirstToken: "Waiting|等待首字|等待首字|初回トークン待ち|첫 토큰 대기",
  firstTokenLabel: "First {ttft}|首字 {ttft}|首字 {ttft}|初回 {ttft}|첫 토큰 {ttft}",
  outputLabel: "{tokens} tok|输出 {tokens}|輸出 {tokens}|出力 {tokens}|출력 {tokens}",
  turnsMeta:
    "{turns} turns · TTFT {ttft}|{turns} 轮 · TTFT {ttft}|{turns} 輪 · TTFT {ttft}|{turns} ターン · TTFT {ttft}|{turns} 턴 · TTFT {ttft}",
  inlineTooltip:
    "Live speed · Click for settings (Option+T)|实时生成速度 · 点击打开设置 (Option+T)|即時生成速度 · 點擊開啟設定 (Option+T)|リアルタイム速度 · クリックで設定 (Option+T)|실시간 속도 · 클릭하여 설정 열기 (Option+T)",
  sessionTitle: "Session|会话|對話|セッション|세션",
  sessionOverview: "Session overview|会话速览|對話速覽|セッション概要|세션 개요",
  untilCompact:
    "{tokens} tokens until auto-compact|距自动压缩还剩 {tokens} Token|距自動壓縮還剩 {tokens} Token|自動圧縮まで残り {tokens} トークン|자동 압축까지 {tokens} 토큰 남음",
  windowRemaining:
    "{tokens} tokens left in window|窗口剩余 {tokens} Token|視窗剩餘 {tokens} Token|残り {tokens} トークン|컨텍스트 창에 {tokens} 토큰 남음",
  recentCache:
    "Cache hits · Last {count} turns|缓存命中率 · 最近 {count} 轮|快取命中率 · 最近 {count} 輪|キャッシュ命中率 · 直近 {count} ターン|캐시 적중률 · 최근 {count}턴",
  sessionContext: "Context|上下文|上下文|コンテキスト|컨텍스트",
  sessionTokens: "Tokens|Token|Token|トークン|토큰",
  sessionCache: "Cache|缓存|快取|キャッシュ|캐시",
  sessionActivity: "Activity|活动|活動|アクティビティ|활동",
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
  sessionAutoCompact:
    "Auto-compact at {tokens}|自动压缩阈值 {tokens}|自動壓縮門檻 {tokens}|自動圧縮しきい値 {tokens}|자동 압축 임계값 {tokens}",
  turnStatsToggle: "Reply Stats|回复统计|回覆統計|返信統計|답변 통계",
  turnStatsTooltip:
    "Turn usage & speed · Click for details|本轮用量与速度 · 点击查看详情|本輪用量與速度 · 點擊查看詳情|ターン使用量・速度 · クリックで詳細|턴 사용량 및 속도 · 클릭하여 상세 보기",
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
  turnSubagents: "Subagents|含子代理|含子代理|サブエージェント|서브에이전트",
  turnEstimated: "Estimated|估算|估算|推定|추정",
  turnEstimatedNote:
    "Output tokens estimated from streamed text|输出 Token 根据流式文本估算|輸出 Token 依據串流文字估算|出力トークンはストリームから推定|출력 토큰은 스트림 텍스트로 추정됨",
  turnSpeedEstimatedNote:
    "Speed estimated: some steps only wrote tool arguments, so their wait is inferred|速度为估算：部分步骤只生成了工具参数，其等待时间为推算值|速度為估算：部分步驟只產生工具參數，其等待時間為推算值|速度は推定：ツール引数のみのステップは待ち時間を推測しています|속도는 추정치: 도구 인자만 생성한 단계의 대기 시간은 추론값입니다",
  turnStatusRunning: "Running|生成中|生成中|実行中|실행 중",
  turnStatusInterrupted: "Interrupted|已中断|已中斷|中断|중단됨",
  turnStatusFailed: "Failed|失败|失敗|失敗|실패",
  copySessionId:
    "Copy Session ID|复制 Session ID|複製 Session ID|セッション ID をコピー|세션 ID 복사",
  copyThreadId: "Copy Thread ID|复制 Thread ID|複製 Thread ID|スレッド ID をコピー|스레드 ID 복사",
  sessionIdOpenFirst: "Open first|需先打开|需先開啟|先に開く|먼저 열기",
  sessionIdUnavailable: "Unavailable|暂无|暫無|なし|없음",
  copiedSessionId:
    "Copied Session ID|已复制 Session ID|已複製 Session ID|セッション ID をコピーしました|세션 ID를 복사했습니다",
  copiedThreadId:
    "Copied Thread ID|已复制 Thread ID|已複製 Thread ID|スレッド ID をコピーしました|스레드 ID를 복사했습니다",
  copyFailed: "Copy failed|复制失败|複製失敗|コピーに失敗しました|복사 실패",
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
