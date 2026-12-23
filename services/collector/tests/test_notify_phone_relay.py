"""The alert for a game server that moved out of the phone's tunnel."""

from __future__ import annotations

import re
import socket
from pathlib import Path

import pytest

from dw_collector.notify import phone_relay
from dw_collector.notify.phone_relay import TUNNELLED, moved_messages, resolve
from dw_collector.notify.worker import NotifyConfig, NotifyWorker, Row

GCP, AWS = TUNNELLED
ON: dict[str, Row] = {"phone_relay": {"enabled": True, "channel": "alarm"}}
QR_SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "windows" / "show_phone_relay_qr.py"


def _worker() -> NotifyWorker:
    return NotifyWorker(NotifyConfig(supabase_url="http://supabase.test", secret_key="k"))


def test_nothing_is_said_while_every_name_leads_into_the_tunnel() -> None:
    assert moved_messages("alarm", lambda host: [TUNNELLED[host]]) == []


def test_a_name_that_swaps_to_the_other_tunnelled_address_is_not_a_move() -> None:
    assert moved_messages("alarm", lambda host: [TUNNELLED[AWS]]) == []


def test_a_new_address_is_told_with_the_whole_line_to_paste() -> None:
    answers = {**TUNNELLED, GCP: "35.1.2.3"}
    [message] = moved_messages("alarm", lambda host: [answers[host]])
    assert message.channel == "alarm"
    assert message.event == "phone_relay"
    assert GCP in message.body
    assert "`34.48.132.238/32, 35.1.2.3/32, 75.2.106.185/32`" in message.body


def test_two_moves_at_once_each_carry_both_new_addresses() -> None:
    """The line replaces the whole list, so pasting either must not drop the other."""
    answers = {GCP: "35.1.2.3", AWS: "35.1.2.4"}
    messages = moved_messages("alarm", lambda host: [answers[host]])
    assert len(messages) == 2
    line = "`34.48.132.238/32, 35.1.2.3/32, 35.1.2.4/32, 75.2.106.185/32`"
    assert all(line in message.body for message in messages)


def test_the_same_move_has_one_key_whatever_order_dns_answers_in() -> None:
    first = moved_messages("alarm", lambda host: ["35.1.2.3", "35.1.2.4"])
    second = moved_messages("alarm", lambda host: ["35.1.2.4", "35.1.2.3"])
    assert [m.idempotency_key for m in first] == [m.idempotency_key for m in second]
    assert len({m.idempotency_key for m in first}) == len(TUNNELLED)


def test_a_failed_lookup_is_not_a_move_and_does_not_hide_the_other_name() -> None:
    def resolver(host: str) -> list[str]:
        if host == GCP:
            raise socket.gaierror("no such host")
        return ["35.1.2.3"]

    [message] = moved_messages("alarm", resolver)
    assert AWS in message.body


def test_a_blocked_name_answers_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    def answer(*_: object) -> list[tuple[object, ...]]:
        return [(2, 1, 6, "", (ip, 0)) for ip in ("0.0.0.0", "192.168.86.1", "35.1.2.3")]

    monkeypatch.setattr(socket, "getaddrinfo", answer)
    assert resolve(GCP) == {"35.1.2.3"}


def test_no_name_is_looked_up_while_the_event_is_off(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(channel: str) -> list[object]:
        raise AssertionError("looked up while switched off")

    monkeypatch.setattr("dw_collector.notify.worker.moved_messages", refuse)
    assert _worker().phone_relay_candidates({}) == []
    off: dict[str, Row] = {"phone_relay": {"enabled": False, "channel": "alarm"}}
    assert _worker().phone_relay_candidates(off) == []


def test_the_worker_runs_it_on_the_routed_channel(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[str] = []
    monkeypatch.setattr(
        "dw_collector.notify.worker.moved_messages", lambda channel: asked.append(channel) or []
    )
    worker = _worker()
    assert worker.phone_relay_candidates in worker.sources()
    worker.phone_relay_candidates(ON)
    assert asked == ["alarm"]


def test_the_qr_script_makes_a_tunnel_with_the_same_addresses() -> None:
    """The script runs without this package, so it keeps its own copy."""
    line = re.search(r"^GAME_ADDRESSES = \((.*)\)$", QR_SCRIPT.read_text(encoding="utf-8"), re.M)
    assert line is not None
    assert set(re.findall(r'"([\d.]+)"', line[1])) == set(phone_relay.TUNNELLED.values())
