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


@dataclass(frozen=True)
class Job:
    name: str
    label: str
    #: What it does and never does, in one line.
    about: str
    #: Without these it is not run.
    needs: tuple[str, ...] = ()
    #: These only make it better; there is a default.
    uses: tuple[str, ...] = ()
    #: A scan is a command of its own; a routine is a part of `auto`.
    command: tuple[str, ...] = ()
    #: Minutes between two scans where no Windows task has a timetable for them.
    every: int = 0
    #: Reads what only the collector's alliance and server have a use for.
    collector_only: bool = False
    #: Belongs to a day of the week: it is on or off, and has no other timetable.
    switch_only: bool = False
    #: Finds a building by where it stands in the collector's shelter.
    by_layout: bool = False

    @property
    def is_scan(self) -> bool:
        return bool(self.command)


ROUTINE_JOBS = (
    Job("alliance_help", "연맹 도움", "도움 아이콘이 보이면 누름"),
    Job("energy_claim", "무료 에너지", "125 두 번과 영웅 100. 루비 구매는 안 함"),
    Job(
        "season_boss",
        "시즌 보스",
        "리셋 뒤 3시간 안에 4회 공격하고 보상 수령",
        needs=(SQUADS,),
        uses=("energy_seconds",),
    ),
    Job(
        "radar_events",
        "레이더",
        "월·수는 모으고 화·목에 수령. 캐서린의 10개도 부름",
        needs=(SQUADS,),
        uses=("energy_seconds", "radar_store"),
    ),
    Job(
        "zombie_rally",
        "좀비 랠리",
        "부대마다 정한 레벨로 랠리. 금지 시간에는 쉼",
        needs=(SQUADS,),
        uses=("energy_seconds",),
    ),
    Job(
        "pet_skill_use",
        "펫 스킬",
        "첫 줄 4개만. 1번은 월요일에 쓸 수 있게 조절",
        uses=(PET_REST,),
    ),
    Job("mail_claim", "우편", "모두 읽고 받기, 남으면 하나씩 읽기"),
    Job("red_dot_claim", "빨간 점", "무료 보상만 수령. 값이 붙은 것은 안 누름"),
    Job("chat_packet_open", "채팅 빨간 봉투", "연맹이 나눈 봉투 열기"),
    Job("vip_claim", "VIP 상자", "하루 한 번"),
    Job("season_dailies", "시즌 일일", "사당 뽑기, 부적 기부, 기부 상자, 주간 무료 상자"),
    Job("treasure_scout", "큰 보물 정찰", "하루 3개"),
    Job(
        "duel_score",
        "목요일 듀얼 점수",
        "2M이 모자라면 에너지 가방으로 랠리",
        needs=(SQUADS,),
    ),
    Job("wounded_heal", "부상병 치료", "자원으로만. 루비 완료는 안 함"),
    Job("auto_rally_join", "랠리 자동 참가", "끝나기 전에 다시 켬"),
    Job("shadow_calls_dispatch", "파견", "S·A 등급, 수·토는 S만. 새로고침 종이 사용"),
    Job(
        "unit_training_chests",
        "유닛 트레이닝 상자",
        "병종마다 가속으로 훈련 1회, 모자라면 궁수 1회 더. 상자 3개와 왼쪽 위 상자 수령",
    ),
    Job("camp_training", "캠프 훈련", "훈련이 끝난 캠프는 T10 최대로 다시 시작"),
    Job("warehouse_gift_claim", "창고 선물", "상자가 뜨면 수령", by_layout=True),
    Job("radio_recruit", "라디오 뽑기", "무료일 때만", by_layout=True),
    Job("survivor_act_use", "act", "1·3·4·6번, 아픈 주민이 있으면 2번", by_layout=True),
    Job(
        "duel_scan",
        "킬데이 상대 서버 스캔",
        "킬데이에 579·580의 상대 서버 지도를 계속 읽음",
        collector_only=True,
        switch_only=True,
    ),
)

SCAN_JOBS = (
    Job(
        "map-scan",
        "지도 스캔",
        "서버 지도 전체를 읽음",
        command=("map-scan",),
        every=60,
    ),
    Job(
        "alliance",
        "연맹 기부·선물",
        "연구 기부와 선물 수령. 젬 기부는 안 함",
        command=("chore", "alliance"),
        every=240,
    ),
    Job("camp", "모험 캠프 상자", "8시간 보상", command=("chore", "camp"), every=480),
    Job(
        "trucks",
        "트럭 목록 읽기",
        "목록만 새로고침",
        command=("chore", "trucks"),
        every=240,
    ),
    Job(
        "centers",
        "연맹 센터 읽기",
        "지도에서 센터 위치를 읽음",
        command=("chore", "centers"),
        every=480,
        collector_only=True,
    ),
    Job(
        "rankings",
        "순위표 읽기",
        "듀얼, 아레나, 멤버, 시즈 순위",
        command=("chore", "rankings"),
        every=1440,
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
