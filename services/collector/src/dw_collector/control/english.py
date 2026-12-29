"""The English of the window, by the Korean in the code.

test_control_lang.py fails for a sentence that is missing here, for one that is
no longer used, and for one whose `{names}` differ.
"""

from __future__ import annotations

from dw_collector.control.english_jobs import JOBS_IN_ENGLISH

AUTOMATION = {
    "콜렉터 제어": "Collector Control",
    "자동화": "Automation",
    "수집": "Collection",
    ".env의 DW_SQLITE_PATH를 찾지 못해 자동화를 다룰 수 없습니다.": (
        "DW_SQLITE_PATH was not found in .env, so the automation cannot be controlled."
    ),
    # -- tables
    "기본": "Default",
    "간격(분)마다": "Every (minutes)",
    "정한 시각마다": "At set times",
    "켬": "On",
    "이름": "Name",
    "하는 일": "What it does",
    "시간표": "Timetable",
    "다음": "Next",
    "마지막 실행": "Last run",
    "확인할 것": "To check",
    "상태": "Status",
    "작업": "Job",
    "시각": "Time",
    "내용": "Details",
    "끝난 시각": "Ended",
    "결과": "Result",
    "연속": "In a row",
    # -- the account
    "항목": "Entry",
    "사용할 값": "Value to use",
    "스캔으로 읽은 값": "Read by the scan",
    "쓰는 곳": "Used by",
    "모든 루틴": "All routines",
    "서버": "Server",
    "에너지 1 회복 (초)": "Seconds per energy",
    "랠리, 레이더, 보스": "Rallies, radar, boss",
    "1번 펫 스킬 쿨타임 (시간)": "Pet skill 1 cooldown (hours)",
    "펫 스킬. 비우면 1번은 안 씀": "Pet skills. Empty: no. 1 is not used",
    "레이더 저장 한도": "Radar storage limit",
    "레이더. 게임의 레이더 화면에서 확인": "Radar. See the game's radar screen",
    "{n}부대 좀비 레벨": "Squad {n} zombie level",
    "비우면 안 보냄": "Empty: not sent out",
    "지도 스캔할 서버": "Servers to map-scan",
    "비우면 자기 서버": "Empty: its own server",
    "읽은 값 채우기": "Fill in what was read",
    "저장": "Save",
    "되돌리기": "Undo",
    "직접 입력": "enter it yourself",
    "직접 입력 (레이더 {level}레벨)": "enter it yourself (radar level {level})",
    "영웅 5명이 아님": "not 5 heroes",
    "못 읽음": "not read",
    "아직 스캔하지 않았습니다.": "Not scanned yet.",
    "{at:%m/%d %H:%M} 로그인 기준": "From the login of {at:%m/%d %H:%M}",
    # -- the switches and the job chosen
    "BlueStacks 창": "BlueStacks window",
    "창 열기": "Open window",
    "계정 스캔": "Scan account",
    "이 창에서 자동화 허용": "Allow automation in this window",
    "작업 설정": "Job settings",
    "계정마다 따로": "Each account its own",
    "모든 계정이 같이": "Shared by all accounts",
    "켬/끔, 시간표, 세부 설정이 해당됩니다. 계정 정보와 한 번 예약은 늘 계정마다 따로입니다.": (
        "On/off, timetable and options. The account's entry and one-time runs are always its own."
    ),
    "{window!r} 창의 켬/끔, 시간표, 세부 설정을 이 PC의 모든 창에 씁니다. "
    "스캔도 들어갑니다.\n"
    "창마다 정해 둔 것은 그대로 보관하고, '계정마다 따로'를 고르면 다시 씁니다.": (
        "Every window of this PC will use the on/off, timetables and options of {window!r}, "
        "scans too.\n"
        "What each window had is kept, and used again with 'Each account its own'."
    ),
    "먼저 표에서 항목을 고르세요.": "Choose a line of the table first.",
    "전체 일시 정지": "Pause everything",
    "프로그램을 닫아도 계속 돌기": "Keep running when this program is closed",
    "루틴 · 스캔": "Routines · scans",
    "계정 정보": "Account",
    "작업 현황": "Queue and history",
    "직접 실행한 기록": "Runs started here",
    "선택한 항목": "Selected",
    "표에서 항목을 고르면 하는 일을 설명합니다. '켬' 칸을 누르면 켜고 끕니다.": (
        "Choose a line to see what it does. Click its 'On' cell to switch it."
    ),
    "설정 저장": "Save settings",
    "한 번 예약": "Run once at",
    "예약 추가": "Add",
    "예약 모두 취소": "Cancel all",
    "실패 해제": "Clear failures",
    "지금 실행": "Run now",
    "시각은 이 PC의 시간이고, 여러 개면 쉼표로 나눕니다. 예: 09:30, 21:10."
    " 루틴은 정한 시각부터 1시간 동안 할 일을 합니다."
    " 한 번 예약은 21:10 또는 12-25 21:10처럼 적고, 꺼진 항목도 그때는 합니다.": (
        "Times are this PC's; separate several with commas, e.g. 09:30, 21:10."
        " A routine works for 1 hour from its set time."
        " Write a one-time run as 21:10 or 12-25 21:10; it also runs for a job that is off."
    ),
    " (쓰는 정보: {needs})": " (uses: {needs})",
    "{about} (기본 {default})": "{about} (default {default})",
    "실행 중 · 대기 · 예정": "Running · waiting · coming",
    "선택한 작업 빼기": "Take the chosen one out",
    "이번 차례만 건너뜁니다. 계속 안 하려면 '루틴 · 스캔' 탭에서 끄세요.": (
        "Leaves out this turn only. To stop a job for good, switch it off under 'Routines · scans'."
    ),
    "지금 하고 있는 작업은 뺄 수 없습니다.": "What runs now cannot be taken out.",
    "{job}: 이 PC에서는 이 요청을 스캔하지 않습니다.": (
        "{job}: this PC will not scan it for this request."
    ),
    "{job}: '루틴 · 스캔' 탭에서 끄세요. 켜져 있으면 계속 돕니다.": (
        "{job}: switch it off under 'Routines · scans'; while it is on it keeps going."
    ),
    "{job}: 이미 대기줄에 없습니다.": "{job}: it is not in the queue any more.",
    "{job}: 뺐습니다.": "{job}: taken out.",
    "{job}: 이번에는 건너뜁니다. 다음은 {at}.": "{job}: left out this time. Next: {at}.",
    "끝난 작업 (최신이 위, 같은 결과가 이어지면 한 줄)": (
        "Finished (newest first; the same result in a row is one line)"
    ),
    "이 프로그램에서 시작한 실행의 출력입니다."
    " 예약 작업이 스스로 한 것은 '작업 현황'에 나옵니다.": (
        "The output of runs started from this program."
        " What the scheduled tasks did is under 'Queue and history'."
    ),
    # -- the banner
    "실행 중": "running",
    "꺼짐": "off",
    "전체 일시 정지 중: 예약과 지금 실행도 하지 않습니다.": (
        "Everything is paused, one-time runs and 'Run now' too."
    ),
    "아직 모르는 계정입니다. 계정 스캔과 저장을 해야 루틴이 돕니다.": (
        "Unknown account. The routines run once it is scanned and its entry is saved."
    ),
    "이 창에서는 자동화가 허용되지 않았습니다.": "Automation is not allowed in this window.",
    "BlueStacks 창이 꺼져 있어, 대기 중인 작업은 창을 열어야 시작합니다.": (
        "The BlueStacks window is closed; waiting jobs start once it is open."
    ),
    "이 PC에는 Windows 작업이 없어, 이 프로그램이 켜져 있는 동안만 자동으로 돕니다.": (
        "This PC has no Windows task for it: the automation runs only while this program is open."
    ),
    "이 프로그램이 켜져 있는 동안만 자동으로 돕니다.": (
        "The automation runs only while this program is open."
    ),
    "설정 파일을 읽지 못해 자동화가 멈춰 있습니다: {why}": (
        "The automation stands still, because its settings cannot be read: {why}"
    ),
    # -- questions and answers
    "이미 열려 있습니다.": "It is already open.",
    "이 PC에서 그 이름의 BlueStacks를 찾지 못했습니다.": (
        "No BlueStacks of that name was found on this PC."
    ),
    "Windows에 2분마다 도는 예약 작업을 만듭니다. 관리자 승인 창이 뜹니다.\n"
    "그 뒤로는 이 프로그램을 닫아도 자동화가 계속 돕니다.": (
        "This makes a Windows task that runs every 2 minutes. Windows will ask for an"
        " administrator.\nAfter that the automation goes on with this program closed."
    ),
    "예약 작업을 만들지 못했습니다. '직접 실행한 기록'에서 이유를 확인하세요.": (
        "The Windows task could not be made. 'Runs started here' says why."
    ),
    "{window!r} 창의 계정을 자동으로 조작합니다.\n"
    "자동화는 게임 규정에 걸려 계정이 제재될 수 있습니다. 켤까요?": (
        "This plays the account in window {window!r} automatically.\n"
        "Automation may break the game's rules and get the account penalised. Allow it?"
    ),
    "{job}: 설정을 저장했습니다.": "{job}: settings saved.",
    "이 항목은 켜고 끄기만 할 수 있습니다.": "This one can only be switched on and off.",
    "{job}: 실패 기록을 지우고 다시 켰습니다.": "{job}: failures cleared, and on again.",
    "먼저 계정 스캔을 하세요.": "Scan the account first.",
    "계정 정보를 저장했습니다.": "The account's entry is saved.",
    "게임을 다시 시작해서 새로 읽을까요?\n'아니오'면 마지막 로그인에서 읽습니다.": (
        "Restart the game and read it anew?\n'No' reads the last login."
    ),
    "이 창의 게임을 한 번 다시 시작해서 어느 계정인지 읽습니다.\n"
    "캡처가 켜져 있어야 하고, 몇 분 걸립니다.": (
        "This restarts the game in this window once, to read which account it is.\n"
        "Capture must be on. It takes a few minutes."
    ),
    "읽었습니다. 계정 이름을 확인하고 '읽은 값 채우기', '저장'을 누르세요.": (
        "Done. Check the account's name, then press 'Fill in what was read' and 'Save'."
    ),
    "전체 일시 정지를 먼저 푸세요.": "Everything is paused. Resume it first.",
    "이 창의 자동화를 먼저 허용하세요.": "Allow automation in this window first.",
    "계정 정보에 {needs}을(를) 먼저 적으세요.": "First fill in the account's entry: {needs}.",
    "자동 실행": "Automatic run",
    "예약 작업 만들기": "Make the Windows task",
    "관리자 승인을 기다립니다.": "Waiting for an administrator's approval.",
    "다른 실행이 화면을 쓰고 있으면 끝날 때까지 기다립니다.": (
        "If another run has the screen, it waits for that to end."
    ),
    "{job}: 이미 실행 중입니다.": "{job}: already running.",
    "{job}: 시작했습니다. {note}": "{job}: started. {note}",
    "{job}: 끝났습니다.": "{job}: finished.",
    "{job}: 실패했습니다.": "{job}: failed.",
}

#: control/model.py
MODEL = {
    "부대별 좀비 레벨": "zombie level per squad",
    "에너지 회복 시간": "energy recovery time",
    "1번 펫 스킬 쿨타임": "pet skill 1 cooldown",
    "펫 스킬 쿨타임": "Pet skill cooldown",
    "스캔할 서버": "Servers to scan",
    "{n}부대 레벨": "Squad {n} level",
    "매시 {at:%M}분": "Hourly at :{at:%M}",
    "매일 {at:%H:%M}": "Daily at {at:%H:%M}",
    "매일 {times}": "Daily at {times}",
    "{at:%H:%M}부터 {hours}시간마다": "Every {hours} hours from {at:%H:%M}",
    "{n}분마다": "Every {n} minutes",
    "{n}시간마다": "Every {n} hours",
    "Windows 작업의 시각": "When its Windows task runs",
    " + 예약 {times}": " + once {times}",
    "곧": "soon",
    "실패로 꺼짐": "Switched off by failures",
    "실패로 꺼짐: {why}": "Switched off by failures: {why}",
    "{needs} 입력 필요": "Needs: {needs}",
    "쉘터 건물 배치가 콜렉터와 같아야 함": "Needs the collector's shelter layout",
    "차례 대기": "waiting",
    "예정": "coming",
    "{at:%H:%M}부터": "since {at:%H:%M}",
    "{at:%H:%M} 요청": "asked {at:%H:%M}",
    "웹사이트에서 요청한 스캔입니다. 루틴보다 먼저 합니다.": (
        "A scan asked for on the website. It goes before the routines."
    ),
    "지도 스캔 {server}": "Map scan {server}",
    "지도 스캔 {server} (웹 요청)": "Map scan {server} (website)",
    "게임 다시 시작": "Restart the game",
    "BlueStacks 창 다시 시작": "Restart the BlueStacks window",
    "지도 화면으로 가기": "Go to the map",
    "완료": "Done",
    "실패": "Failed",
    "본계정 창입니다. 자동화가 게임이나 BlueStacks를 다시 시작하면 "
    "다른 기기에서 하던 접속이 끊깁니다.": (
        "This is the main account's window. When automation restarts the game or BlueStacks, "
        "a session on another device is cut off."
    ),
    "{windows} 창과 같은 서버입니다. 에너지나 이미 받은 보상을 서로 바꿔 읽을 수 있습니다.": (
        "Same server as {windows}. Energy or rewards already claimed may be read as the other's."
    ),
    "간격은 {n}분 이상의 숫자로 적으세요.": (
        "Write the interval as a number of {n} minutes or more."
    ),
    "시각은 09:30, 21:10 처럼 적으세요.": "Write times like 09:30, 21:10.",
    "예약은 21:10 또는 12-25 21:10 처럼 적으세요.": (
        "Write a one-time run like 21:10 or 12-25 21:10."
    ),
    "이미 지난 시각입니다.": "That time has passed.",
    "UID는 숫자입니다.": "A UID is a number.",
    "{what}: {low:g}에서 {high:g} 사이의 숫자로 적으세요.": (
        "{what}: write a number from {low:g} to {high:g}."
    ),
    "{what}: 숫자로 적으세요.": "{what}: write a number.",
}

#: console/
COLLECTION = {
    "동작": "Actions",
    "BlueStacks 시작": "Start BlueStacks",
    "Dark War 시작": "Start Dark War",
    "수집 시작": "Start collection",
    "수집 중지": "Stop collection",
    "대시보드 열기": "Open dashboard",
    "Docker 시작 (로컬 스택)": "Start Docker (local stack)",
    "저널 정리…": "Prune journal…",
    "남길 날수": "keep days",
    "세션": "Session",
    "찾기": "Find",
    "활동": "Activity",
    # -- status
    "설정 파일": "Config",
    "저널": "Journal",
    "마지막 관측": "Last observation",
    "업로드 대기열": "Outbox",
    "캡처 파일": "Capture files",
    "지연": "Latency",
    "멈춤": "stopped",
    "대기 (안 돌고 있음)": "ready (not running)",
    "사용 안 함": "disabled",
    "등록 안 됨": "missing",
    "알 수 없음": "unknown",
    "BlueStacks에 연결할 수 없음": "cannot reach the emulator",
    ".env를 찾지 못함 - 경로는 기본값": "no .env found - paths are defaults",
    "없음 ({path})": "missing ({path})",
    "관측 {n:,}개 · 명령 {commands}종": "{n:,} observations · {commands} commands",
    "아직 없음": "none yet",
    "대기 {pending:,} · 보냄 {sent:,}": "{pending:,} pending · {sent:,} sent",
    "알 수 없음 - 등록된 작업이 없음": "unknown - no registered tasks found",
    "길어야 약 {n}초": "~{n}s worst case",
    "{n:.0f}초 전": "{n:.0f}s ago",
    "{n:.0f}분 전": "{n:.0f}m ago",
    "{n:.1f}시간 전": "{n:.1f}h ago",
    "{n:.1f}일 전": "{n:.1f}d ago",
    # -- session
    "세션 시작": "Start session",
    "끝내고 올리기": "Stop and sync",
    "세션 없음": "not recording",
    "마무리하는 중…": "finishing…",
    "수집은 세션과 상관없이 돕니다. 세션은 열려 있는 동안 들어온 것을 세고,\n"
    "끝낼 때 캡처 파일을 마저 읽어 업로드까지 기다립니다.\n"
    "그래서 여기 나온 숫자는 대시보드에 실제로 올라간 것입니다.": (
        "Collection runs whether or not a session is open. This counts what arrives\n"
        "while it is, and on Stop it flushes the capture ring and waits for the\n"
        "upload so the figures are what reached the dashboard."
    ),
    "오류: 저널이 없습니다: {path}": "error: no journal at {path}",
    "세션을 시작했습니다": "session started",
    "세션을 마쳤습니다": "session finished",
    "세션 {n:.1f}분째 · 관측 {total:,}개": "recording {n:.1f} min · {total:,} observations",
    "아직 들어온 것이 없습니다 (캡처 파일은 60초마다 닫힙니다)": (
        "nothing has arrived yet (the ring closes every 60s)"
    ),
    "모두 올라감": "delivered",
    "대기 중, 아직 클라우드에 없음": "queued, not yet in the cloud",
    "세션 {n:.1f}분": "session of {n:.1f} min",
    "  관측 {n:,}개, 명령 {commands}종": "  {n:,} observations in {commands} commands",
    "  끝낼 때 읽은 캡처 파일 {n}개": "  {n} capture file(s) read on stop",
    "  업로드: 대기 {pending:,} · 보냄 {sent:,}": "  outbox: {pending:,} pending · {sent:,} sent",
    "캡처 폴더가 없습니다: {path}": "no capture directory at {path}",
    "아직 캡처 파일이 없습니다": "no capture files yet",
    "캡처 파일이 닫히기를 기다리는 중 ({n}초 남음)": (
        "waiting for the capture file to close ({n}s left)"
    ),
    "캡처 파일이 넘어가지 않았습니다. dumpcap이 돌고 있나요?": (
        "the capture file did not roll. Is dumpcap running?"
    ),
    "새 캡처 파일을 읽는 중": "reading the new capture files",
    "ingest가 {code}로 끝났습니다: {why}": "ingest exited {code}: {why}",
    "업로드가 끝나기를 기다리는 중": "waiting for sync to drain the outbox",
    "보낼 행 {n:,}개 남음": "{n:,} rows still to send",
    "행 {n:,}개가 아직 대기 중입니다. 곧 올라가지만 지금은 클라우드에 없습니다": (
        "{n:,} rows are still queued. They will sync, but are not in the cloud yet"
    ),
    # -- find
    "캡처 파일 선택…": "Choose capture…",
    "선택한 파일 없음": "no file chosen",
    "UID 또는 이름": "UID or name",
    "UID는 바뀌지 않는 16자리 숫자라 가장 확실합니다. 이름에는 이모지나 비슷하게\n"
    "생긴 글자가 섞여 붙여넣기가 잘 안 될 수 있습니다.\n"
    "여기서 찾은 것은 저널에 쓰지 않습니다.": (
        "A UID is the handle: sixteen digits that do not change. Names carry emoji\n"
        "and lookalike characters, and the player worth hunting is the one whose\n"
        "name will not paste cleanly. Nothing here is written to the journal."
    ),
    "찾아볼 캡처 파일": "Capture to search",
    "모든 파일": "All files",
    "먼저 캡처 파일을 고르세요.": "Choose a capture first.",
    "UID나 이름의 일부를 적으세요.": "Type a UID, or a piece of a name.",
    "{name} 읽는 중…": "reading {name}…",
    "{name}에서 찾기를 마쳤습니다": "searched {name}",
    "타일이 하나도 없음": "no tiles at all",
    "이 캡처의 타일 {n}개, 범위: {covers}.": "{n} tile(s) in this capture, covering {covers}.",
    "이름 없음": "unnamed",
    "  {name}  위치 {x}, {y}  서버 {server}": "  {name}  at {x}, {y}  server {server}",
    "  이 캡처에는 {needle!r}에 맞는 것이 없습니다.": (
        "  nothing matching {needle!r} in this capture."
    ),
    "  이 캡처는 위에 적힌 범위만 읽었습니다. 찾는 기지가 그 밖에 있었다면\n"
    "  있는지 없는지 알 수 없습니다. 그 땅을 지나가며 다시 캡처하세요.": (
        "  This capture only read the box above. If the base you want was\n"
        "  outside it, the capture cannot say anything about it either way -\n"
        "  pan over that ground and capture again."
    ),
    # -- actions
    "오류: {kind}: {why}": "error: {kind}: {why}",
    "시작: {tasks}": "start: {tasks}",
    "중지: {tasks}": "stop: {tasks}",
    "{url} 여는 중": "opening {url}",
    "찾지 못함: {path}": "not found: {path}",
    "Docker Desktop을 시작했습니다": "Docker Desktop launch requested",
    "BlueStacks {name} (collector) 창을 시작했습니다": (
        "BlueStacks {name} (collector) launch requested"
    ),
    "'{name}' 창의 adb가 응답하지 않습니다": "no adb endpoint answering for the '{name}' instance",
    "실패: {why}": "failed: {why}",
    "{name} 게임을 시작했습니다": "{name} launch requested",
    # -- prune
    "저널 정리: 남길 날수는 숫자로 적으세요": "prune: keep days must be a number",
    "저널 정리: 적어도 하루는 남겨야 합니다": "prune: keep at least one day",
    "저널 정리: 저널을 읽는 중 (처음에는 인덱스를 만드느라 오래 걸릴 수 있음)": (
        "prune: reading the journal (a first run may build an index)"
    ),
    "저널 정리로 지울 것: 관측 {observations:,}개, 행 {rows:,}개, 보낸 업로드 {sent:,}개": (
        "prune would remove {observations:,} observations, {rows:,} rows,"
        " {sent:,} delivered outbox entries"
    ),
    "오래된 관측 {n:,}개는 남깁니다. 그 행이 아직 클라우드에 올라가지 않았습니다."
    " 숫자가 이상하면 먼저 업로드를 확인하세요.": (
        "{n:,} old observations stay: their rows have not reached the cloud yet."
        " Run sync first if that number looks wrong."
    ),
    "{days}일보다 오래된 캡처 기록을 모두 지울까요?\n\n"
    "  관측 {observations:,}개\n"
    "  정리된 행 {rows:,}개\n"
    "  이미 보낸 업로드 {sent:,}개\n\n"
    "공간을 정리하는 동안 수집이 멈추고, 끝나면 저절로 다시 시작합니다.": (
        "Delete everything captured more than {days} days ago?\n\n"
        "  {observations:,} observations\n"
        "  {rows:,} normalized rows\n"
        "  {sent:,} delivered outbox entries\n\n"
        "Collection stops while the space is reclaimed and restarts by itself afterwards."
    ),
    "저널 정리: 취소했습니다": "prune: cancelled",
    "저널 정리: 지우는 중": "prune: deleting",
    "저널 정리: 파일을 다시 쓰는 중 (여기가 오래 걸립니다)": (
        "prune: vacuum, rewriting the file. This is the slow part"
    ),
    "저널 정리: 끝났습니다. 저널은 {size:.2f} GB입니다": (
        "prune: done. The journal is {size:.2f} GB"
    ),
    "저널 정리를 위해 수집을 멈췄습니다": "collection stopped for the prune",
    "수집을 다시 시작했습니다": "collection restarted",
}

ENGLISH = {**JOBS_IN_ENGLISH, **AUTOMATION, **MODEL, **COLLECTION}
