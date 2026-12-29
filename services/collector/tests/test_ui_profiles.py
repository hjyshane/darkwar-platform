"""What the owner chose for each window, and that a run keeps to it."""

from __future__ import annotations

import sqlite3
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from typer.testing import CliRunner

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import __main__ as cli
from dw_collector.ui_worker import auto, instances, profiles
from dw_collector.ui_worker.accounts import COLLECTOR, Account, Squad
from dw_collector.ui_worker.jobs import JOBS, ROUTINE_JOBS, SCAN_JOBS, missing, offered
from dw_collector.ui_worker.profiles import Profile, Rule, Settings
from dw_collector.ui_worker.reads import COMMANDS

NOON = datetime(2026, 12, 24, 12, 0)
FARM = Profile(
    "farm",
    allowed=True,
    account=Account("farm", "77", 601, squads=(Squad(1, 30),)),
    rules={"mail_claim": Rule(on=True), "camp": Rule(on=True)},
)


def _with(*made: Profile, paused: bool = False) -> Settings:
    settings = Settings(paused=paused)
    for profile in made:
        settings = profiles.put(settings, profile)
    return settings


# -- the list of jobs ---------------------------------------------------------------


def test_the_list_is_what_the_code_can_do() -> None:
    assert {job.name for job in ROUTINE_JOBS} == auto.NAMES
    assert {job.name for job in SCAN_JOBS} == {"map-scan", *COMMANDS}
    assert COLLECTOR.routines <= set(JOBS)


def test_another_window_is_not_offered_the_collectors_own_reads() -> None:
    names = {job.name for job in offered("farm")}
    assert "zombie_rally" in names and "camp" in names
    assert not names & {"duel_scan", "rankings", "centers"}


def test_a_rally_needs_squads() -> None:
    job = JOBS["zombie_rally"]
    assert missing(job, Account("farm", "77", 601)) == ["squads"]
    assert missing(job, FARM.account) == []


# -- without a file, and with one -------------------------------------------------------


def test_without_a_file_the_collector_does_what_the_code_says(tmp_path: Path) -> None:
    settings = profiles.load(tmp_path)
    collector = settings.profile("collector")
    assert collector.allowed and collector.account == COLLECTOR
    assert {n for n, r in collector.rules.items() if r.on} == COLLECTOR.routines | {
        job.name for job in SCAN_JOBS
    }
    assert collector.scan_servers == (579, 580)
    assert profiles.windows_to_run(settings) == ["collector"]
    # Played by hand: only its map scan, which was there before.
    pagoda = settings.profile("pagoda")
    assert not pagoda.allowed
    assert [n for n, r in pagoda.rules.items() if r.on] == ["map-scan"]
    assert not settings.profile("somebody").allowed


def test_the_file_gives_back_what_was_saved(tmp_path: Path) -> None:
    rule = Rule(on=True, every=30, once=(NOON,))
    made = profiles.set_rule(_with(FARM), "farm", "radio_recruit", rule)
    made = profiles.set_rule(made, "farm", "mail_claim", Rule(on=True, at=("09:30", "21:10")))
    profiles.save(tmp_path, made)
    assert profiles.load(tmp_path) == made
    assert made.profile("farm").account.routines == {"radio_recruit", "mail_claim"}
    assert [p.name for p in tmp_path.iterdir()] == [profiles.FILE]


def test_a_cleared_cooldown_stays_cleared(tmp_path: Path) -> None:
    collector = Settings().profile("collector")
    assert collector.account.first_pet_rest is not None
    cleared = replace(collector, account=replace(collector.account, first_pet_rest=None))
    profiles.save(tmp_path, _with(cleared))
    assert profiles.load(tmp_path).profile("collector").account.first_pet_rest is None
    # Not mentioned at all is another thing: then the code's holds.
    path = tmp_path / profiles.FILE
    path.write_text('{"windows": {"collector": {"account": {"server": 580}}}}', encoding="utf-8")
    kept = profiles.load(tmp_path).profile("collector").account.first_pet_rest
    assert kept == collector.account.first_pet_rest


def test_a_routine_switched_off_stays_off_and_a_new_one_comes_on(tmp_path: Path) -> None:
    settings = profiles.set_rule(profiles.load(tmp_path), "collector", "mail_claim", Rule())
    profiles.save(tmp_path, settings)
    text = (tmp_path / profiles.FILE).read_text(encoding="utf-8")
    # As if vip_claim were reviewed into the code after the file was written.
    (tmp_path / profiles.FILE).write_text(text.replace('"vip_claim"', '"gone"'), encoding="utf-8")
    routines = profiles.load(tmp_path).profile("collector").account.routines
    assert "mail_claim" not in routines
    assert "vip_claim" in routines
    assert routines <= auto.NAMES


@pytest.mark.parametrize("text", ["{", "[]", '{"windows": {"a": {"account": {"server": "x"}}}}'])
def test_a_broken_file_stops_everything(
    tmp_path: Path, text: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / profiles.FILE).write_text(text, encoding="utf-8")
    with pytest.raises(profiles.ProfileError):
        profiles.load(tmp_path)
    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "j.db"))
    assert CliRunner().invoke(cli.app, ["auto"]).exit_code == 2


# -- when ---------------------------------------------------------------------------------


def test_a_clock_time_is_open_for_an_hour() -> None:
    rule = Rule(on=True, at=("11:30", "23:40"))
    assert rule.opened(NOON) == NOON.replace(hour=11, minute=30)
    assert not rule.may_run(NOON.replace(hour=13))
    # Over midnight it is still yesterday's.
    assert rule.opened(NOON.replace(hour=0, minute=10)) == datetime(2026, 12, 23, 23, 40)
    assert replace(rule, on=False).opened(NOON) is None


def test_a_reserved_time_runs_a_job_that_is_off_too() -> None:
    rule = Rule(once=(NOON,))
    assert rule.may_run(NOON + timedelta(minutes=59))
    assert not rule.may_run(NOON + timedelta(minutes=60))
    assert not rule.may_run(NOON - timedelta(minutes=1))


def test_a_reserved_time_makes_it_due_once(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "h.db")
    rule, now = Rule(on=True, at=("12:00",)), NOON.timestamp()
    history.succeeded("mail_claim", now - 60, 7200)
    assert auto.may_run(history, "mail_claim", rule, now)
    assert history.is_due("mail_claim", now)
    history.succeeded("mail_claim", now, 7200)
    assert auto.may_run(history, "mail_claim", rule, now + 60)
    assert not history.is_due("mail_claim", now + 60)


def test_what_failures_switched_off_is_not_brought_back_by_a_timetable(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "h.db")
    for _ in range(3):
        history.failed("mail_claim", 0.0, "lost")
    auto.may_run(history, "mail_claim", Rule(once=(NOON,)), NOON.timestamp())
    assert not history.is_due("mail_claim", NOON.timestamp())


def test_past_reservations_are_dropped() -> None:
    settings = profiles.set_rule(
        _with(FARM), "farm", "mail_claim", Rule(once=(NOON - timedelta(hours=2), NOON))
    )
    kept = profiles.prune(settings, NOON).profile("farm").rule("mail_claim")
    assert kept.once == (NOON,)


# -- scans ----------------------------------------------------------------------------------


def _next(profile: Profile, history: Schedule, now: datetime) -> str | None:
    found = cli.next_scan(profile, history, now)
    return found[0].name if found else None


def test_the_collectors_scans_are_left_to_windows(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "h.db")
    collector = Settings().profile("collector")
    assert _next(collector, history, NOON) is None
    own = {**collector.rules, "camp": Rule(on=True, every=60)}
    assert _next(replace(collector, rules=own), history, NOON) == "camp"
    booked = {**collector.rules, "trucks": Rule(once=(NOON,))}
    assert _next(replace(collector, rules=booked), history, NOON) == "trucks"


def test_without_windows_tasks_the_collectors_scans_come_round(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "h.db")
    collector = Settings().profile("collector")
    found = cli.next_scan(collector, history, NOON, tasks=False)
    assert found is not None and found[0].name == "map-scan"
    history.succeeded("scan:map-scan", NOON.timestamp(), 3600)
    found = cli.next_scan(collector, history, NOON, tasks=False)
    assert found is not None and found[0].name == "alliance"


def test_another_windows_scan_comes_round_by_itself(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "h.db")
    assert _next(FARM, history, NOON) == "camp"
    history.succeeded("scan:camp", NOON.timestamp(), 8 * 3600)
    assert _next(FARM, history, NOON + timedelta(hours=7)) is None
    assert _next(FARM, history, NOON + timedelta(hours=9)) == "camp"


def test_a_reserved_scan_is_tried_again_only_after_a_while(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "h.db")
    profile = replace(FARM, rules={"camp": Rule(once=(NOON,))})
    assert _next(profile, history, NOON) == "camp"
    assert _next(profile, history, NOON + timedelta(minutes=2)) is None
    assert _next(profile, history, NOON + timedelta(minutes=11)) == "camp"
    history.succeeded("_opened_scan:camp", NOON.timestamp(), 0.0)
    assert _next(profile, history, NOON + timedelta(minutes=30)) is None


# -- what is refused --------------------------------------------------------------------------


def test_nothing_runs_in_a_window_that_was_not_allowed() -> None:
    job = JOBS["mail_claim"]
    assert profiles.refusal(_with(FARM), "farm", job) is None
    assert "not allowed" in (profiles.refusal(Settings(), "farm", job) or "")
    assert "paused" in (profiles.refusal(_with(FARM, paused=True), "farm", job) or "")
    nobody = replace(FARM, account=Account("farm", "", 601))
    assert "no account" in (profiles.refusal(_with(nobody), "farm", job) or "")
    bare = replace(FARM, account=Account("farm", "77", 601))
    assert "squads" in (profiles.refusal(_with(bare), "farm", JOBS["zombie_rally"]) or "")


def test_two_accounts_of_one_server_are_told_of_and_not_refused() -> None:
    settings = _with(replace(FARM, account=replace(FARM.account, server=580)))
    assert profiles.same_server(settings, "farm") == ["collector"]
    assert profiles.same_server(settings, "collector") == ["farm"]
    # A PC without the collector's window has no second account.
    assert profiles.same_server(settings, "farm", ["Farm"]) == []
    assert profiles.same_server(_with(FARM), "farm") == []
    for window in ("farm", "collector"):
        assert profiles.refusal(settings, window, JOBS["mail_claim"]) is None


def test_the_collector_is_not_looked_for_on_a_pc_without_it() -> None:
    settings = _with(FARM)
    assert profiles.windows_to_run(settings) == ["collector", "farm"]
    assert profiles.windows_to_run(settings, ["Farm", "Main"]) == ["farm"]
    assert profiles.windows_to_run(replace(settings, paused=True)) == []


def test_an_entered_window_is_let_through_the_main_account_too() -> None:
    assert instances.automatable("Farm", {"farm"}) == "farm"
    assert instances.automatable("WonderingDuck", {"wonderingduck"}) == "wonderingduck"
    for title in ("farm", "", "wonderingduck"):
        with pytest.raises(ValueError, match="not a scanning instance"):
            instances.automatable(title, {"other", ""})


def test_a_window_is_the_one_called_just_that() -> None:
    farm = instances.Instance("farm", 1, "127.0.0.1:5555")
    second = instances.Instance("farm 2", 2, "127.0.0.1:5565")
    serial, denied = instances.collector_and_others([second, farm], collector_title="farm")
    assert serial == farm.endpoint
    assert denied == {second.endpoint}
    # Neither is called just that: it is not guessed which was meant.
    both = [second, replace(farm, title="farm 3")]
    assert instances.collector_and_others(both, collector_title="farm")[0] is None


def test_installed_reads_the_names_bluestacks_was_given(tmp_path: Path) -> None:
    conf = tmp_path / "bluestacks.conf"
    conf.write_text(
        'bst.instance.Pie64.display_name="collector"\n'
        'bst.instance.Pie64_2.display_name="My Farm"\nbst.instance.Pie64.dpi="240"\n',
        encoding="utf-8",
    )
    assert instances.installed(conf) == {"collector": "Pie64", "My Farm": "Pie64_2"}
    assert instances.installed(tmp_path / "none") == {}


# -- one set for every window ---------------------------------------------------------------


def _shared() -> Settings:
    own = replace(FARM, rules={"mail_claim": Rule(every=90), "camp": Rule(on=True, once=(NOON,))})
    return profiles.share(_with(own, Profile("barn", allowed=True)), "farm")


def test_each_window_has_its_own_jobs_unless_told_otherwise() -> None:
    settings = profiles.set_rule(_with(FARM, Profile("barn")), "farm", "vip_claim", Rule(on=True))
    assert settings.shared is None
    assert settings.profile("farm").rule("vip_claim").on
    assert not settings.profile("barn").rule("vip_claim").on


def test_shared_jobs_are_those_of_the_window_they_were_taken_from() -> None:
    settings = _shared()
    for window in ("farm", "barn", "collector"):
        profile = settings.profile(window)
        assert profile.rule("mail_claim") == Rule(every=90)
        assert profile.account.routines == {name for name in auto.NAMES if profile.rule(name).on}
    # A one-time run is a wish for one window.
    assert settings.profile("farm").rule("camp") == Rule(on=True, once=(NOON,))
    assert settings.profile("barn").rule("camp") == Rule(on=True)
    # What only the collector does is not taken from a window that cannot.
    assert settings.profile("collector").rule("rankings").on
    assert not settings.profile("barn").rule("rankings").on


def test_a_change_while_shared_is_every_windows_and_ends_with_the_sharing(tmp_path: Path) -> None:
    before = _shared()
    changed = Rule(on=True, options={"start_at": 60}, once=(NOON,))
    settings = profiles.set_rule(before, "barn", "zombie_rally", changed)
    account = Account("barn", "78", 602)
    settings = profiles.put(settings, replace(settings.profile("barn"), account=account))
    profiles.save(tmp_path, settings)
    assert profiles.load(tmp_path) == settings
    assert settings.profile("barn").rule("zombie_rally") == changed
    assert settings.profile("farm").rule("zombie_rally") == replace(changed, once=())
    assert settings.profile("barn").account.server == 602
    assert settings.profile("farm").account.server == 601
    # Each window's own are as they were, but for the run booked meanwhile.
    apart = profiles.unshare(settings)
    assert apart.profile("farm") == profiles.unshare(before).profile("farm")
    assert not apart.profile("barn").rule("mail_claim").on
    assert apart.profile("barn").rule("zombie_rally") == Rule(once=(NOON,))
    assert apart.profile("collector") == Settings().profile("collector")


# -- the commands -------------------------------------------------------------------------------


@pytest.fixture
def state(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "j.db"))
    monkeypatch.setenv("DW_ENV_FILE", str(tmp_path / "none.env"))
    monkeypatch.delenv("DW_UI_INSTANCE", raising=False)

    def reached(adb: str) -> None:
        raise RuntimeError("reached the emulator")

    monkeypatch.setattr(cli, "_resolve", reached)
    monkeypatch.setattr(cli, "installed", dict)
    return tmp_path


def _reaches(*argv: str) -> bool:
    result = CliRunner().invoke(cli.app, list(argv))
    return "reached the emulator" in str(result.exception)


def test_a_scan_switched_off_does_not_run_from_its_windows_task(state: Path) -> None:
    assert _reaches("chore", "camp")
    profiles.save(state, profiles.set_rule(Settings(), "collector", "camp", Rule()))
    assert not _reaches("chore", "camp")
    assert _reaches("chore", "camp", "--now")
    profiles.save(state, profiles.set_rule(Settings(), "collector", "camp", Rule(True, every=60)))
    assert not _reaches("chore", "camp")


def test_a_window_no_longer_allowed_has_no_scans_either(state: Path) -> None:
    collector = replace(Settings().profile("collector"), allowed=False)
    profiles.save(state, _with(collector))
    assert not _reaches("chore", "camp")
    assert not _reaches("map-scan")


def test_paused_holds_back_the_buttons_too(state: Path) -> None:
    profiles.save(state, Settings(paused=True))
    for argv in (["chore", "camp", "--now"], ["map-scan", "--now"], ["auto"]):
        assert not _reaches(*argv)
    assert not _reaches("auto", "--only", "mail_claim")


def test_with_the_program_closed_the_tasks_rest_when_told_to(
    state: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(cli, "_free_seconds", lambda now: 3600.0)
    monkeypatch.setattr(cli, "_requested_scans", lambda *_: False)
    mark = profiles.ProgramOpen(state)
    runs = (["chore", "camp"], ["map-scan"], ["auto"])
    assert all(_reaches(*argv) for argv in runs)
    profiles.save(state, Settings(background=False))
    assert not any(_reaches(*argv) for argv in runs)
    # A button is somebody asking.
    assert _reaches("chore", "camp", "--now")
    assert _reaches("auto", "--only", "mail_claim")
    assert mark.hold()
    assert all(_reaches(*argv) for argv in runs)
    mark.release()
    assert not any(_reaches(*argv) for argv in runs)


def test_a_second_program_takes_over_the_mark(tmp_path: Path) -> None:
    first, second = profiles.ProgramOpen(tmp_path), profiles.ProgramOpen(tmp_path)
    assert not profiles.program_open(tmp_path)
    assert first.hold() and first.hold()
    assert not second.hold()
    first.release()
    assert not profiles.program_open(tmp_path)
    assert second.hold()
    assert profiles.program_open(tmp_path)
    second.release()


def test_two_runs_that_look_at_once_do_not_see_a_program(tmp_path: Path) -> None:
    mark = profiles.ProgramOpen(tmp_path)
    assert mark.hold()
    mark.release()
    look = sqlite3.connect(tmp_path / profiles.OPEN_LOCK, isolation_level=None)
    look.execute("begin")
    look.execute("select count(*) from sqlite_master").fetchone()
    try:
        assert not profiles.program_open(tmp_path)
    finally:
        look.close()


def test_the_background_switch_is_kept_and_on_in_an_older_file(tmp_path: Path) -> None:
    profiles.save(tmp_path, Settings(background=False))
    assert not profiles.load(tmp_path).background
    (tmp_path / profiles.FILE).write_text('{"paused": false, "windows": {}}', encoding="utf-8")
    assert profiles.load(tmp_path).background


def test_pagoda_is_scanned_as_before_and_acts_only_once_allowed(state: Path) -> None:
    assert _reaches("--instance", "pagoda", "map-scan", "--servers", "579")
    assert not _reaches("--instance", "pagoda", "auto", "--only", "mail_claim")
    account = Account("pagoda", "88", 579)
    profiles.save(state, _with(Profile("pagoda", allowed=True, account=account)))
    assert _reaches("--instance", "pagoda", "auto", "--only", "mail_claim")


def test_a_window_allowed_before_its_scan_has_no_work_and_no_error(state: Path) -> None:
    profiles.save(state, _with(Profile("wonderingduck", allowed=True)))
    ended = CliRunner().invoke(cli.app, ["--instance", "wonderingduck", "auto"])
    assert ended.exit_code == 0
    assert "scan it first" in ended.output
    account = Account("wonderingduck", "88", 580)
    profiles.save(state, _with(Profile("wonderingduck", allowed=True, account=account)))
    assert _reaches("--instance", "wonderingduck", "auto", "--only", "mail_claim")


def test_every_allowed_window_gets_a_run_of_its_own(
    state: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    started: list[list[str]] = []

    class Child:
        def __init__(self, argv: list[str]) -> None:
            started.append(argv)

        def wait(self) -> int:
            return 0

    monkeypatch.setattr(cli.subprocess, "Popen", Child)
    profiles.save(state, _with(FARM))
    assert CliRunner().invoke(cli.app, ["auto", "--without-tasks"]).exit_code == 0
    assert all("--without-tasks" in argv for argv in started)
    assert [argv[argv.index("--instance") + 1] for argv in started] == ["collector", "farm"]
