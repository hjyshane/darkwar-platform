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
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from pathlib import Path

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import instances, profiles
from dw_collector.ui_worker.account_scan import Found
from dw_collector.ui_worker.accounts import Squad
from dw_collector.ui_worker.jobs import PET_REST, SQUADS, Job, has_task, missing, offered
from dw_collector.ui_worker.profiles import Profile, Rule, Settings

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

LABELS = {
    SQUADS: "부대별 좀비 레벨",
    "energy_seconds": "에너지 회복 시간",
    PET_REST: "1번 펫 스킬 쿨타임",
    "radar_store": "레이더 저장 한도",
}


class InputError(ValueError):
    """What was typed cannot be used; the message is for the owner."""


# -- windows ---------------------------------------------------------------------


@dataclass(frozen=True)
class WindowRow:
    title: str
    running: bool
    #: The main account's: shown, and not to be chosen.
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


def rows(
    settings: Settings,
    window: str,
    history: History,
    found: Found | None,
    now: datetime,
    *,
    tasks: bool = True,
) -> list[Row]:
    """`tasks`: whether this PC has the Windows tasks that start scans."""
    profile = settings.profile(window)
    return [
        _row(profile, job, history, found, now, by_task=tasks and has_task(profile.window, job))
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
) -> Row:
    rule = profile.rule(job.name)
    broken = history.broken(job)
    notes = []
    if broken:
        notes.append(f"실패로 꺼짐: {broken}" if broken is not True else "실패로 꺼짐")
    if lacks := missing(job, profile.account):
        notes.append(f"{', '.join(LABELS[need] for need in lacks)} 입력 필요")
    if found is not None and job.name in found.unfit:
        notes.append(found.unfit[job.name])
    if job.by_layout and profile.window != instances.COLLECTOR_WINDOW:
        notes.append("쉘터 건물 배치가 콜렉터와 같아야 함")
    return Row(
        job=job,
        on=rule.on,
        timetable=timetable(job, rule, by_task=by_task),
        upcoming="" if broken else _upcoming(job, rule, history, now, by_task=by_task),
        last=history.last(job),
        note=" · ".join(notes),
        broken=bool(broken),
    )


def timetable(job: Job, rule: Rule, *, by_task: bool) -> str:
    if rule.at:
        text = "매일 " + ", ".join(rule.at)
    elif rule.every is not None:
        text = f"{rule.every}분마다"
    elif job.switch_only:
        text = "킬데이"
    elif by_task:
        text = "기본 (Windows 작업)"
    elif job.is_scan:
        text = f"기본 ({job.every}분마다)"
    else:
        text = "기본 (알아서)"
    if rule.once:
        text += " + 예약 " + ", ".join(f"{t:%m/%d %H:%M}" for t in rule.once)
    return text


def _upcoming(job: Job, rule: Rule, history: History, now: datetime, *, by_task: bool) -> str:
    if rule.opened(now) is not None:
        return "지금"
    times = [t for t in rule.once if t > now]
    if rule.on:
        for text in rule.at:
            hour, minute = (int(part) for part in text.split(":"))
            at = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            times.append(at if at > now else at + timedelta(days=1))
        elsewhere = by_task and rule.every is None
        if not rule.at and not elsewhere and not job.switch_only:
            times.append(max(now, history.due(job)))
    if not times:
        return ""
    first = min(times)
    if first <= now:
        return "곧"
    return f"{first:%H:%M}" if first.date() == now.date() else f"{first:%m/%d %H:%M}"


class History:
    """What the runs left behind, read without making a file or holding one."""

    def __init__(self, folder: Path, window: str) -> None:
        chores = "chores.db" if window == instances.COLLECTOR_WINDOW else f"chores-{window}.db"
        self.auto, self.chores = folder / f"auto-{window}.db", folder / chores
        self._states = _table(
            self.auto, "select name, ready_at, failures, disabled, detail from routine_state"
        )
        self._steps = _table(
            self.chores, "select name, ready_at, failures, disabled, detail from routine_state"
        )
        self._last = _table(self.auto, "select name, at, ok, detail from last_run")

    @staticmethod
    def _key(job: Job) -> str:
        return f"scan:{job.name}" if job.is_scan else job.name

    def broken(self, job: Job) -> str | bool:
        """Why failures switched it off; for a chore, which of its steps they did."""
        if job.is_scan:
            off = [step for step in steps(job) if self._steps.get(step, (0, 0, 0))[2]]
            return ", ".join(off) if off else False
        state = self._states.get(job.name)
        return (state[3] or True) if state is not None and state[2] else False

    def due(self, job: Job) -> datetime:
        state = self._states.get(self._key(job))
        return datetime.fromtimestamp(state[0]) if state is not None else datetime.min

    def last(self, job: Job) -> str:
        run = self._last.get(self._key(job))
        if run is None:
            return ""
        at, ok, detail = run
        return (
            f"{datetime.fromtimestamp(at):%m/%d %H:%M} {'완료' if ok else '실패'} {detail}".strip()
        )


def _table(path: Path, query: str) -> dict[str, tuple]:  # type: ignore[type-arg]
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


# -- what the owner changes ----------------------------------------------------------


def change(folder: Path, edit: Callable[[Settings], Settings]) -> Settings:
    """Edit the file as it stands now, not as the window last saw it."""
    settings = profiles.prune(edit(profiles.load(folder)), datetime.now())
    profiles.save(folder, settings)
    return settings


def allow(settings: Settings, window: str, allowed: bool) -> Settings:
    profile = settings.profile(window)
    if allowed:
        if instances.is_main(window):
            raise InputError("본계정 창에서는 자동화를 켤 수 없습니다 (ADR-0003).")
        if not profile.account.uid:
            raise InputError("먼저 계정 스캔을 하고 계정 정보를 저장하세요.")
        if (why := profiles.shared_server(settings, profile.window)) is not None:
            raise InputError(f"같은 서버의 두 계정은 한 PC에서 함께 자동화할 수 없습니다. ({why})")
    return profiles.put(settings, replace(profile, allowed=allowed))


def set_timetable(rule: Rule, kind: str, text: str) -> Rule:
    """`kind`: "auto", "every" (minutes) or "at" (clock times)."""
    if kind == "auto":
        return replace(rule, every=None, at=())
    if kind == "every":
        if not text.strip().isdigit() or int(text) < profiles.MIN_EVERY:
            raise InputError(f"간격은 {profiles.MIN_EVERY}분 이상의 숫자로 적으세요.")
        return replace(rule, every=int(text), at=())
    return replace(rule, every=None, at=clocks(text))


def clocks(text: str) -> tuple[str, ...]:
    found = set()
    for part in re.split(r"[,\s]+", text.strip()):
        try:
            found.add(datetime.strptime(part, "%H:%M").strftime("%H:%M"))
        except ValueError:
            raise InputError("시각은 09:30, 21:10 처럼 적으세요.") from None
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
        raise InputError("예약은 21:10 또는 12-25 21:10 처럼 적으세요.") from None
    if at <= now:
        raise InputError("이미 지난 시각입니다.")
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
        Squad(number, _whole(level, f"{number}부대 레벨", 1, MAX_LEVEL))
        for number, level in zip(SQUAD_NUMBERS, form.levels, strict=True)
        if level.strip()
    )
    uid = form.uid.strip()
    if uid and not uid.isdigit():
        raise InputError("UID는 숫자입니다.")
    rest = form.pet_rest_hours.strip()
    account = replace(
        profile.account,
        uid=uid,
        server=_whole(form.server, "서버", 1, 99999),
        energy_seconds=_number(form.energy_seconds, "에너지 회복 시간", 60, 600),
        first_pet_rest=timedelta(hours=_number(rest, "펫 스킬 쿨타임", 1, 200)) if rest else None,
        radar_store=_whole(form.radar_store, "레이더 저장 한도", 1, 500),
        squads=squads,
    )
    servers = tuple(
        _whole(part, "스캔할 서버", 1, 99999)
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
        raise InputError(f"{what}: {low:g}에서 {high:g} 사이의 숫자로 적으세요.")
    return value


def _whole(text: str, what: str, low: int, high: int) -> int:
    if not text.strip().isdigit():
        raise InputError(f"{what}: 숫자로 적으세요.")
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
    return asked.returncode == 0 and not _disabled(asked.stdout)


def _disabled(xml: bytes) -> bool:
    """Of the task itself: a trigger has an <Enabled> of its own."""
    text = xml.replace(b"\0", b"").decode("utf-8", "replace")
    whole = re.search(r"<Settings>.*?</Settings>", text, re.DOTALL)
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
