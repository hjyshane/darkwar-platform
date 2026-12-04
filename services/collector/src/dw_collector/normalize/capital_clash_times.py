"""When a Capital Clash starts and ends (0291).

Two commands carry it, and neither needs the screen opened for the clash:

``get.king.info`` -> ``capital_clash_times``
    ``kingInfo.termEndTime`` is the end of the king's term, which is the START
    of the next Capital Clash: the term that began on 2026-10-03 reported
    ``1792245600000`` (2026-10-17 14:00:00 UTC) on 10-08, nine days before the
    battle began at 14:00:04. Two weeks per term (the one after reports
    10-31 14:00). ``finishTime`` is when the LAST battle ended
    (2026-10-17 15:20:04 on the same payload after the fight).
``push.kingdom.fight.finish`` -> ``capital_clash_times``
    ``finishTime`` as the battle ends, with ``occupyAllianceId`` the winner.
    The same instant as ``get.king.info``'s ``finishTime`` afterwards.

A fact is one row: its kind (``start`` or ``finish``) and the instant. Seeing
the same fact again is the same row; seeing a different one is another, and the
window for a game day is read from them in SQL (0291), the latest start and
the first finish after it.

``start`` is the scheduled start, 4 seconds ahead of the first battle tick the
game itself reported (``battleStartTime`` 14:00:04.734 in
``world.get.alliance.city.detail``). That command is NOT used: it describes any
alliance city, and only this one is known to be the capital.

WHOSE CAPITAL (1.1.0, 0364). ``get.king.info`` answers for whichever server's
capital the account is looking at, not the account's own: the 580 account
read 582's, 588's and 567's king between 11-14 and 11-28, and since the port
fix (11-24) the 579 and 629 accounts are captured too. Each fact carries
``server_id``: ``kingInfo.serverId``, else ``occupyServerId``, else the
reading account's server. The finish push names no server and takes the
reader's, which is only as good as the connection's label (the 11-28 push
labelled 580 named SENTINELS, a 629 alliance, as the occupier). The server is
part of the key, so the same instant told to two servers is two facts.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.registry import register

PARSER_VERSION = "1.1.0"

# The game day turns over at 02:00 UTC (midnight server time, UTC-2).
_DAY_TURNS = timedelta(hours=2)


class _King(BaseModel):
    model_config = ConfigDict(extra="allow")

    term_end_ms: int | None = Field(default=None, alias="termEndTime")
    server_id: int | None = Field(default=None, alias="serverId", gt=0)


class _KingInfo(BaseModel):
    model_config = ConfigDict(extra="allow")

    king: _King | None = Field(default=None, alias="kingInfo")
    finish_ms: int | None = Field(default=None, alias="finishTime")
    occupy_alliance: str | None = Field(default=None, alias="occupyAllianceId")
    occupy_server: int | None = Field(default=None, alias="occupyServerId", gt=0)

    def capital_server(self, fallback: int) -> int:
        """The server whose capital this payload describes."""
        if self.king is not None and self.king.server_id is not None:
            return self.king.server_id
        return self.occupy_server if self.occupy_server is not None else fallback


class _Finish(BaseModel):
    model_config = ConfigDict(extra="allow")

    finish_ms: int = Field(alias="finishTime", gt=0)
    occupy_alliance: str | None = Field(default=None, alias="occupyAllianceId")


def _at(milliseconds: int) -> datetime:
    return datetime.fromtimestamp(milliseconds / 1000, tz=UTC)


def _fact(
    observation: Observation,
    kind: str,
    milliseconds: int,
    raw: dict[str, Any],
    occupy_alliance: str | None,
    server_id: int,
) -> NormalizedRow:
    at = _at(milliseconds)
    # The key is the raw field, so the same fact seen in any number of
    # observations is one row, and nothing about WHEN it was seen is in it.
    # key_command: one fact reaches us by two commands (the finish push and
    # the king info after it), and both must land on the same key.
    # The server is in the scope (1.1.0): one start told to the whole group is
    # one fact per server, not one row that names whoever was read first.
    key = entry_idempotency_key(
        observation,
        f"capital_clash_time:{kind}:{server_id}",
        at.isoformat(),
        raw,
        key_command="capital_clash_times",
    )
    return NormalizedRow(
        target_table="capital_clash_times",
        idempotency_key=key,
        row={
            "observation_id": str(observation.observation_id),
            "source_command": observation.source_command,
            "parser_version": PARSER_VERSION,
            "captured_at": observation.captured_at.isoformat(),
            "collector_id": str(observation.collector_id),
            "collected_from_server_id": observation.collected_from_server_id,
            "raw": raw,
            "snapshot_id": str(stable_uuid(key)),
            "kind": kind,
            "at": at.isoformat(),
            "held_on": (at - _DAY_TURNS).date().isoformat(),
            "occupy_alliance_external_id": occupy_alliance,
            "server_id": server_id,
        },
        entity_refs={},
    )


@register("get.king.info")
def normalize_king_info(observation: Observation) -> list[NormalizedRow]:
    info = _KingInfo.model_validate(observation.payload)
    server_id = info.capital_server(observation.collected_from_server_id)
    rows: list[NormalizedRow] = []
    if info.king is not None and info.king.term_end_ms:
        rows.append(
            _fact(
                observation,
                "start",
                info.king.term_end_ms,
                {"termEndTime": info.king.term_end_ms},
                None,
                server_id,
            )
        )
    if info.finish_ms:
        rows.append(
            _fact(
                observation,
                "finish",
                info.finish_ms,
                {"finishTime": info.finish_ms},
                info.occupy_alliance,
                server_id,
            )
        )
    return rows


@register("push.kingdom.fight.finish")
def normalize_fight_finish(observation: Observation) -> list[NormalizedRow]:
    finish = _Finish.model_validate(observation.payload)
    return [
        _fact(
            observation,
            "finish",
            finish.finish_ms,
            {"finishTime": finish.finish_ms},
            finish.occupy_alliance,
            observation.collected_from_server_id,
        )
    ]
