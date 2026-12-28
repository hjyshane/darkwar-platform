"""Taking a job out of the queue: this turn only, and the runner keeps to it."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from dw_collector.cloud.schedule import Schedule
from dw_collector.control import model
from dw_collector.control.model import InputError, Slot
from dw_collector.ui_worker import __main__ as main
from dw_collector.ui_worker import auto, profiles, scan_requests
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.jobs import JOBS
from dw_collector.ui_worker.profiles import Profile, Rule, Settings
from dw_collector.ui_worker.scan_requests import ScanRequest

NOW = datetime(2026, 12, 23, 12, 0)
HOUR = timedelta(hours=1)


@pytest.fixture(autouse=True)
def _the_day_of_the_tests(monkeypatch: pytest.MonkeyPatch) -> None:
    """Saving drops the bookings that are over, by the real clock."""
    prune = profiles.prune
    monkeypatch.setattr(profiles, "prune", lambda settings, _: prune(settings, NOW))


class Desk:
    """One window whose jobs are the ones given, as the program and a run see it."""

    def __init__(self, folder: Path, window: str = "farm", **rules: Rule) -> None:
        self.folder, self.window = folder, window
        self.slots: dict[str, Slot] = {}
        named = {name.replace("_scan", "-scan"): rule for name, rule in rules.items()}
        account = Account(window, "7", 580)
        profile = Profile(window, allowed=True, account=account, rules=named)
        profiles.save(folder, Settings(profiles={window: profile}))

    def rule(self, name: str) -> Rule:
        return profiles.load(self.folder).profile(self.window).rule(name)

    def due(self, name: str, now: datetime = NOW) -> datetime | None:
        rows = model.rows(
            profiles.load(self.folder),
            self.window,
            model.History(self.folder, self.window),
            None,
            now,
            slots=self.slots,
        )
        return next(row.due for row in rows if row.job.name == name)

    def drop(self, key: str, now: datetime = NOW, asked: tuple[ScanRequest, ...] = ()) -> str:
        return model.drop(self.folder, self.window, key, now, asked, slots=self.slots)

    def runs(self, name: str, at: datetime) -> bool:
        with model.closing(Schedule(self.folder / f"auto-{self.window}.db")) as history:
            return auto.may_run(history, name, self.rule(name), at.timestamp()) and history.is_due(
                name, at.timestamp()
            )


def test_a_routine_is_left_out_for_an_hour_and_stays_on(tmp_path: Path) -> None:
    desk = Desk(tmp_path, mail_claim=Rule(on=True))
    assert desk.due("mail_claim") == NOW
    assert desk.runs("mail_claim", NOW)
    assert desk.drop("mail_claim") == "우편: 이번에는 건너뜁니다. 다음은 13:00."
    assert desk.due("mail_claim") == NOW + HOUR
    assert not desk.runs("mail_claim", NOW + timedelta(minutes=59))
    assert desk.runs("mail_claim", NOW + HOUR)
    assert desk.rule("mail_claim").on


def test_a_run_that_ends_meanwhile_does_not_bring_it_back(tmp_path: Path) -> None:
    desk = Desk(tmp_path, mail_claim=Rule(on=True))
    desk.drop("mail_claim")
    with model.closing(Schedule(tmp_path / "auto-farm.db")) as history:
        history.succeeded("mail_claim", NOW.timestamp(), 60.0)
    assert not desk.runs("mail_claim", NOW + timedelta(minutes=5))


def test_what_comes_once_a_day_is_left_out_for_the_day(tmp_path: Path) -> None:
    desk = Desk(tmp_path, vip_claim=Rule(on=True))
    desk.drop("vip_claim")
    back = desk.due("vip_claim")
    assert back is not None
    reset = model.day_start(NOW.astimezone(model.UTC)) + timedelta(days=1, minutes=5)
    assert back.astimezone(model.UTC) == reset
    # The turn that comes next can be left out as well, before it is there.
    desk.drop("vip_claim")
    assert desk.due("vip_claim") == back + timedelta(days=1)


def test_an_interval_of_the_owners_is_one_turn(tmp_path: Path) -> None:
    desk = Desk(tmp_path, mail_claim=Rule(on=True, every=20))
    desk.drop("mail_claim")
    assert desk.due("mail_claim") == NOW + timedelta(minutes=20)


def test_a_clock_time_is_left_out_and_the_next_one_is_not(tmp_path: Path) -> None:
    desk = Desk(tmp_path, mail_claim=Rule(on=True, at=("11:50", "12:20", "15:00")))
    assert desk.runs("mail_claim", NOW)
    desk.drop("mail_claim")  # 11:50, which is on now
    assert not desk.runs("mail_claim", NOW)
    assert desk.due("mail_claim") == NOW + timedelta(minutes=20)
    desk.drop("mail_claim")  # 12:20, still to come
    assert desk.due("mail_claim") == NOW + timedelta(hours=3)
    assert not desk.runs("mail_claim", NOW + timedelta(minutes=30))
    assert desk.runs("mail_claim", NOW + timedelta(hours=3))
    # Tomorrow all of them are back.
    assert desk.runs("mail_claim", NOW + timedelta(days=1))


def test_clock_times_can_be_left_out_one_after_another(tmp_path: Path) -> None:
    desk = Desk(tmp_path, mail_claim=Rule(on=True, at=("15:00",)))
    first = NOW + timedelta(hours=3)
    for days in range(4):
        assert desk.due("mail_claim") == first + timedelta(days=days)
        desk.drop("mail_claim")
    assert not desk.runs("mail_claim", first + timedelta(days=3))
    assert desk.runs("mail_claim", first + timedelta(days=4))


def test_a_one_time_run_is_cancelled(tmp_path: Path) -> None:
    soon, later = NOW + HOUR, NOW + 5 * HOUR
    desk = Desk(tmp_path, mail_claim=Rule(once=(soon, later)))
    desk.drop("mail_claim")
    assert desk.rule("mail_claim").once == (later,)
    assert not desk.runs("mail_claim", soon)
    assert desk.drop("mail_claim") == "우편: 뺐습니다."
    assert desk.due("mail_claim") is None
    with pytest.raises(InputError, match="이미"):
        desk.drop("mail_claim")


def test_a_one_time_run_booked_afterwards_is_done(tmp_path: Path) -> None:
    desk = Desk(tmp_path, vip_claim=Rule(on=True))
    desk.drop("vip_claim")
    booked = replace(desk.rule("vip_claim"), once=(NOW + HOUR,))
    model.change(tmp_path, lambda s: profiles.set_rule(s, "farm", "vip_claim", booked))
    assert desk.due("vip_claim") == NOW + HOUR
    assert desk.runs("vip_claim", NOW + HOUR)


def test_a_running_one_time_run_and_its_own_timetable_go_together(tmp_path: Path) -> None:
    desk = Desk(tmp_path, mail_claim=Rule(on=True, once=(NOW - timedelta(minutes=5),)))
    desk.drop("mail_claim")
    assert desk.rule("mail_claim").once == ()
    assert desk.due("mail_claim") == NOW + HOUR


def test_new_settings_bring_it_back(tmp_path: Path) -> None:
    desk = Desk(tmp_path, mail_claim=Rule(on=True))
    desk.drop("mail_claim")
    model.look_again(tmp_path, "farm", JOBS["mail_claim"])
    assert desk.runs("mail_claim", NOW)


def test_a_scan_that_windows_starts_is_held_back_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    desk = Desk(tmp_path, "collector", map_scan=Rule(on=True))
    first = NOW + timedelta(minutes=3)
    desk.slots = {"map-scan": Slot(first, HOUR)}
    assert desk.due("map-scan") == first
    desk.drop("map-scan")
    assert desk.due("map-scan") == first + HOUR

    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "live.db"))
    monkeypatch.setattr(main, "_window", lambda: "collector")

    def starts(at: datetime) -> bool:
        class Clock(datetime):
            @classmethod
            def now(cls, tz: object = None) -> datetime:  # type: ignore[override]
                return at

        monkeypatch.setattr(main, "datetime", Clock)
        return main._switched_on("map-scan", now=False)

    assert not starts(first + timedelta(minutes=2))
    assert starts(first + HOUR)


def test_a_scan_that_comes_round_by_itself_waits_too(tmp_path: Path) -> None:
    desk = Desk(tmp_path, map_scan=Rule(on=True))
    desk.drop("map-scan")
    profile = profiles.load(tmp_path).profile("farm")
    with model.closing(Schedule(tmp_path / "auto-farm.db")) as history:
        assert main.next_scan(profile, history, NOW + timedelta(minutes=59)) is None
        assert main.next_scan(profile, history, NOW + HOUR) == (JOBS["map-scan"], None)


def test_a_request_from_the_website_is_passed_over_and_a_new_one_is_not(tmp_path: Path) -> None:
    desk = Desk(tmp_path, "collector", map_scan=Rule(on=True))
    asked = ScanRequest(583, NOW.timestamp() - 120)
    assert "583" in desk.drop("web:583", asked=(asked,))
    assert model.History(tmp_path, "collector").dropped(583) == asked.asked_at
    with model.closing(Schedule(tmp_path / "auto-collector.db")) as history:

        def wanted(*requests: ScanRequest) -> int | None:
            found = scan_requests.next_request(
                requests,
                lambda _: 0.0,
                lambda _: 0.0,
                NOW.timestamp(),
                lambda s: history.ready_at(scan_requests.dropped_key(s)),
            )
            return found and found.server

        assert wanted(asked) is None
        assert wanted(asked, ScanRequest(566, asked.asked_at)) == 566
        assert wanted(ScanRequest(583, asked.asked_at + 60)) == 583


def test_what_runs_now_and_the_kill_day_scan_are_refused(tmp_path: Path) -> None:
    desk = Desk(tmp_path, "collector", duel=Rule())
    with pytest.raises(InputError, match="지금"):
        desk.drop("run:mail_claim")
    with pytest.raises(InputError, match="끄세요"):
        desk.drop("duel_scan")
    assert not (tmp_path / "auto-collector.db").exists()
