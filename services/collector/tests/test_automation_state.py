"""Since when automation has not reached its window: written by one process, read by another."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
import typer

from dw_collector import automation_state
from dw_collector.storage.journal import Journal
from dw_collector.sync.heartbeat import assess, report
from dw_collector.ui_worker import __main__ as main
from dw_collector.ui_worker.guard import AdbGuardError

T = 1_766_600_000.0


def test_nothing_wrong_says_nothing(tmp_path: Path) -> None:
    assert automation_state.stopped(tmp_path, T) is None
    automation_state.clear(tmp_path, "collector")


def test_the_first_stop_is_kept_through_the_ones_after(tmp_path: Path) -> None:
    for minutes in (0, 2, 60):
        automation_state.note(tmp_path, "collector", "no window", T + minutes * 60)
    assert automation_state.stopped(tmp_path, T + 3700) == {
        "since": int(T),
        "windows": "collector",
        "reason": "no window",
    }
    automation_state.clear(tmp_path, "collector")
    assert automation_state.stopped(tmp_path, T + 3700) is None


def test_a_stop_nobody_repeats_is_forgotten(tmp_path: Path) -> None:
    automation_state.note(tmp_path, "collector", "no window", T)
    later = T + automation_state.FORGET_AFTER + 1
    assert automation_state.stopped(tmp_path, later) is None
    automation_state.note(tmp_path, "collector", "no window", later)
    found = automation_state.stopped(tmp_path, later)
    assert found is not None
    assert found["since"] == int(later)


def test_several_windows_are_named_with_the_oldest_stop(tmp_path: Path) -> None:
    automation_state.note(tmp_path, "farm", "b", T + 60)
    automation_state.note(tmp_path, "collector", "a", T)
    found = automation_state.stopped(tmp_path, T + 61)
    assert found == {"since": int(T), "windows": "collector, farm", "reason": "a"}


@pytest.mark.parametrize("text", ["", "[]", "{}", '{"since": "x", "at": 1, "why": ""}'])
def test_a_broken_file_is_no_stop(tmp_path: Path, text: str) -> None:
    (tmp_path / "auto-collector.stopped.json").write_text(text, encoding="utf-8")
    assert automation_state.stopped(tmp_path, T) is None


def _refuse(why: str) -> Any:
    def resolve(_adb: str) -> tuple[Any, str]:
        raise typer.Exit(code=2) from AdbGuardError(why)

    return resolve


def test_a_window_that_is_not_there_is_noted(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("DW_UI_KILL_SWITCH_FILE", raising=False)
    monkeypatch.setattr(main, "_resolve", _refuse("no single window"))
    with pytest.raises(typer.Exit):
        main._resolve_noted("adb", "collector", tmp_path)
    found = automation_state.stopped(tmp_path)
    assert found is not None
    assert found["reason"] == "no single window"


def test_the_kill_switch_is_not_a_fault(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    switch = tmp_path / "stop"
    switch.touch()
    monkeypatch.setenv("DW_UI_KILL_SWITCH_FILE", str(switch))
    monkeypatch.setattr(main, "_resolve", _refuse("kill switch"))
    automation_state.note(tmp_path, "collector", "no window")
    with pytest.raises(typer.Exit):
        main._resolve_noted("adb", "collector", tmp_path)
    assert automation_state.stopped(tmp_path) is None


@pytest.mark.parametrize("automation", [None, {"since": 1, "windows": "collector", "reason": ""}])
def test_the_heartbeat_carries_it_only_while_it_lasts(
    journal: Journal, automation: dict[str, Any] | None
) -> None:
    sent: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return httpx.Response(201, json=[])

    client = httpx.Client(base_url="http://fake.local", transport=httpx.MockTransport(handler))
    health = assess(journal, last_packet_at=datetime.now(UTC))
    report(client, "c", health, version="1", automation=automation)
    assert sent[0]["details"].get("automation") == automation
