"""domain.al.war.member.score.his → furnace_fury_scores (0388).

A past Furnace Fury battle's member board, opened from the battle history
(`domain.al.his`). The same shape as the day's board
(`al.fight.act.member.score`, furnace_fury.py): `alInfo` for the alliance
whose board it is and `memberScores` [{uid, name, score, ...}].

THE RESPONSE DOES NOT SAY WHICH BATTLE. Its request does: `allianceId` and
`flag`, the battle's `startTime` in epoch milliseconds. So this command is
registered `wants_request` and reads the paired request
(request_log.with_request); without one it writes nothing rather than guess —
the raw observation stays journalled and a later `backfill` pairs it again.
Checked on 2026-12-11: the request for flag 1796702400000 (2026-12-08 04:00
UTC) returned 50 members whose uids and scores equal the day's board read at
04:34:48 UTC on 12-08; flag 1796130000000 (12-01 13:00 UTC, a battle with no
fighters) returned an empty list.

Rows go to furnace_fury_scores dated by the BATTLE's game day, in the day
board's key namespace: a member entry that did not change is the row the day's
board already wrote, and the readers of that table (attendance, the event
verdicts) count past battles nobody opened on the day.
"""

from __future__ import annotations

from datetime import UTC, datetime

from dw_collector.models import NormalizedRow, Observation
from dw_collector.normalize.furnace_fury import board_rows, game_day
from dw_collector.registry import register

PARSER_VERSION = "1.0.0"

# The day board's command: one namespace for one fact (entry_idempotency_key).
_KEY_COMMAND = "al.fight.act.member.score"
# Below this an epoch is in seconds, not milliseconds.
_MIN_EPOCH_MS = 10**12


def battle_start(observation: Observation) -> datetime | None:
    """The battle a history board answers, from its paired request's `flag`;
    None when there is no request, no usable flag, or the request names a
    different alliance from the board."""
    request = observation.request
    if not request:
        return None
    flag = request.get("flag")
    if not isinstance(flag, int) or isinstance(flag, bool) or flag < _MIN_EPOCH_MS:
        return None
    asked_for = request.get("allianceId")
    alliance = observation.payload.get("alInfo")
    board_alliance = alliance.get("allianceId") if isinstance(alliance, dict) else None
    if isinstance(asked_for, str) and asked_for and asked_for != board_alliance:
        return None
    return datetime.fromtimestamp(flag / 1000, tz=UTC)


@register("domain.al.war.member.score.his", wants_request=True)
def normalize(observation: Observation) -> list[NormalizedRow]:
    started = battle_start(observation)
    if started is None:
        return []
    return board_rows(
        observation,
        held_on=game_day(started),
        parser_version=PARSER_VERSION,
        key_command=_KEY_COMMAND,
    )
