"""What the control window shows, and what it makes of what is typed."""

from __future__ import annotations

import base64
import subprocess
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from dw_collector.cloud.schedule import Schedule
from dw_collector.control import model
from dw_collector.control.model import InputError
from dw_collector.ui_worker import account_scan, auto, idle, profiles
from dw_collector.ui_worker.accounts import Account, Squad
from dw_collector.ui_worker.jobs import JOBS
from dw_collector.ui_worker.profiles import Profile, Rule, Settings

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


def test_the_title_does_not_hold_the_runs_back() -> None:
    main = pytest.importorskip("dw_collector.control.__main__")
    assert idle.protected_term(main.TITLE, "python.exe", idle.DEFAULT_PROTECTED_TERMS) is None


def test_windows_are_listed_once_and_the_main_account_is_marked() -> None:
    found = model.windows(["Farm", "wonderedoffduck"], ["farm", "N/A"], ["farm", "old"])
    assert [(w.key, w.running, w.main) for w in found] == [
        ("farm", True, False),
        ("old", False, False),
        ("wonderedoffduck", False, True),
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


def test_a_window_is_allowed_only_once_its_account_is_known(tmp_path: Path) -> None:
    with pytest.raises(InputError, match="계정 스캔"):
        model.allow(Settings(), "farm", True)
    with pytest.raises(InputError, match="본계정"):
        model.allow(Settings(), "wonderedoffduck", True)
    twin = profiles.put(Settings(), Profile("farm", account=Account("farm", "77", 580)))
    with pytest.raises(InputError, match="같은 서버"):
        model.allow(twin, "farm", True)
    good = profiles.put(Settings(), Profile("farm", account=Account("farm", "77", 601)))
    saved = model.change(tmp_path, lambda _: model.allow(good, "farm", True))
    assert saved.profile("farm").allowed
    assert profiles.load(tmp_path) == saved


def test_only_squads_the_routines_can_tell_are_asked_for() -> None:
    assert set(model.SQUAD_NUMBERS) == set(auto.PORTRAITS)


def test_without_windows_tasks_the_scans_say_when_they_come_round(tmp_path: Path) -> None:
    history = model.History(tmp_path, "collector")

    def when(tasks: bool) -> tuple[str, str]:
        rows = model.rows(Settings(), "collector", history, None, NOW, tasks=tasks)
        row = next(r for r in rows if r.job.name == "camp")
        return row.timetable, row.upcoming

    assert when(True) == ("기본 (Windows 작업)", "")
    assert when(False) == ("기본 (480분마다)", "곧")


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
