import { translations } from "./i18n.ts";

export const deviceMessages = translations({
  title: "Usage by device|多设备用量|多裝置用量|デバイス別の使用量|기기별 사용량",
  today: "Today|今天|今天|今日|오늘",
  week: "This week|本周|本週|今週|이번 주",
  seven: "Last 7 days|近 7 天|近 7 天|過去7日間|최근 7일",
  thirty: "Last 30 days|近 30 天|近 30 天|過去30日間|최근 30일",
  import: "Import JSON|导入 JSON|匯入 JSON|JSON を読み込む|JSON 가져오기",
  folder:
    "Import shared folder|导入共享目录|匯入共享資料夾|共有フォルダーを読み込む|공유 폴더 가져오기",
  export: "Export JSON|导出 JSON|匯出 JSON|JSON を書き出す|JSON 내보내기",
  remove: "Remove|移除|移除|削除|삭제",
  confirm:
    "Remove all saved days for {id} from this device?|从本机移除 {id} 所有已保存的日期？|從本機移除 {id} 所有已儲存的日期？|この端末から {id} の保存済みデータをすべて削除しますか？|이 기기에서 {id}의 저장된 데이터를 모두 삭제할까요?",
  refresh: "Refresh|刷新|重新整理|更新|새로고침",
  cancel: "Cancel|取消|取消|キャンセル|취소",
  cancelled: "Cancelled|已取消|已取消|キャンセル済み|취소됨",
  loading: "Reading…|读取中…|讀取中…|読み込み中…|읽는 중…",
  failed: "Read failed|读取失败|讀取失敗|取得失敗|읽기 실패",
  offline: "Offline|离线|離線|オフライン|오프라인",
  noLive:
    "No connected environments. You can still use local JSON files.|没有已连接的环境，仍可使用本地 JSON 文件。|沒有已連線的環境，仍可使用本機 JSON 檔案。|接続中の環境がありません。ローカルの JSON は利用できます。|연결된 환경이 없습니다. 로컬 JSON 파일을 사용할 수 있습니다.",
  imported: "Imported|已导入|已匯入|インポート済み|가져옴",
  saved:
    "{id} · {n} days updated|{id} · 已更新 {n} 天|{id} · 已更新 {n} 天|{id} · {n} 日分を更新|{id} · {n}일 업데이트됨",
  own: "Already from this installation. Nothing added.|文件来自当前安装，未重复导入。|檔案來自目前安裝，未重複匯入。|この端末のファイルのため追加しませんでした。|이 설치에서 만든 파일이므로 추가하지 않았습니다.",
  invalid:
    "Invalid or unsupported T3HUD JSON.|文件无效或 T3HUD JSON 版本不兼容。|檔案無效或 T3HUD JSON 版本不相容。|無効または未対応の T3HUD JSON です。|유효하지 않거나 지원하지 않는 T3HUD JSON입니다.",
  storage:
    "Cannot read or save local summaries. Check storage and available space.|无法读写本机汇总，请检查存储权限和剩余空间。|無法讀寫本機彙總，請檢查儲存權限與剩餘空間。|ローカル集計を読み書きできません。権限と空き容量を確認してください。|로컬 요약을 읽거나 저장할 수 없습니다. 권한과 남은 공간을 확인하세요.",
  limit:
    "Limit reached. Up to 16 imports, 366 days per source, 128 models per day and 1 MiB total.|超出限制。最多 16 个导入来源，每个来源 366 天，每天 128 个模型，共 1 MiB。|超出限制。最多 16 個匯入來源，每個來源 366 天，每天 128 個模型，共 1 MiB。|上限は16件、各ソース366日、1日128モデル、合計1 MiBです。|최대 16개 출처, 출처별 366일, 일별 128개 모델, 총 1 MiB까지 지원합니다.",
  zone: "This source already has data in another time zone. Remove it before switching.|该来源已有其他时区的数据，请先移除原有数据再切换。|此來源已有其他時區的資料，請先移除原有資料再切換。|このソースの別の時間帯のデータを削除してから切り替えてください。|다른 시간대의 기존 데이터를 먼저 삭제하세요.",
  timeZone: "Time zone|时区|時區|タイムゾーン|시간대",
  otherZone:
    "Different time zone · excluded|时区不同 · 未计入|時區不同 · 未計入|別の時間帯 · 対象外|다른 시간대 · 제외됨",
  coverage:
    "{n}/{total} days|覆盖 {n}/{total} 天|涵蓋 {n}/{total} 天|{n}/{total} 日分|{n}/{total}일 포함",
  partial: "Partial coverage|覆盖不完整|涵蓋範圍不完整|一部のみ|일부만 포함",
  incomplete: "Incomplete scan|扫描不完整|掃描不完整|スキャン未完了|스캔 불완전",
  filtered: "T3 model filter|T3 已筛选模型|T3 已篩選模型|T3 モデル絞り込み|T3 모델 필터 적용됨",
  refreshing:
    "Scanning · refresh later|扫描中 · 稍后刷新|掃描中 · 稍後重新整理|スキャン中 · 後で更新|스캔 중 · 나중에 새로고침",
  access:
    "Check access in T3 Usage|请在 T3 用量页检查权限|請在 T3 用量頁檢查權限|T3 の使用量で権限を確認|T3 사용량에서 권한 확인",
  missing: "No source found|未找到数据源|找不到資料來源|ソースなし|출처 없음",
  warning:
    "Some dates or sources are unavailable, still scanning, restricted or filtered by T3. Totals include only reported counts.|部分日期或来源缺失、扫描中、访问受限或受 T3 模型筛选影响，仅统计已返回的用量。|部分日期或來源缺失、掃描中、存取受限或受 T3 模型篩選影響，僅統計已回報的用量。|日付やソースの欠落、スキャン中、権限制限、T3 の絞り込みがあるため、取得分のみ合計します。|일부 날짜나 출처의 누락, 스캔 진행, 권한 제한 또는 T3 필터로 인해 보고된 사용량만 합산합니다.",
  scope:
    "Select devices to combine. If two environments share usage files, select just one.|勾选设备合计用量。若多个环境共用同一份用量文件，请只选一个。|勾選裝置合計用量。若多個環境共用同一份用量檔案，請只選一個。|合算するデバイスを選択します。使用量ファイルを共有する環境は1つだけ選択してください。|합산할 기기를 선택하세요. 사용량 파일을 공유하는 환경은 하나만 선택하세요.",
  privacy:
    "Export one environment for the full period. JSON contains a random source ID, time zone, dates, read times, coverage and model counts. Custom model names appear as hashes. Imports stay on this device.|按整个时段导出单个环境。JSON 仅含随机来源编号、时区、日期、读取时间、覆盖状态和模型计数，自定义模型名以哈希值显示。导入仅保存在本机。|按整個時段匯出單一環境。JSON 僅含隨機來源編號、時區、日期、讀取時間、涵蓋狀態和模型計數，自訂模型名稱以雜湊值顯示。匯入僅保存在本機。|選択期間全体を環境ごとに出力します。JSON はランダムなソース ID、時間帯、日付、取得時刻、集計状態、モデル別件数のみです。独自モデル名はハッシュ化し、インポートは端末内に保存します。|전체 기간을 환경별로 내보냅니다. JSON에는 임의 출처 ID, 시간대, 날짜, 조회 시각, 수집 상태와 모델별 수치만 포함됩니다. 사용자 지정 모델명은 해시로 표시되며 가져온 데이터는 이 기기에만 저장됩니다.",
  policy:
    "Overlapping days count once. Complete days take priority, then newer reads.|重叠日期只计一次，优先采用完整数据，其次采用较新的读取结果。|重疊日期只計一次，優先採用完整資料，其次採用較新的讀取結果。|同じ日は1回だけ集計し、完全なデータ、次に新しいデータを優先します。|겹치는 날짜는 한 번만 집계하며 완전한 데이터, 다음으로 최신 데이터를 우선합니다.",
  total: "Total|合计|合計|合計|합계",
  day: "Day|日期|日期|日付|날짜",
  period: "Period|时段|期間|期間|기간",
  allModels: "All models|全部模型|全部模型|全モデル|전체 모델",
  noData:
    "No data for this selection.|所选范围内没有数据。|所選範圍內沒有資料。|選択範囲にデータがありません。|선택한 범위에 데이터가 없습니다.",
  records: "Records|记录数|紀錄數|件数|기록 수",
  model: "Model|模型|模型|モデル|모델",
  tokens: "Tokens|Token 数|Token 數|トークン|토큰",
  input: "Uncached input|未缓存输入|未快取輸入|非キャッシュ入力|비캐시 입력",
  read: "Cache read|缓存读取|快取讀取|キャッシュ読取|캐시 읽기",
  write: "Cache write|缓存写入|快取寫入|キャッシュ書込|캐시 쓰기",
  output: "Output|输出|輸出|出力|출력",
});
