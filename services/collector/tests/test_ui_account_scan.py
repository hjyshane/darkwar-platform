"""What is read of an account from its login."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from dw_collector.ui_worker import account_scan as scan

AT = datetime(2026, 12, 24, 3, tzinfo=UTC)
START = 1_798_000_000_000


def _login(uid: str = "77", **more: Any) -> dict[str, Any]:
    squad = [{"heroUuid": n, "index": n} for n in range(5)]
    return {
        "user": {"uid": uid, "serverId": 601, "allianceId": "a", "name": "x"},
        "playerName": "Farmer",
        "seasonInfo": {"season": 3, "fightWinLv": 31},
        "army_formation": [
            {"index": 2, "tempHeroes": squad},
            {"index": 1, "tempHeroes": squad},
            {"index": 3, "tempHeroes": squad[:2]},
        ],
        "petsArr": [{"petId": 101, "skill": {"skillId": 103}}, {"petId": 103, "skill": {}}],
        "residentSkills": [{"id": 1}, {"id": 2}],
        "heroEffectSkills": [{"effectId": 30301, "num": 100}],
        **more,
    }


def _marks(each: float, counts: list[int]) -> list[int]:
    marks, at = [], float(START)
    for count in counts:
        marks.append(int(at))
        at += count * each * 1000
    return [*marks, int(at)]


@pytest.mark.parametrize("speed", [0, 10, 25])
def test_the_rate_is_what_the_energy_marks_agree_on(speed: int) -> None:
    each = 300 / (1 + speed / 100)
    assert scan.energy_seconds(_marks(each, [1, 3, 2, 7, 1])) == round(each, 1)


def test_a_rate_is_not_guessed() -> None:
    assert scan.energy_seconds([]) is None
    assert scan.energy_seconds(_marks(300, [1, 1])) is None
    assert scan.energy_seconds([START, START + 1234, START + 98_765]) is None


def test_a_login_fills_in_what_it_says() -> None:
    found = scan.read_login("farm", _login(), AT)
    assert (found.uid, found.name, found.server) == ("77", "Farmer", 601)
    assert found.squads == ((1, 31), (2, None))
    assert found.unfit == {}
    notes = dict(found.notes)
    assert notes["펫 스킬(첫 줄)"] == "1"
    assert notes["act"] == "1, 4"
    assert notes["영웅 하루 능력"] == "에너지 100 (100)"


def test_what_an_account_has_not_is_said_at_the_job() -> None:
    bare = {"user": {"uid": 5, "serverId": 601}}
    found = scan.read_login("farm", bare, AT)
    assert found.squads == ()
    assert found.energy_seconds is None
    assert found.unfit["pet_skill_use"] == "첫 줄 펫 스킬이 없음"
    assert {"alliance_help", "zombie_rally", "survivor_act_use"} <= set(found.unfit)


def test_the_reading_survives_the_file(tmp_path: Path) -> None:
    found = scan.read_login("farm", _login(), AT, radar_level=20)
    scan.write(tmp_path, found)
    assert scan.read(tmp_path, "farm") == found
    assert scan.read(tmp_path, "other") is None
    scan.path_of(tmp_path, "farm").write_text("{", encoding="utf-8")
    assert scan.read(tmp_path, "farm") is None


@pytest.fixture
def journal() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.execute(
        "create table raw_observations (source_command text, captured_at text,"
        " collected_from_server_id integer, payload_json text)"
    )
    return conn


def _add(conn: sqlite3.Connection, command: str, minutes: int, payload: object) -> None:
    conn.execute(
        "insert into raw_observations values (?, ?, 601, ?)",
        (command, (AT + timedelta(minutes=minutes)).isoformat(), json.dumps(payload)),
    )


def test_a_login_is_found_by_its_account(journal: sqlite3.Connection) -> None:
    _add(journal, "init", 0, _login("77", mark=1))
    _add(journal, "login.init", 5, _login("77", mark=2))
    _add(journal, "init", 9, _login("88"))
    found = scan.newest_login(journal, 0, "77")
    assert found is not None and found[1]["mark"] == 2
    assert scan.newest_login(journal, 0, "99") is None


def test_after_a_restart_only_a_new_and_unknown_account_counts(
    journal: sqlite3.Connection,
) -> None:
    for minutes, uid in ((0, "77"), (6, "66"), (7, "88")):
        _add(journal, "init", minutes, _login(uid))
    _add(journal, "init", 8, {"user": None})
    since = AT + timedelta(minutes=5)
    assert set(scan.logins_since(journal, 0, since, frozenset({"66"}))) == {"88"}


def test_the_radar_is_the_last_logins(journal: sqlite3.Connection) -> None:
    _add(journal, "init", 0, _login("88"))
    _add(journal, "get.detect.info", 1, {"detectInfo": {"level": 7}})
    assert scan.surroundings(journal, 0, "77", 601) == ([], None)
    _add(journal, "init", 2, _login("77"))
    _add(journal, "get.detect.info", 3, {"detectInfo": {"level": 20}})
    _add(journal, "push.formation.stamina.update.new", 4, {"lastStaminaTime": START})
    assert scan.surroundings(journal, 0, "77", 601) == ([START], 20)
