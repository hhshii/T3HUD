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

  // Tabs & sections
  paneAppearance: "Appearance|外观|外觀|外観|모양",
  paneMotion: "Motion|动效|動效|モーション|동작",
  paneSidebar: "Sidebar|侧栏|側欄|サイドバー|사이드바",
  paneLayout: "Layout|布局|佈局|レイアウト|레이아웃",
  projects: "Projects|项目分组|專案群組|プロジェクト|프로젝트",
  threads: "Thread list|会话列表|對話列表|スレッド一覧|스레드 목록",
  undo: "Undo|撤销|復原|取り消す|실행 취소",
  redo: "Redo|重做|重做|やり直す|다시 실행",
  cancel: "Cancel|取消|取消|キャンセル|취소",
  clearHistory:
    "Clear model history|清空模型速度历史|清除模型速度記錄|モデル履歴を消去|모델 기록 지우기",
  moreOptions: "More settings|更多设置|更多設定|その他の設定|더 많은 설정",
  modified: "Modified|已修改|已修改|変更済み|변경됨",
  noChanges:
    "All settings are at their defaults|所有设置均为默认值|所有設定均為預設值|すべてデフォルト設定です|모든 설정이 기본값입니다",
  sampleMessage:
    "Summarize the changes in this project.|帮我总结一下这个项目最近的改动。|幫我整理這個專案最近的變更。|このプロジェクトの変更点をまとめて。|이 프로젝트의 변경 사항을 요약해 줘.",
  modelPicker: "Model picker|模型选择器|模型選擇器|モデル選択|모델 선택기",
  composerModule: "Composer & glow|输入框与流光|輸入框與流光|入力欄と光の効果|입력창 및 발광",
  sidebarModule: "Thread sidebar|会话侧栏|對話側欄|スレッドのサイドバー|스레드 사이드바",
  chatModule: "Messages & code|消息与代码|訊息與程式碼|メッセージとコード|메시지 및 코드",
  workspaceModule: "Workspace|工作区|工作區|ワークスペース|작업 공간",
  showModels: "Back to models|返回模型列表|返回模型清單|モデル一覧に戻る|모델 목록으로 돌아가기",
  clearSearch: "Clear search|清除搜索|清除搜尋|検索をクリア|검색 지우기",
  locateModel: "Find current model|查找当前模型|尋找目前的模型|現在のモデルを検索|현재 모델 찾기",
  effortLevels:
    "{count} effort levels|{count} 档推理|{count} 個推論等級|推論レベル {count} 段階|추론 {count}단계",
  fastMode: "Fast mode|快速模式|快速模式|高速モード|빠른 모드",
  codeLines: "{count} lines|{count} 行|{count} 行|{count} 行|{count}줄",
  foldCode: "Collapse code|收起代码|收合程式碼|コードを折りたたむ|코드 접기",
  pinColumn: "Pin first column|固定首列|固定第一欄|先頭列を固定|첫 번째 열 고정",
  expandCode: "Expand code|展开代码|展開程式碼|コードを展開|코드 펼치기",
  limitCode: "Restore height limit|恢复高度限制|還原高度限制|高さ制限を戻す|높이 제한 복원",
  showFullCode: "Show full height|展开到完整高度|展開到完整高度|全体を表示|전체 높이로 표시",
  enterFocus: "Focus on conversation|专注对话|專注對話|会話に集中|대화에 집중",
  leaveFocus: "Exit focus|退出专注|離開專注|集中表示を終了|집중 모드 종료",
  modules: "Enhancements|增强模块|增強模組|拡張機能|향상 기능",
  pickerHint:
    "Click the effort level to adjust it directly|点击推理档位可直接调整|點選推理等級即可調整|推論レベルをクリックして直接調整|추론 단계를 클릭해 바로 조절",
  chatHint:
    "Fold code and pin table columns|代码折叠与宽表格首列固定|摺疊程式碼與固定寬表格首欄|コードの折りたたみと表の先頭列固定|코드 접기 및 표 첫 열 고정",
  workspaceHint:
    "Focus view, panels and commands|专注对话、面板和命令菜单|專注對話、面板和指令選單|集中表示、パネル、コマンド|집중 모드, 패널, 명령",
  backToAppearance:
    "Back to appearance|返回外观设置|返回外觀設定|外観設定に戻る|모양 설정으로 돌아가기",
  viewWorkspace:
    "Preview workspace|查看实际效果|查看實際效果|ワークスペースで確認|작업 공간 미리 보기",
  currentLook: "Current appearance|当前外观|目前外觀|現在の外観|현재 모양",
  applyLook: "Apply|应用|套用|適用|적용",
  returnSettings: "Back to settings|返回设置|返回設定|設定に戻る|설정으로 돌아가기",
  fineTune: "Fine-tune|微调|微調|詳細設定|세부 조정",
  composerFine:
    "Glow, corners and voice button|光晕、圆角和语音按钮|光暈、圓角和語音按鈕|光彩、角丸、音声ボタン|빛 번짐, 모서리, 음성 버튼",
  sidebarFine:
    "Type, dividers and dates|字号、分隔线和日期|字級、分隔線和日期|文字、区切り線、日付|글자, 구분선 및 날짜",
  chatFine:
    "Text, bubbles and thinking|正文、气泡和思考块|內文、氣泡和思考區塊|本文、吹き出し、思考|본문, 말풍선 및 사고",
  sampleReply:
    "Updated the composer and sidebar styles in|已更新输入框和侧栏的样式，见|已更新輸入框和側欄的樣式，請見|入力欄とサイドバーのスタイルを更新しました。|입력창과 사이드바 스타일을 변경한 파일",
  orbInput: "Waiting for input|等待你的回答|等待你的回覆|入力待ち|입력 대기 중",
  categories: "Settings categories|设置分组|設定分組|設定カテゴリ|설정 카테고리",
  tabAll: "All|全部|全部|すべて|전체",
  themeColors: "Theme & colors|主题色与配色|主題色與配色|テーマカラー|테마 및 색상",
  motion: "Glow & motion|流光与动效|流光與動效|グローと動き|글로우 및 모션",
  navigation: "Sidebar|侧边栏优化|側邊欄優化|サイドバー最適化|사이드바 최적화",
  layoutSection: "Layout & reading|布局与阅读|佈局與閱讀|レイアウトと閲覧|레이아웃 및 읽기",
  codeAndTools: "Code & thinking|代码与思考|程式碼與思考|コードと思考|코드 및 사고",

  // Theme & Color options
  accentColor: "Plugin theme color|插件主题色|外掛主題色|プラグインテーマ色|플러그인 테마 색상",
  accentColorHint:
    "Applies to T3HUD highlights and palettes set to Theme color.|流光、粒子球、侧栏和气泡选择「跟随主题色」后会使用此颜色。|流光、粒子球、側欄和氣泡選擇「跟隨主題色」後會使用此顏色。|T3HUD の強調表示と「テーマ色」を選んだ配色に適用されます。|T3HUD 강조 색상과 ‘테마 색상’을 선택한 팔레트에 적용됩니다.",
  beamPalette:
    "Composer glow palette|输入框流光配色|輸入框流光配色|入力欄グロー配色|입력창 글로우 팔레트",
  beamColor:
    "Custom glow color|自定义流光颜色|自訂流光顏色|カスタムグロー色|사용자 지정 글로우 색상",
  sidebarPalette:
    "Sidebar motion color|侧栏动效颜色|側欄動效顏色|サイドバー動効カラー|사이드바 모션 색상",
  sidebarColor:
    "Custom sidebar motion color|自定义侧栏动效颜色|自訂側欄動效顏色|サイドバー動効カスタム色|사용자 지정 사이드바 모션 색상",
  bubblePalette:
    "User bubble color|用户气泡配色|使用者氣泡配色|ユーザー吹き出し配色|사용자 말풍선 색상",
  bubbleColor:
    "Custom bubble color|自定义气泡颜色|自訂氣泡顏色|カスタム吹き出し色|사용자 지정 말풍선 색상",
  tint: "User bubble tint strength|气泡着色强度|使用者氣泡著色強度|ユーザー吹き出しの濃さ|사용자 말풍선 색조 강도",

  // Palette names
  theme: "Theme color|跟随主题色|跟隨主題色|テーマ色|테마 색상",
  aurora: "Aurora|极光|極光|オーロラ|오로라",
  prism: "Prism|炫彩|炫彩|プリズム|프리즘",
  neon: "Cyber Neon|赛博霓虹|賽博霓虹|サイバーネオン|사이버 네온",
  sunset: "Sunset|落霞|落霞|サンセット|선셋",
  ocean: "Ocean|深海|深海|オーシャン|오션",
  custom: "Custom|自定义|自訂|カスタム|사용자 지정",
  emerald: "Emerald|翠绿|翠綠|エメラルド|에메랄드",
  sky: "Sky|天青|天青|スカイ|스카이",
  violet: "Violet|紫罗兰|紫羅蘭|バイオレット|바이올렛",
  amber: "Amber|琥珀|琥珀|アンバー|앰버",
  rose: "Rose|玫瑰红|玫瑰紅|ローズ|로즈",
  warm: "Warm|暖纸|暖紙|ウォーム|웜",

  // Glow & motion
  beamSpeed: "Glow speed|流光速度|流光速度|光の速度|발광 속도",
  intensity: "Glow intensity|流光强度|流光強度|光の強さ|발광 강도",
  thickness: "Glow width|流光线宽|流光線寬|光の太さ|발광선 두께",
  halo: "Outer glow|外层光晕|外層光暈|外側の光|바깥 광채",
  focusRing:
    "Highlight focused input|聚焦时高亮输入框|聚焦時醒目標示輸入框|入力時の枠を強調|입력창 포커스 강조",
  beamTheme:
    "Independent plugin theme|独立插件主题色|獨立外掛主題色|独立プラグインテーマ|독립 플러그인 테마",
  glow: "Composer glow while the session runs|会话运行时显示流光|對話執行時顯示流光|セッション実行中に入力欄の枠を光らせる|세션 실행 중 입력창 테두리 발광",
  glowPreviewCaption:
    "Live border beam preview|实时流光效果预览|即時流光效果預覽|リアルタイムグロープレビュー|실시간 글로우 미리보기",
  previewGlow:
    "Preview on composer (4s)|在输入框试看 4 秒|在輸入框試看 4 秒|入力欄で4秒試す|입력창에서 4초 미리보기",
  previewingGlow: "Previewing…|预览中…|預覽中…|プレビュー中…|미리보기 중…",

  // 3D particle orb & animation frame rate
  progressOrb:
    "3D task progress particle orb|显示任务粒子球|顯示任務粒子球|3D タスク進捗パーティクル球|3D 작업 진행 파티클 오브",
  progressOrbTitle: "Task progress|任务进度|任務進度|タスク進捗|작업 진행",
  orbPalette:
    "3D orb color palette|粒子球配色方案|粒子球配色方案|パーティクル球の配色|파티클 오브 팔레트",
  orbColor:
    "Custom 3D orb color|自定义粒子球颜色|自訂粒子球顏色|カスタム粒子球カラー|사용자 지정 오브 색상",
  orbPreviewCaption:
    "Live 3D particle morph preview · click a stage|实时 3D 粒子变形预览 · 点击切换形态|即時 3D 粒子變形預覽 · 點擊切換形態|3D パーティクル変形プレビュー・状態を選択|실시간 3D 파티클 변형 미리보기 · 단계 클릭",
  orbSolving: "Solving|思考推演|思考推演|思考推論|사고 추론",
  orbSearching: "Searching|检索查阅|檢索查閱|検索・調査|검색 조회",
  orbWorking: "Working|工具执行|工具執行|ツール実行|도구 실행",
  orbComposing: "Composing|生成回复|生成回覆|回答生成|답변 생성",
  orbCompacting: "Compacting context|压缩上下文|壓縮上下文|コンテキスト圧縮中|컨텍스트 압축 중",
  orbConnecting: "Connecting|待机连接|待機連接|接続・待機|연결 대기",
  orbWaiting: "Waiting for approval|等待审批|等待核准|承認待ち|승인 대기",
  orbIdle: "Ready|就绪待机|就緒待機|待機中|대기 중",
  orbSteps:
    "{completed} / {total} steps|已完成 {completed} / {total} 步|已完成 {completed} / {total} 步|{completed} / {total} ステップ|{completed} / {total} 단계",
  animationFps:
    "Animation frame rate cap|动效帧率上限|動效幀率上限|アニメーション FPS 上限|애니메이션 프레임 제한",

  // Sidebar optimizations
  sidebar:
    "Active thread animation|运行中会话动效|執行中對話動效|実行中スレッド動効|실행 중 스레드 모션",
  sidebarPreviewRunning: "Running session|运行中会话|執行中對話|実行中のセッション|실행 중인 세션",
  sidebarPreviewWaiting:
    "Waiting for approval|等待审批（自动琥珀色）|等待核准（自動琥珀色）|承認待ち（琥珀色）|승인 대기 (호박색)",
  projectColors:
    "Per-project color & gradient badges|按项目配色|依專案配色|プロジェクト別の配色とグラデーション|프로젝트별 자동 색상 및 그라데이션",
  selection: "Selected thread|当前会话样式|目前對話樣式|選択したスレッド|선택한 대화",
  sidebarDensity: "Sidebar density|列表密度|列表密度|サイドバー密度|사이드바 밀도",
  sidebarFolders:
    "Project folder styling|项目分组样式|專案分組樣式|プロジェクトフォルダ表示|프로젝트 폴더 스타일",
  projectThreadLimit:
    "Threads shown per project|每个项目默认显示条数|每個專案預設顯示條數|プロジェクトごとの表示件数|프로젝트당 기본 표시 수",
  projectLimitItems:
    "{count} threads|最多 {count} 条|最多 {count} 條|最大 {count} 件|최대 {count}개",
  projectLimitAll: "Expand all|全部展开|全部展開|すべて展開|모두 펼치기",
  folderShowMore:
    "Show {count} more|展开剩余 {count} 条|展開剩餘 {count} 條|残り {count} 件を表示|{count}개 더 보기",
  folderShowLess: "Show less|收起|收起|折りたたむ|접기",
  sidebarFilter:
    "Quick status filter bar|状态筛选栏|狀態篩選列|上部クイックフィルタバー|상단 빠른 상태 필터 바",
  sidebarDates:
    "Creation-date prefix (MM-DD)|标题前显示创建日期|標題顯示建立日期前綴|作成日プレフィックス (MM-DD)|생성 날짜 접두사 (MM-DD)",
  all: "Expand all|全部展开|全部展開|すべて展開|모두 펼치기",
  sidebarDividers: "Row divider lines|侧栏行分隔线|側欄行分隔線|区切り線を表示|행 구분선 표시",
  sidebarFontSize:
    "Sidebar text size|会话标题字号|對話標題字級|サイドバー文字サイズ|사이드바 글꼴 크기",
  rowRadius: "Row corners|侧栏行圆角|側欄列圓角|行の角丸|행 모서리",
  titleUnreadBadge:
    "Window title unread count|窗口标题显示待看数|視窗標題顯示待看數|タイトルバー未読件数|창 제목 미확인 배지",

  // Sidebar filter toolbar labels
  filterAll: "All|全部|全部|すべて|전체",
  filterRunning: "Running|运行中|執行中|実行中|실행 중",
  filterPinned: "Pinned|置顶|置頂|ピン留め|고정됨",
  filterAttention: "Unread|待看|待看|未読|미확인",
  collapseFolders:
    "Collapse all folders|收起全部项目分组|收起全部專案分組|すべてのフォルダを閉じる|모든 폴더 접기",
  expandFolders:
    "Expand all folders|展开全部项目分组|展開全部專案分組|すべてのフォルダを開く|모든 폴더 펼치기",
  filterEmpty:
    "No matching threads|当前筛选无匹配会话|目前篩選無符合對話|一致するスレッドなし|일치하는 스레드 없음",
  filterShowAll: "Show all|显示全部|顯示全部|すべて表示|모두 표시",

  // Layout optimizations
  compactLayout:
    "Compact chat layout|对话间距|對話間距|コンパクトチャット配置|컴팩트 채팅 레이아웃",
  headerStyle: "Chat header bar|顶栏样式|頂欄樣式|ヘッダーバー|상단 헤더 스타일",
  composerStyle: "Composer surface|输入框样式|輸入框樣式|入力欄スタイル|입력창 스타일",
  composerRadius: "Composer corners|输入框圆角|輸入框圓角|入力欄の角丸|입력창 모서리",
  hideVoiceButton:
    "Hide voice input button|隐藏输入框语音按钮|隱藏輸入框語音按鈕|音声入力ボタンを隠す|음성 입력 버튼 숨기기",
  messageLayout: "Message layout|回复样式|回覆樣式|メッセージ配置|메시지 레이아웃",
  bubbleRadius: "Message corners|用户气泡圆角|使用者氣泡圓角|吹き出しの角丸|말풍선 모서리",
  bubbleWidth:
    "Maximum bubble width|用户气泡最大宽度|使用者氣泡最大寬度|吹き出しの最大幅|말풍선 최대 너비",
  replyRule:
    "Accent line beside replies|答复侧边强调线|回覆側邊強調線|回答の横にラインを表示|답변 옆 강조선",
  lineHeight: "Line height|正文行高|內文行高|行の高さ|줄 높이",
  weight: "Text weight|正文字重|內文字重|文字の太さ|글자 굵기",

  // Code & thinking
  expandThinking:
    "Auto-expand thinking blocks|思考块默认展开|思考區塊預設展開|思考ブロックを自動展開|사고 블록 자동 펼치기",
  code: "Code|代码|程式碼|コード|코드",
  codeRadius: "Code block corners|代码块圆角|程式碼區塊圓角|コードブロックの角丸|코드 블록 모서리",
  codeMaxHeight:
    "Code block max height|代码块最大高度|長程式碼區塊折疊高度|コードブロック最大高|코드 블록 최대 높이",
  lineNumbers: "Code line numbers|代码行号|程式碼行號|コードの行番号|코드 줄 번호",
  inlineCode: "Tint inline code|行内代码着色|行內程式碼著色|インラインコードの色|인라인 코드 색상",

  // Option labels
  auto: "Automatic|自动|自動|自動|자동",
  off: "Off|关闭|關閉|オフ|끄기",
  sweep: "Sweep|底部扫光|底部掃光|スイープ|하단 스윕",
  inner: "Inner pulse|内发光脉冲|內發光脈衝|内側の光|내부 맥동",
  outer: "Outer pulse|外光晕脉冲|外光暈脈衝|外側の光|외부 맥동",
  border: "Border shimmer|环绕流光框|環繞流光框|枠シマー|테두리 쉬머",
  native: "T3 default|跟随 T3|跟隨 T3|T3 の設定|T3 기본값",
  stripe: "Accent line|强调线|強調線|ライン|강조선",
  tinted: "Tinted background|主题色底纹|主題色底紋|背景色|배경색",
  both: "Line and tint|强调线与底纹|強調線與底紋|ラインと背景色|선과 배경색",
  pill: "Elevated pill|立体胶囊|立體膠囊|立体ピル|입체 필",
  ultra: "Ultra compact|极致紧凑|極致緊湊|超コンパクト|초컴팩트",
  enhanced: "Enhanced divider|分组分割线与导轨|分組分割線與導軌|区切り線とガイド|구분선 및 가이드",
  card: "Card group|卡片分组|卡片分組|カードグループ|카드 그룹",
  glass: "Frosted glass|毛玻璃|毛玻璃|フロストガラス|반투명 유리",
  floating: "Floating card|悬浮阴影|懸浮陰影|フローティング|플로팅 카드",
  minimal: "Minimal flat|极简扁平|極簡扁平|ミニマル|미니멀 플랫",
  cards: "Reply cards|卡片回复|卡片回覆|カード表示|카드형 답변",
  editorial: "Editorial divider|书卷分隔线|書卷分隔線|エディトリアル|에디토리얼",

  // Presets & General
  settingsExport: "Export preferences|导出设置|匯出設定|設定を書き出す|설정 내보내기",
  settingsImport: "Import preferences|导入设置|匯入設定|設定を読み込む|설정 가져오기",
  settingsError:
    "Unable to read this settings file.|无法读取这份设置文件。|無法讀取這份設定檔。|この設定を読み込めません。|설정 파일을 읽을 수 없습니다.",
  imported: "Preferences imported|设置已导入|設定已匯入|設定を読み込みました|설정을 가져왔습니다",
  reset: "Reset|重置|重設|リセット|초기화",
  language: "Language|界面语言|介面語言|表示言語|언어",
  followT3:
    "Follow T3 ({locale})|跟随 T3 ({locale})|跟隨 T3 ({locale})|T3 に合わせる ({locale})|T3 설정 따름 ({locale})",
  enabled: "Appearance enhancements|外观增强|外觀增強|外観のカスタマイズ|화면 꾸미기",
  saveLook: "Save as preset|存为方案|存為方案|プリセットに保存|프리셋으로 저장",
  lookName: "Preset name|方案名称|方案名稱|プリセット名|프리셋 이름",
  save: "Save|保存|儲存|保存|저장",
  renameLook: "Rename preset|重命名方案|重新命名方案|名前を変更|프리셋 이름 변경",
  updateLook:
    "Update with current appearance|用当前外观更新|以目前外觀更新|現在の外観で更新|현재 모양으로 업데이트",
  deleteLook: "Delete preset|删除方案|刪除方案|プリセットを削除|프리셋 삭제",
  moreLookActions: "Manage {name}|管理「{name}」|管理「{name}」|「{name}」を管理|{name} 관리",
  lookExists:
    "A preset already has this name.|已有同名方案，请换个名称。|已有同名方案，請換個名稱。|同じ名前のプリセットがあります。|같은 이름의 프리셋이 있습니다.",
  lookError:
    "Couldn’t save presets. Try again.|方案保存失败，请重试。|方案儲存失敗，請再試一次。|プリセットを保存できませんでした。もう一度お試しください。|프리셋을 저장하지 못했습니다. 다시 시도하세요.",
  gradient: "Gradient|三色渐变|三色漸層|グラデーション|그라데이션",
  beamStartColor: "Start color|起始色|起始色|開始色|시작 색상",
  beamMiddleColor: "Middle color|中间色|中間色|中間色|중간 색상",
  beamEndColor: "End color|结束色|結束色|終了色|끝 색상",
  beamReverse: "Reverse glow direction|反向流光|反向流光|光の向きを反転|발광 방향 반전",
  presets: "Presets|外观预设|外觀預設|プリセット|프리셋",
  soft: "Vivid|默认主题|預設主題|標準テーマ|기본 테마",
  compact: "Compact|紧凑高效|緊湊高效|コンパクト|컴팩트",
  reading: "Warm Paper|暖纸书卷|暖紙書卷|読書|따뜻한 읽기",
  mineral: "Mineral|莫兰迪矿物|莫蘭迪礦物|ミネラル|미네랄",
  messages: "Messages|消息样式|訊息樣式|メッセージ|메시지",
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
