import { translations } from "./i18n.ts";

export const reviewLabels = translations({
  handoffTab: "Handoff note|交接稿|交接稿|引き継ぎメモ|인계 메모",
  from: "From turn|起始轮次|起始回合|開始ターン|시작 턴",
  through: "Through turn|截止轮次|截止回合|終了ターン|마지막 턴",
  title: "Thread navigator|会话速查|對話速查|スレッドナビ|대화 탐색기",
  rounds: "Turns|轮次|回合|ターン|턴",
  files: "Files|文件|檔案|ファイル|파일",
  saved: "Bookmarks|收藏|收藏|ブックマーク|북마크",
  save: "Bookmark turn|收藏本轮|收藏本回合|ターンを保存|턴 북마크",
  remove: "Remove bookmark|取消收藏|取消收藏|ブックマークを削除|북마크 삭제",
  label: "Bookmark name|收藏名称|收藏名稱|ブックマーク名|북마크 이름",
  saveError:
    "Could not save bookmarks.|无法保存收藏。|無法儲存收藏。|ブックマークを保存できません。|북마크를 저장할 수 없습니다.",
  emptySaved:
    "Bookmark a turn to find it across chats.|收藏任意一轮，就能在这里跨会话查找。|收藏任意回合，即可在此跨對話查找。|ターンを保存すると、ここでスレッドをまたいで探せます。|턴을 북마크하면 여러 대화에서 찾을 수 있습니다.",
  search: "Search this list|搜索当前列表|搜尋目前清單|リスト内を検索|목록 검색",
  noMatch: "No results|没有结果|沒有結果|結果なし|결과 없음",
  jump: "Jump to turn|定位原文|定位原文|ターンに移動|턴으로 이동",
  jumpFailed:
    "Turn unavailable in the timeline. Read the text here.|时间线暂时无法定位这一轮，可在此查看原文。|時間軸暫時找不到此回合，可在此閱讀原文。|タイムラインにないため、ここで内容を確認してください。|타임라인에서 해당 턴을 찾지 못했습니다. 여기에서 내용을 확인하세요.",
  latest: "Copy last answer|复制最后一条答复|複製最後一則回覆|最後の回答をコピー|마지막 답변 복사",
  copyAnswer: "Copy answer|复制答复|複製回覆|回答をコピー|답변 복사",
  copyTurn: "Copy Q&A|复制本轮问答|複製本回合問答|質問と回答をコピー|질문과 답변 복사",
  handoff: "Copy handoff|复制交接摘要|複製交接摘要|引き継ぎメモをコピー|인계 메모 복사",
  failures: "Failed commands only|仅失败命令|僅失敗指令|失敗したコマンドのみ|실패한 명령만",
  openWith: "Open with|打开方式|打開方式|アプリで開く|다음으로 열기",
  fileError:
    "Could not open file.|无法打开文件。|無法打開檔案。|ファイルを開けません。|파일을 열 수 없습니다.",
  path: "Copy file path|复制文件路径|複製檔案路徑|ファイルパスをコピー|파일 경로 복사",
  reveal:
    "Show in file manager|在文件管理器中显示|在檔案管理員中顯示|ファイルマネージャーで表示|파일 관리자에서 보기",
  emptyAnswer:
    "No final answer yet.|尚无最终答复。|尚無最終回覆。|最終回答はまだありません。|아직 최종 답변이 없습니다.",
  inspect: "Review this turn|查看本轮内容|檢視本回合內容|このターンを確認|이 턴 보기",
  refresh: "Refresh|刷新|重新整理|更新|새로고침",
  close: "Close|关闭|關閉|閉じる|닫기",
  failed: "Failed|失败|失敗|失敗|실패",
  name: "Save|保存|儲存|保存|저장",
});
