"""When a server's Oni King fight is (0446).

``get.ghost.king.activity.info`` -> ``oni_king_times``

The president picks the hour of Oni King Descends (every second week; three
slots on its Sunday), and each server's is its own. The event calendar carries
only the week. The client asks for this at every login, so the hour arrives
without anybody opening the screen:

``battleStartTime`` / ``battleEndTime``
    Milliseconds, 30 minutes apart. Both 0 while nobody has picked an hour, and
    both absent in a week without the event (``success: true`` and nothing
    else). Neither is a fact to store: no row IS "not set yet".
``result``
    0, then 1 once the king is beaten. It changes under the same fight, so it
    is left out of the key and of ``raw``.

The payload names no server and neither does its request, so the row is the
reading account's own server.
"""

from __future__ import annotations

from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict, Field

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.registry import register

PARSER_VERSION = "1.0.0"


class _OniKing(BaseModel):
    model_config = ConfigDict(extra="allow")

    start_ms: int = Field(default=0, alias="battleStartTime", ge=0)
    end_ms: int = Field(default=0, alias="battleEndTime", ge=0)


def _at(milliseconds: int) -> datetime:
    return datetime.fromtimestamp(milliseconds / 1000, tz=UTC)


@register("get.ghost.king.activity.info")
def normalize_oni_king_info(observation: Observation) -> list[NormalizedRow]:
    info = _OniKing.model_validate(observation.payload)
    if info.start_ms == 0 or info.end_ms <= info.start_ms:
        return []
    starts_at = _at(info.start_ms)
    server_id = observation.collected_from_server_id
    # The two times as sent: the same fight read at every login is one row, and
    # a fight moved to another hour is another.
    raw = {"battleStartTime": info.start_ms, "battleEndTime": info.end_ms}
    key = entry_idempotency_key(
        observation, f"oni_king_time:{server_id}", starts_at.isoformat(), raw
    )
    return [
        NormalizedRow(
            target_table="oni_king_times",
            idempotency_key=key,
            row={
                "observation_id": str(observation.observation_id),
                "source_command": observation.source_command,
                "parser_version": PARSER_VERSION,
                "captured_at": observation.captured_at.isoformat(),
                "collector_id": str(observation.collector_id),
                "collected_from_server_id": server_id,
                "raw": raw,
                "snapshot_id": str(stable_uuid(key)),
                "server_id": server_id,
                "starts_at": starts_at.isoformat(),
                "ends_at": _at(info.end_ms).isoformat(),
            },
            entity_refs={},
        )
    ]
