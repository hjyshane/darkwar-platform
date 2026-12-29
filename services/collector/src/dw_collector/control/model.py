"""Everything the control window shows and does, without the window.

It edits the settings file and starts `dw-ui-worker`; it never touches an
emulator itself, so every guard of a scheduled run also holds for a button.
"""

from __future__ import annotations

import base64
import os
import re
import sqlite3
import subprocess
import sys
from collections.abc import Callable, Iterable, Mapping
from contextlib import closing
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from dw_collector.cloud.schedule import LEFT_OUT as LEFT_OUT_MARK
from dw_collector.cloud.schedule import Schedule
from dw_collector.control import lang
from dw_collector.control.lang import t
from dw_collector.ui_worker import instances, profiles, scan_requests
from dw_collector.ui_worker.account_scan import Found
from dw_collector.ui_worker.accounts import Squad
from dw_collector.ui_worker.jobs import JOBS, PET_REST, SQUADS, Job, has_task, missing, offered
from dw_collector.ui_worker.planner import day_start, is_kill_day
from dw_collector.ui_worker.profiles import OPEN_FOR, Profile, Rule, Settings
from dw_collector.ui_worker.scan_requests import ScanRequest

NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW
AUTO_TASK = "DarkWar-Auto"
#: Stands for all the tasks that start scans: they are registered together.
SCAN_TASK = "DarkWar-MapScan"
#: As often as the Windows task, for a PC that has none.
AUTO_EVERY = timedelta(minutes=2)
#: services/collector of this checkout.
COLLECTOR_DIR = Path(__file__).resolve().parents[3]
#: How long a button waits for a run that has the screen.
WAIT_SECONDS = 240
#: Those the routines can tell on the map (auto.PORTRAITS).
SQUAD_NUMBERS = (1, 2, 3, 4)
MAX_LEVEL = 200

#: In Korean, as everything here that is only a table: `t` says it when shown.
LABELS = {
    SQUADS: "부대별 좀비 레벨",
    "energy_seconds": "에너지 회복 시간",
    PET_REST: "1번 펫 스킬 쿨타임",
    "radar_store": "레이더 저장 한도",
}


class InputError(ValueError):
    """What was typed cannot be used; the message is for the owner."""


def named(needs: Iterable[str]) -> str:
    """What a job needs to know of the account, as the window calls it."""
    return ", ".join(t(LABELS[need]) for need in needs)


def noted(value: str) -> str:
    """A note of an account scan, which wrote it in Korean, in the chosen language.

    It is one phrase, or a list whose parts end in a number: "에너지 100 (100), ...".
    """
    if (whole := t(value)) != value:
        return whole
    parts = [part.partition(" (") for part in value.split(", ")]
    return ", ".join(t(name) + bracket + rest for name, bracket, rest in parts)


# -- windows ---------------------------------------------------------------------


@dataclass(frozen=True)
class WindowRow:
    title: str
    running: bool
    #: The main account's: not the one chosen at the start.
    main: bool

    @property
    def key(self) -> str:
        return self.title.strip().lower()


def windows(
    installed: Iterable[str], running: Iterable[str], entered: Iterable[str]
) -> list[WindowRow]:
    """Every BlueStacks window of this PC, and those entered that are gone."""
    now = {title.strip().lower() for title in running}
    titles = {title.strip().lower(): title.strip() for title in (*entered, *running, *installed)}
    return sorted(
        (
            WindowRow(title, key in now, instances.is_main(title))
            for key, title in titles.items()
            if key and key != "n/a"
        ),
        key=lambda w: (not w.running, w.key),
    )


# -- the table ---------------------------------------------------------------------


@dataclass(frozen=True)
class Slot:
    """When a Windows task starts its scan."""

    first: datetime
    every: timedelta

    def after(self, now: datetime) -> datetime:
        if now < self.first:
            return self.first
        return self.first + ((now - self.first) // self.every + 1) * self.every

    def __str__(self) -> str:
        hour = timedelta(hours=1)
        if self.every == hour:
            return t("매시 {at:%M}분", at=self.first)
        if self.every == 24 * hour:
            return t("매일 {at:%H:%M}", at=self.first)
        midnight = self.first.replace(hour=0, minute=0)
        first = midnight + (self.first - midnight) % self.every
        return t("{at:%H:%M}부터 {hours}시간마다", at=first, hours=self.every // hour)


#: The task of each scan job here, by the job's name.
Slots = Mapping[str, Slot]


@dataclass(frozen=True)
class Row:
    job: Job
    on: bool
    timetable: str
    upcoming: str
    last: str
    #: What stands in its way, or what to know; empty when all is well.
    note: str
    #: Switched off by failures, until somebody says otherwise.
    broken: bool
    #: Behind `upcoming` and `last`, for sorting.
    due: datetime | None = None
    ended: datetime | None = None


def rows(
    settings: Settings,
    window: str,
    history: History,
    found: Found | None,
    now: datetime,
    *,
    tasks: bool = True,
    slots: Slots | None = None,
) -> list[Row]:
    """`tasks`: whether this PC has the Windows tasks that start scans; `slots`
    is when they do."""
    profile = settings.profile(window)
    return [
        _row(
            profile,
            job,
            history,
            found,
            now,
            by_task=tasks and has_task(profile.window, job),
            slot=(slots or {}).get(job.name),
        )
        for job in offered(profile.window)
    ]


def _row(
    profile: Profile,
    job: Job,
    history: History,
    found: Found | None,
    now: datetime,
    *,
    by_task: bool,
    slot: Slot | None,
) -> Row:
    rule = profile.rule(job.name)
    broken = history.broken(job)
    notes = []
    if broken:
        notes.append(
            t("실패로 꺼짐: {why}", why=broken) if broken is not True else t("실패로 꺼짐")
        )
    if lacks := missing(job, profile.account):
        notes.append(t("{needs} 입력 필요", needs=named(lacks)))
    if found is not None and job.name in found.unfit:
        notes.append(t(found.unfit[job.name]))
    if job.by_layout and profile.window != instances.COLLECTOR_WINDOW:
        notes.append(t("쉘터 건물 배치가 콜렉터와 같아야 함"))
    due = None if broken else _due(job, rule, history, now, by_task=by_task, slot=slot)
    run = history.last_run(job)
    return Row(
        job=job,
        on=rule.on,
        timetable=timetable(job, rule, by_task=by_task, slot=slot),
        upcoming=_soon(due, now),
        last="" if run is None else f"{run.at:%m/%d %H:%M} {run.ending}",
        note=" · ".join(notes),
        broken=bool(broken),
        due=due,
        ended=None if run is None else run.at,
    )


def timetable(job: Job, rule: Rule, *, by_task: bool, slot: Slot | None = None) -> str:
    if rule.at:
        text = t("매일 {times}", times=", ".join(rule.at))
    elif rule.every is not None:
        text = t("{n}분마다", n=rule.every)
    elif by_task:
        text = str(slot) if slot is not None else t("Windows 작업의 시각")
    elif job.is_scan:
        text = t("{n}시간마다", n=job.every // 60)
    else:
        text = t(job.when)
    values = {o.key: profiles.option(job.name, rule, o.key) for o in job.options}
    for o in job.options:
        if f"{{{o.key}}}" not in text and values[o.key] != o.default:
            text += f" · {t(o.shown).format(values[o.key])}"
    text = text.format(**values)
    if rule.once:
        booked = ", ".join(f"{at:%m/%d %H:%M}" for at in rule.once)
        text += t(" + 예약 {times}", times=booked)
    return text


def _due(
    job: Job, rule: Rule, history: History, now: datetime, *, by_task: bool, slot: Slot | None
) -> datetime | None:
    """When it runs next; `now` when it only waits for its turn, None if never or
    not known."""
    back = history.back_at(job)
    if rule.opened(now, back) is not None:
        return now
    times = [at for at in rule.once if at > now]
    if rule.on:
        for text in rule.at:
            hour, minute = (int(part) for part in text.split(":"))
            at = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            while at <= now or at < back:
                at += timedelta(days=1)
            times.append(at)
        if job.switch_only:
            times.append(max(now, kill_day(now)))
        elif not rule.at and by_task and rule.every is None:
            if slot is not None:
                times.append(slot.after(max(now, back)))
        elif not rule.at:
            times.append(max(now, back, history.due(job)))
    return min(times, default=None)


def kill_day(now: datetime) -> datetime:
    """The start of the kill day that is on or comes next, by this PC's clock."""
    day = day_start(now.astimezone(UTC))
    while not is_kill_day(day):
        day += timedelta(days=1)
    return day.astimezone().replace(tzinfo=None)


def _soon(at: datetime | None, now: datetime) -> str:
    if at is None:
        return ""
    if at <= now:
        return t("곧")
    return f"{at:%H:%M}" if at.date() == now.date() else f"{at:%m/%d %H:%M}"


# -- what waits, runs and is done ------------------------------------------------------


@dataclass(frozen=True)
class Waiting:
    """One line of the queue."""

    state: str
    label: str
    when: str
    about: str
    key: str


#: States as they are compared; the window says them with `t`.
RUNNING, NEXT, LATER = "실행 중", "차례 대기", "예정"


def queue(
    table: Iterable[Row],
    running: Mapping[str, datetime],
    now: datetime,
    asked: Iterable[ScanRequest] = (),
) -> list[Waiting]:
    """What runs, then the maps asked for on the website, which go before the
    routines, then what is due, then what comes, soonest first."""
    lines = [
        Waiting(RUNNING, label_of(name), t("{at:%H:%M}부터", at=since), _about(name), f"run:{name}")
        for name, since in running.items()
    ]
    for request in asked:
        name = f"web:{request.server}"
        scans = [running[n] for n in (name, f"map:{request.server}") if n in running]
        if any(since.timestamp() > request.asked_at for since in scans):
            continue
        at = datetime.fromtimestamp(request.asked_at)
        lines.append(Waiting(NEXT, label_of(name), t("{at:%H:%M} 요청", at=at), _about(name), name))
    coming = [r for r in table if r.due is not None and _key(r.job) not in running]
    for row in sorted(coming, key=lambda r: max(r.due or now, now)):
        assert row.due is not None
        waits = row.due <= now
        lines.append(
            Waiting(
                NEXT if waits else LATER,
                t(row.job.label),
                "" if waits else row.upcoming,
                row.timetable,
                row.job.name,
            )
        )
    return lines


#: How long a routine that comes round by itself is left out for.
LEFT_OUT = timedelta(hours=1)


def drop(
    folder: Path,
    window: str,
    key: str,
    now: datetime,
    asked: Iterable[ScanRequest] = (),
    *,
    tasks: bool = True,
    slots: Slots | None = None,
) -> str:
    """Take one line, by its `Waiting.key`, out of the queue; what to tell the owner.

    Only this turn is left out: the job stays switched on, and a one-time run is
    cancelled. Raises InputError for what cannot be taken out.
    """
    if key.startswith("run:"):
        raise InputError(t("지금 하고 있는 작업은 뺄 수 없습니다."))
    history = History(folder, window)
    if key.startswith("web:"):
        for request in asked:
            if key == f"web:{request.server}":
                with closing(Schedule(history.auto)) as schedule:
                    name = scan_requests.dropped_key(request.server)
                    schedule.succeeded(name, request.asked_at, 0.0)
        return t("{job}: 이 PC에서는 이 요청을 스캔하지 않습니다.", job=label_of(key))
    job = JOBS[key]
    if job.switch_only:
        raise InputError(
            t("{job}: '루틴 · 스캔' 탭에서 끄세요. 켜져 있으면 계속 돕니다.", job=t(job.label))
        )
    profile = profiles.load(folder).profile(window)
    rule = profile.rule(job.name)
    by_task, slot = tasks and has_task(profile.window, job), (slots or {}).get(job.name)

    def due(rule: Rule) -> datetime | None:
        return _due(job, rule, History(folder, window), now, by_task=by_task, slot=slot)

    if (at := due(rule)) is None:
        raise InputError(t("{job}: 이미 대기줄에 없습니다.", job=t(job.label)))
    booked = {b for b in rule.once if b == at or (at == now and b <= now < b + OPEN_FOR)}
    if booked:
        kept = replace(rule, once=tuple(b for b in rule.once if b not in booked))
        change(folder, lambda s: profiles.set_rule(s, window, job.name, kept))
        # It may be due by its own timetable as well.
        rule = kept
    if not booked or due(rule) == at:
        until = _left_out_until(job, rule, history, at, now, slot if by_task else None)
        with closing(Schedule(history.auto)) as schedule:
            schedule.leave_out(_key(job), until.timestamp())
    upcoming = _soon(due(rule), now)
    if not upcoming:
        return t("{job}: 뺐습니다.", job=t(job.label))
    return t("{job}: 이번에는 건너뜁니다. 다음은 {at}.", job=t(job.label), at=upcoming)


def _left_out_until(
    job: Job, rule: Rule, history: History, due: datetime, now: datetime, slot: Slot | None
) -> datetime:
    """The end of the turn that is `due`, before the one that comes after it."""
    if rule.at:
        turn = rule.opened(now, history.back_at(job)) or due
        clock = [datetime.strptime(text, "%H:%M") for text in rule.at]
        today = [turn.replace(hour=c.hour, minute=c.minute) for c in clock]
        after = [at if at > turn else at + timedelta(days=1) for at in today]
        return min(turn + OPEN_FOR, *after)
    if rule.every is not None:
        return due + timedelta(minutes=rule.every)
    if slot is not None:
        # The task may begin some minutes late, and the hourly one comes again soon.
        return due + min(OPEN_FOR, slot.every - timedelta(minutes=1))
    if job.is_scan:
        return due + timedelta(minutes=job.every)
    if job.daily:
        reset = day_start(due.astimezone(UTC)) + timedelta(days=1, minutes=5)
        return reset.astimezone().replace(tzinfo=None)
    return due + LEFT_OUT


def requests(settings: Settings, window: str, history: History, now: datetime) -> list[ScanRequest]:
    """The maps members wait for on the website, oldest first.

    Asking also tells the website that a collector is listening (0425), so it is
    asked only where the runs would do such a scan. Raises httpx.HTTPError or
    ValueError when there is no answer.
    """
    profile = settings.profile(window)
    listens = profile.window == instances.COLLECTOR_WINDOW and profile.rule("map-scan").on
    if settings.paused or not profile.allowed or not listens:
        return []
    client = scan_requests.open_client()
    if client is None:
        return []
    with client:
        found = scan_requests.take(client)
    at = now.timestamp()
    return [
        r
        for r in found
        if r.asked_at > history.dropped(r.server)
        and not scan_requests.answered(r, history.map_began(r.server), at)
    ]


def _about(name: str) -> str:
    if name.startswith("web:"):
        return t("웹사이트에서 요청한 스캔입니다. 루틴보다 먼저 합니다.")
    job = JOBS.get(name.removeprefix("scan:"))
    return t(job.about) if job is not None else ""


def label_of(name: str) -> str:
    """The name, in the chosen language, of what a run wrote down."""
    kind, _, rest = name.partition(":")
    if kind == "map":
        return t("지도 스캔 {server}", server=rest)
    if kind == "web":
        return t("지도 스캔 {server} (웹 요청)", server=rest)
    if name in OTHERS:
        return t(OTHERS[name])
    job = JOBS.get(name.removeprefix("scan:"))
    return t(job.label) if job is not None else name


OTHERS = {
    "restart": "게임 다시 시작",
    "emulator_restart": "BlueStacks 창 다시 시작",
    "getting to the map": "지도 화면으로 가기",
}

#: The endings that say nothing needed doing, which is most of them. The
#: runs write them in English, so only Korean needs a table.
SAID = {
    "nobody is asking": "도움 요청 없음",
    "helped": "도움을 누름",
    "no envelope": "봉투 없음",
    "nobody is wounded": "부상병 없음",
    "healing, and asked for help": "치료를 걸고 도움을 청함",
    "nothing waiting": "받을 것 없음",
    "nothing taken": "받을 것 없음",
    "not free yet": "아직 무료가 아님",
    "recruited once for free": "무료로 1회 뽑음",
    "no chest yet": "아직 상자 없음",
    "took the gift": "선물을 받음",
    "not ready yet": "아직 시간이 안 됨",
    "not on now": "지금은 이벤트가 아님",
    "it is on": "이미 켜져 있음",
    "no dots": "빨간 점 없음",
    "read and claimed all": "모두 읽고 받음",
    "asked for today's score": "오늘 점수를 읽음",
    "today's treasures are done": "오늘 3개를 마침",
    "none shared and none within reach": "공유된 것도 가까운 등불도 없음",
    "the energy goes to the radar first": "에너지를 레이더에 먼저 씀",
    "the energy goes to the season's boss first": "에너지를 시즌 보스에 먼저 씀",
    "its hours after the reset are over": "오늘 보스 시간이 끝남",
    "every squad is out": "부대가 모두 나가 있음",
    "all resting": "모두 쿨타임",
    "stopped": "멈춤",
    "read a short while ago": "조금 전에 다 읽어 건너뜀",
    "too close to the hourly map scan": "매시 지도 스캔과 겹쳐 시작하지 않음",
    "database is locked": "다른 작업이 화면을 쓰고 있어 시작하지 못함",
}


@dataclass(frozen=True)
class Run:
    """What one run, or several with the same ending, left in the log."""

    name: str
    at: datetime
    ok: bool
    detail: str
    times: int = 1

    @property
    def ending(self) -> str:
        said = SAID.get(self.detail, self.detail) if lang.chosen() == "ko" else self.detail
        return f"{t('완료') if self.ok else t('실패')} {said}".strip()


def _key(job: Job) -> str:
    return f"scan:{job.name}" if job.is_scan else job.name


#: A run is stopped after 15 minutes, so an older mark is of one that was killed.
RUN_LASTS = timedelta(minutes=16)


class History:
    """What the runs left behind, read without making a file or holding one."""

    def __init__(self, folder: Path, window: str) -> None:
        chores = "chores.db" if window == instances.COLLECTOR_WINDOW else f"chores-{window}.db"
        self.auto, self.chores = folder / f"auto-{window}.db", folder / chores
        # The name of _screen_lock in dw-ui-worker.
        self._lock = folder / chores.replace(".db", ".lock.db")
        self._states = _table(
            self.auto, "select name, ready_at, failures, disabled, detail from routine_state"
        )
        self._steps = _table(
            self.chores, "select name, ready_at, failures, disabled, detail from routine_state"
        )
        self._last = _table(self.auto, "select name, at, ok, detail from last_run")

    def broken(self, job: Job) -> str | bool:
        """Why failures switched it off; for a chore, which of its steps they did."""
        if job.is_scan:
            off = [step for step in steps(job) if self._steps.get(step, (0, 0, 0))[2]]
            return ", ".join(off) if off else False
        state = self._states.get(job.name)
        return (state[3] or True) if state is not None and state[2] else False

    def due(self, job: Job) -> datetime:
        state = self._states.get(_key(job))
        return datetime.fromtimestamp(state[0]) if state is not None else datetime.min

    def map_began(self, server: int) -> float:
        """When our last good scan of one map began; 0 without one."""
        state = self._states.get(f"_scan_began_{server}")
        return float(state[0]) if state is not None else 0.0

    def dropped(self, server: int) -> float:
        """When the request was made that was taken out of the queue here."""
        state = self._states.get(scan_requests.dropped_key(server))
        return float(state[0]) if state is not None else 0.0

    def back_at(self, job: Job) -> datetime:
        """Until when it is left out of the queue; long ago if it is not."""
        state = self._states.get(f"{LEFT_OUT_MARK}{_key(job)}")
        return datetime.fromtimestamp(state[0]) if state is not None and state[0] else datetime.min

    def last_run(self, job: Job) -> Run | None:
        run = self._last.get(_key(job))
        if run is None:
            return None
        return Run(_key(job), datetime.fromtimestamp(run[0]), bool(run[1]), run[2])

    def log(self) -> list[Run]:
        """What ended, the newest first."""
        found = _table(self.auto, "select id, name, at, ok, detail, times from run_log")
        return [
            Run(name, datetime.fromtimestamp(at), bool(ok), detail, times)
            for _, (name, at, ok, detail, times) in sorted(found.items(), reverse=True)
        ]

    def running(self, now: datetime) -> dict[str, datetime]:
        """What has the screen now, or waits for it to begin."""
        if not profiles.held(self._lock):
            return {}
        found = _table(self.auto, "select name, since from running")
        since = {name: datetime.fromtimestamp(row[0]) for name, row in found.items()}
        return {name: at for name, at in since.items() if now - at < RUN_LASTS}


def _table(path: Path, query: str) -> dict[Any, tuple]:  # type: ignore[type-arg]
    if not path.exists():
        return {}
    try:
        conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=1.0)
        try:
            return {row[0]: tuple(row[1:]) for row in conn.execute(query)}
        finally:
            conn.close()
    except sqlite3.Error:
        return {}  # written this moment, or from before there was such a table


def steps(job: Job) -> list[str]:
    from dw_collector.ui_worker.reads import COMMANDS

    return [step for step, _ in COMMANDS.get(job.name, ())]


def mend(folder: Path, window: str, job: Job) -> None:
    """Switch it back on after failures switched it off."""
    history = History(folder, window)
    schedule = Schedule(history.chores if job.is_scan else history.auto)
    try:
        for name in steps(job) if job.is_scan else [job.name]:
            schedule.enable(name)
    finally:
        schedule.close()


def look_again(folder: Path, window: str, job: Job) -> None:
    """Let a routine go by its new settings now, not once the time that the old
    ones gave it has come. A scan is not begun by a change of its timetable."""
    path = History(folder, window).auto
    if job.is_scan or not path.exists():
        return
    schedule = Schedule(path)
    try:
        schedule.make_due(job.name)
        schedule.leave_out(job.name, 0.0)
    finally:
        schedule.close()


# -- what the owner changes ----------------------------------------------------------


def change(folder: Path, edit: Callable[[Settings], Settings]) -> Settings:
    """Edit the file as it stands now, not as the window last saw it."""
    settings = profiles.prune(edit(profiles.load(folder)), datetime.now())
    profiles.save(folder, settings)
    return settings


def share(folder: Path, window: str, shared: bool) -> Settings:
    """Let every window go by the rules of this one, or each by its own again."""
    before = profiles.load(folder)
    after = change(folder, lambda s: profiles.share(s, window) if shared else profiles.unshare(s))
    for name in profiles.windows_to_run(replace(after, paused=False)):
        old, new = before.profile(name), after.profile(name)
        for job in JOBS.values():
            if old.rule(job.name) != new.rule(job.name):
                look_again(folder, name, job)
    return after


def allow(settings: Settings, window: str, allowed: bool) -> Settings:
    """Any window can be: what speaks against it is said (`cautions`), not enforced."""
    return profiles.put(settings, replace(settings.profile(window), allowed=allowed))


def cautions(settings: Settings, window: str, installed: Iterable[str] = ()) -> list[str]:
    """What the owner should know before this window is allowed."""
    found = []
    if instances.is_main(window):
        found.append(
            t(
                "본계정 창입니다. 자동화가 게임이나 BlueStacks를 다시 시작하면 "
                "다른 기기에서 하던 접속이 끊깁니다."
            )
        )
    if not settings.profile(window).account.uid:
        found.append(t("아직 모르는 계정입니다. 계정 스캔과 저장을 해야 루틴이 돕니다."))
    if others := profiles.same_server(settings, window, installed):
        found.append(
            t(
                "{windows} 창과 같은 서버입니다. "
                "에너지나 이미 받은 보상을 서로 바꿔 읽을 수 있습니다.",
                windows=", ".join(others),
            )
        )
    return found


def set_timetable(rule: Rule, kind: str, text: str) -> Rule:
    """`kind`: "auto", "every" (minutes) or "at" (clock times)."""
    if kind == "auto":
        return replace(rule, every=None, at=())
    if kind == "every":
        if not text.strip().isdigit() or int(text) < profiles.MIN_EVERY:
            raise InputError(t("간격은 {n}분 이상의 숫자로 적으세요.", n=profiles.MIN_EVERY))
        return replace(rule, every=int(text), at=())
    return replace(rule, every=None, at=clocks(text))


def set_options(rule: Rule, job: Job, typed: Mapping[str, str]) -> Rule:
    """An empty field, like the default itself, goes back to the default."""
    chosen = {}
    for option in job.options:
        text = typed.get(option.key, "").strip()
        value = (
            option.default if not text else _whole(text, t(option.label), option.low, option.high)
        )
        if value != option.default:
            chosen[option.key] = value
    return replace(rule, options=chosen)


def clocks(text: str) -> tuple[str, ...]:
    found = set()
    for part in re.split(r"[,\s]+", text.strip()):
        try:
            found.add(datetime.strptime(part, "%H:%M").strftime("%H:%M"))
        except ValueError:
            raise InputError(t("시각은 09:30, 21:10 처럼 적으세요.")) from None
    return tuple(sorted(found))


def booking(text: str, now: datetime) -> datetime:
    """ "21:10" is the next such time; "12-25 21:10" the next such day."""
    text = text.strip()
    try:
        if re.fullmatch(r"\d{1,2}:\d{2}", text):
            clock = datetime.strptime(text, "%H:%M")
            at = now.replace(hour=clock.hour, minute=clock.minute, second=0, microsecond=0)
            return at if at > now else at + timedelta(days=1)
        if re.fullmatch(r"\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}", text):
            at = datetime.strptime(f"{now.year}-{text.replace('/', '-')}", "%Y-%m-%d %H:%M")
            return at if at > now else at.replace(year=now.year + 1)
        at = datetime.strptime(text, "%Y-%m-%d %H:%M")
    except ValueError:
        raise InputError(t("예약은 21:10 또는 12-25 21:10 처럼 적으세요.")) from None
    if at <= now:
        raise InputError(t("이미 지난 시각입니다."))
    return at


@dataclass(frozen=True)
class Form:
    """The account's entry as typed."""

    uid: str
    server: str
    energy_seconds: str
    pet_rest_hours: str
    radar_store: str
    #: By squad number; empty for one that does not go out.
    levels: tuple[str, ...]
    scan_servers: str


def form_of(profile: Profile) -> Form:
    account = profile.account
    levels = {s.number: str(s.level) for s in account.squads}
    rest = account.first_pet_rest
    return Form(
        uid=account.uid,
        server=str(account.server or ""),
        energy_seconds=f"{account.energy_seconds:g}",
        pet_rest_hours="" if rest is None else f"{rest.total_seconds() / 3600:g}",
        radar_store=str(account.radar_store),
        levels=tuple(levels.get(n, "") for n in SQUAD_NUMBERS),
        scan_servers=", ".join(map(str, profile.scan_servers)),
    )


def filled(form: Form, found: Found) -> Form:
    """The form with what was read. A level the owner typed stays theirs."""
    read = {number: level for number, level in found.squads if level is not None}
    return replace(
        form,
        uid=found.uid,
        server=str(found.server),
        energy_seconds=f"{found.energy_seconds:g}" if found.energy_seconds else form.energy_seconds,
        levels=tuple(
            level or str(read.get(number, ""))
            for number, level in zip(SQUAD_NUMBERS, form.levels, strict=True)
        ),
    )


def with_form(profile: Profile, form: Form) -> Profile:
    squads = tuple(
        Squad(number, _whole(level, t("{n}부대 레벨", n=number), 1, MAX_LEVEL))
        for number, level in zip(SQUAD_NUMBERS, form.levels, strict=True)
        if level.strip()
    )
    uid = form.uid.strip()
    if uid and not uid.isdigit():
        raise InputError(t("UID는 숫자입니다."))
    rest = form.pet_rest_hours.strip()
    account = replace(
        profile.account,
        uid=uid,
        server=_whole(form.server, t("서버"), 1, 99999),
        energy_seconds=_number(form.energy_seconds, t("에너지 회복 시간"), 60, 600),
        first_pet_rest=timedelta(hours=_number(rest, t("펫 스킬 쿨타임"), 1, 200))
        if rest
        else None,
        radar_store=_whole(form.radar_store, t("레이더 저장 한도"), 1, 500),
        squads=squads,
    )
    servers = tuple(
        _whole(part, t("스캔할 서버"), 1, 99999)
        for part in re.split(r"[,\s]+", form.scan_servers.strip())
        if part
    )
    return replace(profile, account=account, scan_servers=servers)


def _number(text: str, what: str, low: float, high: float) -> float:
    try:
        value = float(text)
    except ValueError:
        value = -1.0
    if not low <= value <= high:
        raise InputError(
            t(
                "{what}: {low:g}에서 {high:g} 사이의 숫자로 적으세요.",
                what=what,
                low=low,
                high=high,
            )
        )
    return value


def _whole(text: str, what: str, low: int, high: int) -> int:
    if not text.strip().isdigit():
        raise InputError(t("{what}: 숫자로 적으세요.", what=what))
    return int(_number(text, what, low, high))


# -- commands ------------------------------------------------------------------------


def worker(*args: str) -> list[str]:
    # pythonw has no console to print to, and the output is what is shown.
    python = Path(sys.executable)
    if python.name.lower() == "pythonw.exe":
        python = python.with_name("python.exe")
    return [str(python), "-m", "dw_collector.ui_worker", *args]


def run_now(window: str, job: Job) -> list[str]:
    if job.is_scan:
        return worker("--instance", window, *job.command, "--now")
    return worker("--instance", window, "auto", "--only", job.name, "--wait", str(WAIT_SECONDS))


def scan_account(window: str, *, restart: bool) -> list[str]:
    return worker("--instance", window, "account-scan", *(["--restart"] if restart else []))


def start(argv: list[str]) -> subprocess.Popen[str]:
    return subprocess.Popen(
        argv,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        creationflags=NO_WINDOW if sys.platform == "win32" else 0,
    )


def has_task_named(name: str) -> bool | None:
    """Whether Windows has this task and starts it; None where it cannot be asked."""
    xml = _task(name)
    return None if xml is None else bool(xml) and not _disabled(xml)


def slots() -> dict[str, Slot]:
    """When the Windows tasks start the collector's scans, as they are registered."""
    found = {}
    for job in JOBS.values():
        xml = _task(job.task) if job.task else None
        if xml and not _disabled(xml) and (slot := _slot(xml)) is not None:
            found[job.name] = slot
    return found


def _slot(xml: str) -> Slot | None:
    start = re.search(r"<StartBoundary>([^<]+)</StartBoundary>", xml)
    every = re.search(r"<Interval>P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?</Interval>", xml)
    if start is None or every is None:
        return None
    days, hours, minutes = (int(part or 0) for part in every.groups())
    apart = timedelta(days=days, hours=hours, minutes=minutes)
    try:
        first = datetime.fromisoformat(start.group(1))
    except ValueError:
        return None
    if first.tzinfo is not None:
        first = first.astimezone().replace(tzinfo=None)
    return Slot(first, apart) if apart > timedelta(0) else None


def _task(name: str) -> str | None:
    """How Windows describes a task; empty without it, None where it cannot be asked."""
    try:
        asked = subprocess.run(
            ["schtasks", "/query", "/tn", name, "/xml"],
            capture_output=True,
            timeout=20.0,
            check=False,
            creationflags=NO_WINDOW if sys.platform == "win32" else 0,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return (
        asked.stdout.replace(b"\0", b"").decode("utf-8", "replace") if not asked.returncode else ""
    )


def _disabled(xml: str) -> bool:
    """Of the task itself: a trigger has an <Enabled> of its own."""
    whole = re.search(r"<Settings>.*?</Settings>", xml, re.DOTALL)
    return whole is not None and "<Enabled>false</Enabled>" in whole.group()


def clock(scan_task: bool | None) -> list[str]:
    """The run the open program starts where Windows has no task for it."""
    return worker("auto", *([] if scan_task else ["--without-tasks"]))


#: What the elevated PowerShell runs. It has a window of its own that closes, so
#: what it said goes through a file.
_ELEVATED = """
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$log = [IO.Path]::GetTempFileName()
$inner = "& '{script}' -Only {task} -Collector '{collector}'{scans} *> '$log'; exit `$LASTEXITCODE"
$coded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($inner))
try {{
    $run = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru `
        -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $coded
    Get-Content $log
    exit $run.ExitCode
}} catch {{
    Write-Output $_.Exception.Message
    exit 1
}} finally {{
    Remove-Item $log -ErrorAction SilentlyContinue
}}
"""


def register_task(collector: Path, scan_task: bool | None) -> list[str]:
    """Have Windows start the runner every two minutes. It asks for an administrator."""

    def quoted(path: Path) -> str:
        return str(path).replace("'", "''")

    script = _ELEVATED.format(
        script=quoted(collector.parents[1] / "scripts" / "windows" / "register-chores.ps1"),
        task=AUTO_TASK,
        collector=quoted(collector),
        scans="" if scan_task else " -WithoutTasks",
    )
    coded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    return ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", coded]


def open_window(title: str) -> bool:
    """Start the BlueStacks instance of that name."""
    from dw_collector.console.state import HD_PLAYER

    name = instances.installed().get(title)
    if name is None or not HD_PLAYER.exists():
        return False
    subprocess.Popen([str(HD_PLAYER), "--instance", name])
    return True
