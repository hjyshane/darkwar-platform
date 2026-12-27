"""Everything the control program can switch: the routines and the scans.

The list is code, as ADR-0003 asks: the program chooses from it and cannot add
to it. What a job needs to know about an account stands beside it, so that a
job is not run on an account nobody has filled in.
"""

from __future__ import annotations

from dataclasses import dataclass

from dw_collector.ui_worker.accounts import COLLECTOR, Account
from dw_collector.ui_worker.instances import is_scan_only

#: What a job may need: the field of `Account`, and its name in the program.
SQUADS = "squads"
PET_REST = "first_pet_rest"


#: What an account may be told about a job, beyond when it runs.
START_AT = "start_at"
KEEP = "keep"
BAGS = "bags"


@dataclass(frozen=True)
class Option:
    """A number the owner may set for one job."""

    key: str
    label: str
    default: int
    low: int
    high: int
    about: str
    #: How the timetable says it once it is not the default.
    shown: str = ""


BAGS_A_DAY = Option(
    BAGS,
    "에너지 가방 (하루 최대 개수)",
    0,
    0,
    200,
    "에너지가 모자라면 가진 가방(1개에 10)을 열어 이어서 합니다. 0이면 열지 않습니다.",
    "가방 하루 {}개",
)


@dataclass(frozen=True)
class Job:
    name: str
    label: str
    #: What it does and never does, for somebody who sees only the name.
    about: str
    #: When it runs by itself. A scan says so by `every` or its Windows task.
    when: str = ""
    #: Without these it is not run.
    needs: tuple[str, ...] = ()
    #: These only make it better; there is a default.
    uses: tuple[str, ...] = ()
    #: A scan is a command of its own; a routine is a part of `auto`.
    command: tuple[str, ...] = ()
    #: Minutes between two scans where no Windows task has a timetable for them.
    every: int = 0
    #: The Windows task that starts it for the collector's window.
    task: str = ""
    #: Reads what only the collector's alliance and server have a use for.
    collector_only: bool = False
    #: Belongs to a day of the week: it is on or off, and has no other timetable.
    switch_only: bool = False
    #: Finds a building by where it stands in the collector's shelter.
    by_layout: bool = False
    options: tuple[Option, ...] = ()
    #: Has its work once in a game day.
    daily: bool = False

    @property
    def is_scan(self) -> bool:
        return bool(self.command)


ROUTINE_JOBS = (
    Job(
        "alliance_help",
        "연맹 도움",
        "지도 화면에 도움(악수) 아이콘이 보이면 눌러 연맹원의 건설·연구·치료를 한꺼번에 돕습니다.",
        "1분마다 확인",
    ),
    Job(
        "energy_claim",
        "무료 에너지",
        "하루 두 번 나오는 무료 에너지 125와 영웅 능력의 100을 받습니다."
        " 200을 넘어 버려질 때는 자리가 날 때까지 기다립니다. 루비로 사지 않습니다.",
        "받을 수 있게 되면",
    ),
    Job(
        "season_boss",
        "시즌 보스",
        "리셋 뒤 3시간 동안 지도에 서 있는 시즌 보스를 부대로 4번 공격하고 보상을 받습니다."
        " 레이더와 랠리보다 에너지를 먼저 씁니다.",
        "리셋 뒤 3시간",
        needs=(SQUADS,),
        uses=("energy_seconds",),
        daily=True,
    ),
    Job(
        "radar_events",
        "레이더",
        "레이더 이벤트를 부대로 처리하고 보상을 받습니다. 월·수에는 처리만 해 두고 화·목에"
        " 받습니다. 캐서린의 개로 10개를 더 부릅니다.",
        "새 이벤트가 오는 때마다 (8시간)",
        needs=(SQUADS,),
        uses=("energy_seconds", "radar_store"),
        options=(BAGS_A_DAY,),
    ),
    Job(
        "zombie_rally",
        "좀비 랠리",
        "집에 있는 부대로 계정 정보에 적은 레벨의 좀비 랠리를 엽니다(한 번에 에너지 15)."
        " 킬데이, 시즈, 수도전 같은 시간에는 쉽니다.",
        "에너지가 {start_at} 차면",
        needs=(SQUADS,),
        uses=("energy_seconds",),
        options=(
            Option(
                START_AT,
                "시작할 에너지",
                15,
                15,
                200,
                "이만큼 모이면 시작해 랠리를 못 열 때까지 씁니다.",
                "에너지 {}부터",
            ),
            Option(
                KEEP,
                "남겨 둘 에너지",
                0,
                0,
                185,
                "이 아래로는 쓰지 않습니다.",
                "{} 남김",
            ),
            BAGS_A_DAY,
        ),
    ),
    Job(
        "pet_skill_use",
        "펫 스킬",
        "펫 스킬 창 첫 줄의 4개(자원·병력 획득)만 씁니다. 1번은 월요일 듀얼에 쓸 수 있게"
        " 남겨 둡니다. 전투 스킬은 쓰지 않습니다.",
        "1시간마다 확인",
        uses=(PET_REST,),
    ),
    Job(
        "mail_claim",
        "우편",
        "우편함에서 모두 읽고 보상을 받습니다. 빨간 점이 남으면 하나씩 열어 읽습니다.",
        "3시간마다",
    ),
    Job(
        "red_dot_claim",
        "빨간 점",
        "루비 상점, 프리미엄 센터, 이벤트, 듀얼, 시즌처럼 빨간 점이 붙은 화면에 들어가 무료"
        " 보상만 받습니다. 값이 붙은 버튼은 누르지 않습니다.",
        "30분마다 확인",
    ),
    Job(
        "chat_packet_open",
        "채팅 빨간 봉투",
        "화면 아래에 봉투 말풍선이 뜨면 채팅에서 연맹원이 나눈 봉투를 엽니다.",
        "2분마다 확인",
    ),
    Job(
        "vip_claim",
        "VIP 상자",
        "VIP 화면에서 오늘의 무료 보상을 받습니다.",
        "하루 한 번, 리셋 5분 뒤",
        daily=True,
    ),
    Job(
        "daily_task_claim",
        "일일 과제 보상",
        "끝난 일일 과제의 보상과 점수가 찬 상자를 Quick Claim으로 받습니다."
        " 과제를 대신 하지는 않습니다.",
        "3시간마다, 리셋 35분 전에 한 번 더",
    ),
    Job(
        "season_dailies",
        "시즌 일일",
        "시즌 화면에서 매일 하는 것: 사당 뽑기(월~금), 오니킹에 부적 기부, 기부 상자,"
        " 주간 패스의 무료 상자.",
        "2시간마다 (기부한 뒤에는 15분)",
    ),
    Job(
        "treasure_scout",
        "큰 보물 정찰",
        "연맹원이 공유한 큰 보물에 정찰을 보내 받습니다. 공유가 없으면 지도 스캔이 찾은"
        " 등불로 갑니다. 하루 3개.",
        "30분마다 확인, 3개를 받으면 다음 날",
    ),
    Job(
        "duel_score",
        "목요일 듀얼 점수",
        "듀얼 화면을 열어 점수를 읽습니다. 목요일 듀얼이 끝나기 4시간 전에도 2M이 안 되면"
        " 에너지 가방을 써서 채울 때까지 랠리합니다.",
        "하루 한 번, 목요일 끝에는 10분마다",
        needs=(SQUADS,),
        daily=True,
    ),
    Job(
        "wounded_heal",
        "부상병 치료",
        "병원에 부상병이 있으면 자원으로 치료를 걸고 연맹에 도움을 청합니다."
        " 루비로 바로 끝내지 않습니다.",
        "10분마다 확인",
    ),
    Job(
        "auto_rally_join",
        "랠리 자동 참가",
        "남이 연 랠리에 저절로 참가하는 기능(12시간)을 끝나기 전에 다시 켭니다.",
        "끝나기 1시간 전",
    ),
    Job(
        "shadow_calls_dispatch",
        "파견",
        "영웅 파견을 보내고 끝난 것의 보상을 받습니다. S·A 등급만, 수·토에는 S만."
        " 새로고침 종이는 있는 만큼 쓰고 루비는 쓰지 않습니다.",
        "파견이 끝날 때 (늦어도 3시간마다)",
    ),
    Job(
        "unit_training_chests",
        "유닛 트레이닝 상자",
        "유닛 트레이닝 이벤트가 열리면 병종마다 가속으로 훈련을 1회 끝냅니다. 점수가 모자라면"
        " 궁수를 1회 더 합니다. 상자 3개와 왼쪽 위 상자를 받습니다.",
        "이벤트가 열리는 시각",
    ),
    Job(
        "camp_training",
        "캠프 훈련",
        "훈련이 끝난 캠프(전사·궁수·라이더)에서 T10 병력을 최대 수로 다시 훈련시킵니다.",
        "훈련이 끝날 때 (늦어도 3시간마다)",
    ),
    Job(
        "research_claim",
        "끝난 연구 받기",
        "끝난 연구를 받습니다. 새 연구는 고르지 않습니다.",
        "연구가 끝날 때 (늦어도 3시간마다)",
    ),
    Job(
        "warehouse_gift_claim",
        "창고 선물",
        "쉘터 창고 위에 상자가 뜨면 받습니다. 받을수록 다음 상자까지 오래 걸립니다.",
        "상자가 뜰 시각 (늦어도 1시간마다)",
        by_layout=True,
    ),
    Job(
        "radio_recruit",
        "라디오 뽑기",
        "쉘터의 라디오 스테이션에서 영웅 뽑기를 무료일 때만 1회 합니다. 티켓은 쓰지 않습니다.",
        "1시간마다 확인, 뽑으면 48시간 뒤",
        by_layout=True,
    ),
    Job(
        "survivor_act_use",
        "개더링 그라운드 act",
        "쉘터의 개더링 그라운드에서 act 1·3·4·6번을 씁니다(1번과 4번은 함께 못 씀)."
        " 아픈 주민이 있으면 2번도 씁니다.",
        "1시간마다 확인",
        by_layout=True,
    ),
    Job(
        "workshop_gear_claim",
        "작업장 기어",
        "쉘터의 Modding Workshop 위에 영웅 얼굴이 뜨면 눌러 오늘의 기어를 받습니다.",
        "하루 한 번, 리셋 5분 뒤",
        by_layout=True,
        daily=True,
    ),
    Job(
        "vehicle_free_upgrade",
        "차량 무료 업그레이드",
        "Modding Workshop에서 버튼에 Free라고 쓰여 있을 때만 차량을 업그레이드합니다."
        " 기어 가격이 보이면 누르지 않습니다.",
        "하루 한 번, 기어를 받은 뒤",
        by_layout=True,
        daily=True,
    ),
    Job(
        "duel_scan",
        "킬데이 상대 서버 스캔",
        "킬데이 동안 579·580의 듀얼 상대 서버 지도를 쉬지 않고 번갈아 읽습니다."
        " 대시보드의 킬데이 레이더가 이것으로 갱신됩니다.",
        "킬데이",
        collector_only=True,
        switch_only=True,
    ),
)

SCAN_JOBS = (
    Job(
        "map-scan",
        "지도 스캔",
        "계정 정보의 '스캔할 서버' 지도 전체를 읽어 대시보드의 서버 맵(기지, 쉴드, 건물)을"
        " 갱신합니다. 게임에는 아무것도 하지 않습니다.",
        command=("map-scan",),
        every=60,
        task="DarkWar-MapScan",
    ),
    Job(
        "alliance",
        "연맹 기부·선물",
        "추천 연맹 연구에 자원을 기부하고 연맹 선물(Common, Rare)을 받습니다."
        " 젬은 기부하지 않습니다.",
        command=("chore", "alliance"),
        every=240,
        task="DarkWar-ChoreAlliance",
    ),
    Job(
        "camp",
        "모험 캠프 상자",
        "어드벤처 캠프에 8시간 동안 쌓인 보상을 받습니다.",
        command=("chore", "camp"),
        every=480,
        task="DarkWar-ChoreCamp",
    ),
    Job(
        "trucks",
        "트럭 목록 읽기",
        "다크 신디케이트의 트럭 목록을 55번 새로고침해 대시보드에 올립니다."
        " 트럭을 보내거나 약탈하지 않습니다.",
        command=("chore", "trucks"),
        every=240,
        task="DarkWar-ChoreTrucks",
    ),
    Job(
        "centers",
        "연맹 센터 읽기",
        "연맹 센터 3곳으로 지도를 옮겨 그 둘레의 연맹원 시즌 건물을 읽습니다. 보기만 합니다.",
        command=("chore", "centers"),
        every=480,
        task="DarkWar-ChoreCenters",
        collector_only=True,
    ),
    Job(
        "rankings",
        "순위표 읽기",
        "듀얼, 아레나, 연맹원 기여도와 명단, 좀비 시즈 순위 화면을 열어 대시보드에 올립니다.",
        command=("chore", "rankings"),
        every=1440,
        task="DarkWar-ChoreRankings",
        collector_only=True,
    ),
)

JOBS = {job.name: job for job in (*ROUTINE_JOBS, *SCAN_JOBS)}


def offered(window: str) -> tuple[Job, ...]:
    """The jobs that make sense in this window."""
    return tuple(j for j in JOBS.values() if window == COLLECTOR.window or not j.collector_only)


def has_task(window: str, job: Job) -> bool:
    """Whether a Windows task starts this scan, so that the runner need not."""
    return job.is_scan and (
        window == COLLECTOR.window or (is_scan_only(window) and job.name == "map-scan")
    )


def missing(job: Job, account: Account) -> list[str]:
    """What the account's entry still lacks for this job."""
    return [need for need in job.needs if not getattr(account, need)]
