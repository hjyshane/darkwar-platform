"""What was taken today already is known from the journal, and not looked for."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

import pytest

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import auto
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import (
    DAY_GEARS,
    HERO_GEAR,
    VIP_CHEST,
    AccountState,
    fold,
)
from dw_collector.ui_worker.accounts import Account

ME, OTHER = "111", "222"
RESET = datetime(2026, 12, 25, 2, tzinfo=UTC)
NOW = RESET + timedelta(hours=3)


def _row(command: str, at: datetime, payload: dict[str, Any]) -> tuple[str, datetime, str]:
    return command, at, json.dumps(payload)


def _login(at: datetime, uid: str = ME, vip: int = 1, gears: datetime | None = None) -> Any:
    used = [] if gears is None else [{"effectId": HERO_GEAR, "time": gears.timestamp() * 1000}]
    vips = {"vipInfo": {"everyDayReward": vip}}
    return _row("init", at, {"user": {"uid": uid}, "vip": vips, "heroEffectSkills": used})


def _gears(at: datetime) -> Any:
    skill = {"effectId": HERO_GEAR, "time": at.timestamp() * 1000}
    return _row("use.hero.effect.skill", at, {"effectSkill": skill})


def _chest(at: datetime) -> Any:
    return _row("vip.get.every.day.reward", at, {"reward": [], "vipInfo": {}})


def _today(*rows: Any) -> set[str]:
    return {name for name, at in fold(rows, ME, 273.0).taken if at >= RESET}


def test_a_login_tells_what_was_taken_before_it() -> None:
    at = NOW - timedelta(hours=1)
    # The chest is still there at 1, and gone at 0.
    assert _today(_login(at)) == set()
    assert _today(_login(at, vip=0)) == {VIP_CHEST}
    assert _today(_login(at, gears=RESET + timedelta(minutes=5))) == {DAY_GEARS}
    # Yesterday's; and a login that ran in as the day began still speaks of it.
    assert _today(_login(at, gears=RESET - timedelta(minutes=5))) == set()
    assert _today(_login(RESET + timedelta(seconds=20), vip=0)) == set()


def test_what_is_taken_by_hand_counts_only_where_nobody_else_plays() -> None:
    long_ago = NOW - timedelta(days=2)
    took = [_gears(NOW), _chest(NOW)]
    assert _today(_login(long_ago), *took) == {DAY_GEARS, VIP_CHEST}
    # These name nobody. Another account of this server may still be logged in,
    # although ours was the last one to be.
    hour_ago = NOW - timedelta(hours=1)
    mixed = [_login(hour_ago, OTHER), _login(NOW - timedelta(minutes=30))]
    assert _today(_login(long_ago), *mixed, *took) == set()
    # Nor is it known who was there before the journal begins.
    assert _today(_login(hour_ago), *took) == set()
    # Our next login says it for sure.
    again = _login(NOW + timedelta(hours=1), vip=0, gears=NOW)
    assert _today(_login(long_ago), *mixed, *took, again) == {DAY_GEARS, VIP_CHEST}


def test_a_refused_chest_was_not_taken() -> None:
    refused = _row("vip.get.every.day.reward", NOW, {"error": "E1"})
    assert _today(_login(NOW - timedelta(days=2)), refused) == set()


@pytest.mark.parametrize("name", [VIP_CHEST, DAY_GEARS])
def test_what_is_taken_is_passed_over_without_the_screen(
    name: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    done: list[str] = []

    def routine(turn: auto.Turn) -> auto.Done:
        done.append(name)
        return auto.Done("took it", 60.0)

    assert name in auto.ROUTINES
    monkeypatch.setattr(auto, "ROUTINES", {name: routine})
    monkeypatch.setattr(auto, "to_map", lambda screen: None)

    class Screen:
        """Anything asked of it but the time is a use of the screen."""

        def time_left(self) -> float:
            return 140.0

    def run(taken: datetime | None, only: str | None = None) -> list[str]:
        state = AccountState(taken=() if taken is None else ((name, taken),))
        account = Account("collector", ME, 580, routines=frozenset({name}))
        turn = auto.Turn(cast(ch.ChoreScreen, Screen()), account, state, NOW, (), history)
        return [o.detail for o in auto.run_due(turn, history, NOW.timestamp, only)]

    history = Schedule(tmp_path / "a.db")
    assert run(RESET + timedelta(minutes=5)) == ["already taken"]
    assert done == []
    assert history.ready_at(name) == (RESET + timedelta(days=1, minutes=5)).timestamp()
    assert run(RESET + timedelta(minutes=5)) == []
    # Somebody who presses "run now" is not argued with.
    assert run(RESET + timedelta(minutes=5), only=name) == ["took it"]
    history.make_due(name)
    assert run(RESET - timedelta(minutes=5)) == ["took it"]
    history.make_due(name)
    assert run(None) == ["took it"]
    history.close()
