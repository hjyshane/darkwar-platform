"""What the control window shows, and what it makes of what is typed."""

from __future__ import annotations

import base64
import sqlite3
import subprocess
from contextlib import closing, nullcontext
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from dw_collector.cloud import schedule as schedule_mod
from dw_collector.cloud.schedule import Schedule
from dw_collector.control import model
from dw_collector.control.model import InputError
from dw_collector.ui_worker import account_scan, auto, profiles
from dw_collector.ui_worker.accounts import Account, Squad
from dw_collector.ui_worker.jobs import JOBS
from dw_collector.ui_worker.profiles import Profile, Rule, Settings
from dw_collector.ui_worker.scan_requests import ScanRequest

NOW = datetime(2026, 12, 24, 12, 0)
FOUND = account_scan.Found(
    window="farm",
    uid="77",
    name="Farmer",
    server=601,
    read_at="2026-12-24T03:00:00+00:00",
    energy_seconds=272.7,
    squads=((1, 31), (2, None)),
    radar_level=20,
    notes=(),
    unfit={"pet_skill_use": "첫 줄 펫 스킬이 없음"},
)


def _rows(settings: Settings, folder: Path, window: str = "farm") -> dict[str, model.Row]:
    history = model.History(folder, window)
    return {r.job.name: r for r in model.rows(settings, window, history, FOUND, NOW)}


def test_windows_are_listed_once_and_the_main_account_is_marked() -> None:
    found = model.windows(
        ["Farm", "wonderedoffduck", "wonderingduck"], ["farm", "N/A"], ["farm", "old"]
    )
    assert [(w.key, w.running, w.main) for w in found] == [
        ("farm", True, False),
        ("old", False, False),
        ("wonderedoffduck", False, False),
        ("wonderingduck", False, True),
    ]


def test_a_row_says_when_and_what_is_missing(tmp_path: Path) -> None:
    rules = {
        "zombie_rally": Rule(on=True),
        "mail_claim": Rule(on=True, at=("09:30", "21:10")),
        "camp": Rule(on=True, every=90, once=(NOW + timedelta(minutes=5),)),
    }
    rows = _rows(profiles.put(Settings(), Profile("farm", rules=rules)), tmp_path)
    assert rows["zombie_rally"].note == "부대별 좀비 레벨 입력 필요"
    assert rows["mail_claim"].timetable == "매일 09:30, 21:10"
    assert rows["mail_claim"].upcoming == "21:10"
    assert rows["camp"].timetable == "90분마다 + 예약 12/24 12:05"
    assert rows["pet_skill_use"].note == "첫 줄 펫 스킬이 없음"
    assert (rows["vip_claim"].on, rows["vip_claim"].upcoming) == (False, "")
    assert rows["radio_recruit"].note == "쉘터 건물 배치가 콜렉터와 같아야 함"
    # Looking leaves no files behind.
    assert list(tmp_path.iterdir()) == []


def test_a_row_shows_the_last_run_and_what_failures_did(tmp_path: Path) -> None:
    schedule = Schedule(tmp_path / "auto-farm.db")
    schedule.record("mail_claim", NOW.timestamp(), ok=True, detail="3 mails")
    for _ in range(3):
        schedule.failed("vip_claim", NOW.timestamp(), "no box")
    chores = Schedule(tmp_path / "chores-farm.db")
    for _ in range(3):
        chores.failed(model.steps(JOBS["camp"])[0], NOW.timestamp(), "lost")
    rows = _rows(Settings(), tmp_path)
    assert rows["mail_claim"].last == "12/24 12:00 완료 3 mails"
    assert rows["vip_claim"].broken and "no box" in rows["vip_claim"].note
    assert rows["camp"].broken
    for name in ("vip_claim", "camp"):
        model.mend(tmp_path, "farm", JOBS[name])
    rows = _rows(Settings(), tmp_path)
    assert not rows["vip_claim"].broken and not rows["camp"].broken


@pytest.mark.parametrize(
    ("text", "at"),
    [
        ("21:10", datetime(2026, 12, 24, 21, 10)),
        ("9:05", datetime(2026, 12, 25, 9, 5)),
        ("12-25 21:10", datetime(2026, 12, 25, 21, 10)),
        ("1/2 08:00", datetime(2027, 1, 2, 8, 0)),
        ("2026-12-31 08:00", datetime(2026, 12, 31, 8, 0)),
    ],
)
def test_a_booking_is_the_next_such_time(text: str, at: datetime) -> None:
    assert model.booking(text, NOW) == at


@pytest.mark.parametrize("text", ["", "25:00", "tomorrow", "2026-12-01 08:00", "13-40 10:00"])
def test_a_booking_that_cannot_be_read_is_refused(text: str) -> None:
    with pytest.raises(InputError):
        model.booking(text, NOW)


def test_a_timetable_keeps_the_switch_and_the_bookings() -> None:
    rule = Rule(on=True, every=5, once=(NOW,))
    assert model.set_timetable(rule, "at", "9:30 21:10") == replace(
        rule, every=None, at=("09:30", "21:10")
    )
    assert model.set_timetable(rule, "every", "30").every == 30
    assert model.set_timetable(rule, "auto", "") == replace(rule, every=None)
    for kind, text in (("every", "1"), ("every", "x"), ("at", ""), ("at", "9시")):
        with pytest.raises(InputError):
            model.set_timetable(rule, kind, text)


def test_the_reading_fills_the_form_but_not_over_a_level_typed() -> None:
    form = model.form_of(Profile("farm", account=Account("farm", "", 0, squads=(Squad(2, 25),))))
    filled = model.filled(form, FOUND)
    assert (filled.uid, filled.server, filled.energy_seconds) == ("77", "601", "272.7")
    assert filled.levels == ("31", "25", "", "")
    assert model.filled(replace(form, levels=("28", "", "", "")), FOUND).levels[0] == "28"
    profile = model.with_form(Profile("farm"), replace(filled, scan_servers="601 602"))
    assert profile.account.squads == (Squad(1, 31), Squad(2, 25))
    assert profile.account.first_pet_rest is None
    assert profile.scan_servers == (601, 602)
    assert model.form_of(profile) == replace(filled, scan_servers="601, 602")


@pytest.mark.parametrize(
    "wrong",
    [
        {"uid": "abc"},
        {"server": ""},
        {"energy_seconds": "nan"},
        {"energy_seconds": "5"},
        {"pet_rest_hours": "-1"},
        {"levels": ("x", "", "", "")},
        {"scan_servers": "580;x"},
    ],
)
def test_what_makes_no_sense_is_not_saved(wrong: dict[str, object]) -> None:
    form = model.filled(model.form_of(Profile("farm")), FOUND)
    with pytest.raises(InputError):
        model.with_form(Profile("farm"), replace(form, **wrong))  # type: ignore[arg-type]


def test_every_window_can_be_allowed(tmp_path: Path) -> None:
    """The main account's, one not scanned yet, and one of the collector's server."""
    twin = Account("wonderingduck", "77", 580)
    for settings, window in (
        (Settings(), "farm"),
        (Settings(), "wonderingduck"),
        (profiles.put(Settings(), Profile("wonderingduck", account=twin)), "wonderingduck"),
    ):
        saved = model.change(tmp_path, lambda _, s=settings, w=window: model.allow(s, w, True))
        assert saved.profile(window).allowed
        assert profiles.load(tmp_path) == saved
        assert window in profiles.windows_to_run(saved)
        assert not model.allow(saved, window, False).profile(window).allowed


def test_sharing_makes_due_what_it_changed(tmp_path: Path) -> None:
    def ready(window: str, name: str) -> float:
        with closing(Schedule(tmp_path / f"auto-{window}.db")) as schedule:
            return schedule.ready_at(name)

    settings = Settings()
    for window, rule in (("farm", Rule(on=True, every=90)), ("barn", Rule())):
        rules = {"mail_claim": rule, "vip_claim": Rule(on=True)}
        settings = profiles.put(settings, Profile(window, allowed=True, rules=rules))
        with closing(Schedule(tmp_path / f"auto-{window}.db")) as schedule:
            for name in rules:
                schedule.succeeded(name, NOW.timestamp(), 3600.0)
    profiles.save(tmp_path, settings)
    before = profiles.load(tmp_path)
    shared = model.share(tmp_path, "farm", True)
    assert shared.profile("barn").rule("mail_claim").every == 90
    assert ready("barn", "mail_claim") == 0
    assert min(ready("barn", "vip_claim"), ready("farm", "mail_claim")) > NOW.timestamp()
    assert model.share(tmp_path, "farm", False) == before


def test_what_to_know_before_a_window_is_allowed() -> None:
    known = profiles.put(Settings(), Profile("farm", account=Account("farm", "77", 601)))
    assert model.cautions(known, "farm") == []
    assert ["모르는 계정" in text for text in model.cautions(Settings(), "farm")] == [True]
    twin = Account("wonderingduck", "77", 580)
    both = profiles.put(Settings(), Profile("wonderingduck", account=twin))
    main, server = model.cautions(both, "wonderingduck")
    assert "본계정" in main
    assert "collector" in server
    assert model.cautions(both, "wonderingduck", ["wonderingduck"]) == [main]


def test_only_squads_the_routines_can_tell_are_asked_for() -> None:
    assert set(model.SQUAD_NUMBERS) == set(auto.PORTRAITS)


def test_without_windows_tasks_the_scans_say_when_they_come_round(tmp_path: Path) -> None:
    history = model.History(tmp_path, "collector")

    def when(tasks: bool) -> tuple[str, str]:
        rows = model.rows(Settings(), "collector", history, None, NOW, tasks=tasks)
        row = next(r for r in rows if r.job.name == "camp")
        return row.timetable, row.upcoming

    assert when(True) == ("Windows 작업의 시각", "")
    assert when(False) == ("8시간마다", "곧")


def test_a_scan_shows_when_its_windows_task_comes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    registered = {
        "DarkWar-MapScan": ("2026-12-23T00:03:00", "PT1H"),
        "DarkWar-ChoreCamp": ("2026-12-23T01:14:00", "PT8H"),
        "DarkWar-ChoreRankings": ("2026-12-22T20:45:00", "P1D"),
        "DarkWar-ChoreTrucks": ("2026-12-22T00:14:00", "PT0S"),
    }

    def answer(argv: list[str], **_: object) -> subprocess.CompletedProcess[bytes]:
        start, every = registered.get(argv[3], ("", ""))
        xml = f"<StartBoundary>{start}</StartBoundary><Interval>{every}</Interval>"
        return subprocess.CompletedProcess(argv, 0 if start else 1, xml.encode("utf-16"), b"")

    monkeypatch.setattr(model.subprocess, "run", answer)
    slots = model.slots()
    assert set(slots) == {"map-scan", "camp", "rankings"}
    history = model.History(tmp_path, "collector")
    rows = {
        r.job.name: r for r in model.rows(Settings(), "collector", history, None, NOW, slots=slots)
    }
    assert [(rows[n].timetable, rows[n].upcoming) for n in ("map-scan", "camp", "rankings")] == [
        ("매시 03분", "12:03"),
        ("01:14부터 8시간마다", "17:14"),
        ("매일 20:45", "20:45"),
    ]


def test_every_job_says_what_it_does_and_when() -> None:
    script = model.COLLECTOR_DIR.parents[1] / "scripts" / "windows" / "register-chores.ps1"
    registered = script.read_text(encoding="utf-8")
    for job in JOBS.values():
        assert len(job.about) > 15, job.name
        assert job.when or job.is_scan, job.name
        assert not job.is_scan or f"Name = '{job.task}'" in registered, job.name


def test_the_kill_day_scan_shows_its_day(tmp_path: Path) -> None:
    history = model.History(tmp_path, "collector")

    def due(now: datetime) -> datetime | None:
        rows = model.rows(Settings(), "collector", history, None, now)
        return next(r for r in rows if r.job.name == "duel_scan").due

    starts = model.kill_day(NOW)
    assert starts.astimezone(UTC) == datetime(2026, 12, 26, 2, tzinfo=UTC)
    assert due(NOW) == starts
    during = starts + timedelta(hours=3)
    assert due(during) == during


def test_a_jobs_own_numbers_are_kept_shown_and_checked(tmp_path: Path) -> None:
    job = JOBS["zombie_rally"]
    rule = model.set_options(Rule(on=True), job, {"start_at": "90", "keep": "", "bags": "12"})
    assert rule.options == {"start_at": 90, "bags": 12}
    settings = profiles.set_rule(Settings(), "farm", job.name, rule)
    profiles.save(tmp_path, settings)
    assert profiles.load(tmp_path).profile("farm").rule(job.name) == rule
    assert _rows(settings, tmp_path)[job.name].timetable == "에너지가 90 차면 · 가방 하루 12개"
    assert model.timetable(job, Rule(on=True), by_task=False) == "에너지가 15 차면"
    timed = replace(rule, at=("09:30",))
    said = "매일 09:30 · 에너지 90부터 · 가방 하루 12개"
    assert model.timetable(job, timed, by_task=False) == said
    assert model.set_options(rule, job, {"start_at": "15", "bags": "0"}).options == {}
    for wrong in ("14", "201", "많이"):
        with pytest.raises(InputError, match="시작할 에너지"):
            model.set_options(rule, job, {"start_at": wrong})


def test_a_file_cannot_ask_for_more_than_the_program_allows() -> None:
    node = {"on": True, "options": {"bags": 100000, "start_at": 1, "rubies": 5000}}
    assert profiles._rule("zombie_rally", node).options == {"bags": 200, "start_at": 15}
    assert profiles._rule("mail_claim", node).options == {}


def test_new_settings_do_not_wait_for_the_old_time(tmp_path: Path) -> None:
    model.look_again(tmp_path, "farm", JOBS["mail_claim"])
    assert not (tmp_path / "auto-farm.db").exists()
    schedule = Schedule(tmp_path / "auto-farm.db")
    schedule.succeeded("mail_claim", NOW.timestamp(), 9999)
    schedule.succeeded("scan:camp", NOW.timestamp(), 9999)
    for name in ("mail_claim", "camp"):
        model.look_again(tmp_path, "farm", JOBS[name])
    assert schedule.is_due("mail_claim", NOW.timestamp())
    assert not schedule.is_due("scan:camp", NOW.timestamp())


# -- the queue and the log ---------------------------------------------------------------


def test_the_queue_has_what_runs_then_what_is_due_then_what_comes(tmp_path: Path) -> None:
    at = NOW.timestamp()
    schedule = Schedule(tmp_path / "auto-collector.db")
    schedule.succeeded("mail_claim", at, 3600)
    schedule.succeeded("vip_claim", at, 600)
    schedule.succeeded("alliance_help", at, -60)
    schedule.started("radar_events", at - 30)
    history = model.History(tmp_path, "collector")
    assert history.running(NOW) == {}  # nobody has the screen: it was killed
    lock = sqlite3.connect(tmp_path / "chores.lock.db", isolation_level=None)
    lock.execute("BEGIN EXCLUSIVE")
    running = history.running(NOW)
    assert history.running(NOW + timedelta(hours=1)) == {}
    lock.close()
    rows = [
        r
        for r in model.rows(Settings(), "collector", history, None, NOW)
        if r.job.name in ("mail_claim", "vip_claim", "alliance_help", "radar_events")
    ]
    lines = model.queue(rows, running, NOW)
    assert [(line.state, line.label, line.when) for line in lines] == [
        ("실행 중", "레이더", "11:59부터"),
        ("차례 대기", "연맹 도움", ""),
        ("예정", "VIP 상자", "12:10"),
        ("예정", "우편", "13:00"),
    ]


def test_maps_asked_for_on_the_website_stand_before_the_routines(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    at = NOW.timestamp()
    schedule = Schedule(tmp_path / "auto-collector.db")
    schedule.succeeded("_scan_began_566", at - 60, 0.0)
    asks: list[int] = []

    def take(_client: object) -> list[ScanRequest]:
        asks.append(1)
        return [ScanRequest(566, at - 90), ScanRequest(583, at - 120)]

    monkeypatch.setattr(model.scan_requests, "open_client", lambda: nullcontext(None))
    monkeypatch.setattr(model.scan_requests, "take", take)
    history = model.History(tmp_path, "collector")
    # 566 was read after it was asked for, and is on its way to the database.
    found = model.requests(Settings(), "collector", history, NOW)
    assert [r.server for r in found] == [583]
    lines = model.queue([], {}, NOW, found)
    assert [(w.state, w.label, w.when) for w in lines] == [
        ("차례 대기", "지도 스캔 583 (웹 요청)", "11:58 요청")
    ]
    assert [w.state for w in model.queue([], {"web:583": NOW}, NOW, found)] == ["실행 중"]
    earlier = {"map:583": NOW - timedelta(minutes=3)}
    assert len(model.queue([], earlier, NOW, found)) == 2
    # Where nobody would do the scan, the website is not told that we listen.
    off = profiles.set_rule(Settings(), "collector", "map-scan", Rule())
    for settings, window in ((Settings(paused=True), "collector"), (off, "collector")):
        assert model.requests(settings, window, history, NOW) == []
    assert model.requests(Settings(), "farm", history, NOW) == []
    assert len(asks) == 1


def test_the_log_folds_the_same_ending_and_names_it(tmp_path: Path) -> None:
    schedule = Schedule(tmp_path / "auto-farm.db")
    at = NOW.timestamp()
    schedule.record("alliance_help", at, ok=True, detail="helped")
    for minute in (1, 3, 5):
        schedule.record("alliance_help", at + 60 * minute, ok=True, detail="nobody is asking")
        schedule.record("map:566", at + 60 * minute + 1, ok=False, detail=f"lost {minute}")
    log = model.History(tmp_path, "farm").log()
    assert [(model.label_of(r.name), r.ending, r.times) for r in log] == [
        ("지도 스캔 566", "실패 lost 5", 1),
        ("연맹 도움", "완료 도움 요청 없음", 3),
        ("지도 스캔 566", "실패 lost 3", 1),
        ("지도 스캔 566", "실패 lost 1", 1),
        ("연맹 도움", "완료 도움을 누름", 1),
    ]
    assert log[1].at == NOW + timedelta(minutes=5)


def test_the_log_does_not_grow_for_ever(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(schedule_mod, "LOG_KEEPS", 10)
    schedule = Schedule(tmp_path / "auto-farm.db")
    for n in range(20):
        schedule.record("a", float(n), ok=True, detail=str(n))
    log = model.History(tmp_path, "farm").log()
    assert [run.detail for run in log] == [str(n) for n in range(19, 9, -1)]


def test_what_repeats_does_not_push_the_rest_out(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(schedule_mod, "LOG_KEEPS", 10)
    schedule = Schedule(tmp_path / "auto-farm.db")
    schedule.record("rare", 0.0, ok=False, detail="once")
    for n in range(1, 31):
        schedule.record("a", float(n), ok=True, detail="same")
        schedule.record("b", float(n), ok=True, detail="same")
    log = model.History(tmp_path, "farm").log()
    assert [(run.name, run.times) for run in log] == [("b", 30), ("a", 30), ("rare", 1)]


def test_what_is_said_in_korean_is_still_said_by_the_routines() -> None:
    worker = model.COLLECTOR_DIR / "src" / "dw_collector" / "ui_worker"
    code = "".join(p.read_text(encoding="utf-8") for p in worker.glob("*.py"))
    # SQLite's own words, when the screen's lock is taken.
    unsaid = {said for said in model.SAID if f'"{said}"' not in code}
    assert unsaid == {"database is locked"}


def test_a_column_sorts_by_what_it_means_and_empty_cells_stay_last() -> None:
    table = pytest.importorskip("dw_collector.control.table")
    lines = [
        table.Line(key, (key,), (when,))
        for key, when in (("b", NOW), ("none", None), ("a", NOW - timedelta(days=1)))
    ]
    assert [line.key for line in table.in_order(lines, 0, False)] == ["a", "b", "none"]
    assert [line.key for line in table.in_order(lines, 0, True)] == ["b", "a", "none"]


def test_the_buttons_start_the_same_commands_as_the_tasks() -> None:
    assert model.run_now("farm", JOBS["camp"])[-5:] == [
        "--instance",
        "farm",
        "chore",
        "camp",
        "--now",
    ]
    assert model.run_now("farm", JOBS["mail_claim"])[3:8] == [
        "--instance",
        "farm",
        "auto",
        "--only",
        "mail_claim",
    ]
    assert "--restart" not in model.scan_account("farm", restart=False)


# -- the Windows task ----------------------------------------------------------------

TASK = """<?xml version="1.0" encoding="UTF-16"?>
<Task><Settings>{whole}<Hidden>false</Hidden></Settings>
<Triggers><TimeTrigger><Enabled>false</Enabled></TimeTrigger></Triggers></Task>"""


@pytest.mark.parametrize(
    ("code", "out", "there"),
    [
        (0, TASK.format(whole="").encode(), True),
        (0, TASK.format(whole="<Enabled>true</Enabled>").encode("utf-16"), True),
        (0, TASK.format(whole="<Enabled>false</Enabled>").encode(), False),
        (0, TASK.format(whole="<Enabled>false</Enabled>").encode("utf-16"), False),
        (1, b"", False),
    ],
)
def test_a_task_that_is_switched_off_is_no_task(
    monkeypatch: pytest.MonkeyPatch, code: int, out: bytes, there: bool
) -> None:
    def answer(argv: list[str], **_: object) -> subprocess.CompletedProcess[bytes]:
        return subprocess.CompletedProcess(argv, code, out, b"")

    monkeypatch.setattr(model.subprocess, "run", answer)
    assert model.has_task_named(model.AUTO_TASK) is there


def test_the_open_program_starts_scans_only_where_no_task_does() -> None:
    assert model.clock(True)[-1] == "auto"
    assert model.clock(False)[-1] == model.clock(None)[-1] == "--without-tasks"


def _said(argv: list[str]) -> str:
    return base64.b64decode(argv[-1]).decode("utf-16-le")


def test_only_the_runner_is_registered_and_told_who_starts_the_scans() -> None:
    script = model.COLLECTOR_DIR.parents[1] / "scripts" / "windows" / "register-chores.ps1"
    assert script.exists()
    alone = _said(model.register_task(model.COLLECTOR_DIR, False))
    assert f"& '{script}' -Only DarkWar-Auto -Collector '{model.COLLECTOR_DIR}'" in alone
    assert " -WithoutTasks *>" in alone
    assert "-Verb RunAs" in alone
    assert "-WithoutTasks" not in _said(model.register_task(model.COLLECTOR_DIR, True))
    text = script.read_text(encoding="utf-8")
    assert "[string]$Only" in text and "[switch]$WithoutTasks" in text
    assert "Name = 'DarkWar-Auto'" in text


def test_a_quote_in_the_path_stays_inside_the_quotes() -> None:
    folder = Path("C:/it's/services/collector")
    assert "it''s" in _said(model.register_task(folder, True))
