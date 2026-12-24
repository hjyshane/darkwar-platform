"""What the game itself says an account has, for its entry in the control program.

A login carries nearly all of it with the account's uid, so the scan is a login
to wait for and nothing on the screen to press. Two things are not in it: the
zombie level of the squads after the first, and how long the first pet's skill
rests. Those the owner fills in.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime
from itertools import pairwise
from pathlib import Path
from typing import Any

from dw_collector.ui_worker.account_state import (
    ACT_CARD,
    ENERGY,
    HERO_GEAR,
    LOGINS,
    RADAR,
)

#: One energy takes 300 s, less what skills add to the speed. Read off the
#: collector's pushes on 2026-12-24: 272.7 s, which is 300 / 1.10.
FULL_SECONDS = 300.0
SPEEDS = tuple(range(0, 65, 5))
#: Two pushes that lie a whole number of energies apart, to within this.
CLOSE = 0.35
#: Beyond this many energies the rates can no longer be told apart by CLOSE.
FAR = 60
ENOUGH = 3
FULL_SQUAD = 5
#: petId of the four skills in the first row, in their order.
PETS = (101, 102, 103, 104)
#: A hero's daily ability: its number in `heroEffectSkills`, and its name here.
ABILITIES = {30301: "에너지 100", 30424: "레이더 이벤트", HERO_GEAR: "장비 재료"}
#: Useless to an account without an alliance.
WITH_ALLIANCE = (
    "alliance_help",
    "auto_rally_join",
    "chat_packet_open",
    "zombie_rally",
    "duel_score",
    "alliance",
)


@dataclass(frozen=True)
class Found:
    """One reading. What could not be read is None, never a guess."""

    window: str
    uid: str
    name: str
    server: int
    read_at: str
    energy_seconds: float | None
    #: Squads with five heroes, and the zombie level each is known to beat.
    squads: tuple[tuple[int, int | None], ...]
    radar_level: int | None
    #: For the owner to look over: what it is, and what was read.
    notes: tuple[tuple[str, str], ...]
    #: Jobs that would find nothing to do here, and why.
    unfit: dict[str, str]


def energy_seconds(marks: Iterable[int]) -> float | None:
    """The time one energy takes, from the instants (ms) the game counts it from.

    The marks of one account lie whole energies apart until its energy is full
    and starts anew; those of another account of that server do not fit. The
    rate that most neighbours agree on is taken, if enough do and it is alone.
    """
    times = sorted(set(marks))
    gaps = [(b - a) / 1000 for a, b in pairwise(times)]
    score: dict[float, int] = {}
    for speed in SPEEDS:
        each = FULL_SECONDS / (1 + speed / 100)
        score[each] = sum(
            1
            for gap in gaps
            if 1 <= (n := round(gap / each)) <= FAR and abs(gap - n * each) < CLOSE
        )
    best, second = sorted(score, key=lambda each: -score[each])[:2]
    if score[best] < ENOUGH or score[best] == score[second]:
        return None
    return round(best, 1)


def _whole(gap: float, each: float) -> bool:
    count = round(gap / each)
    return 1 <= count <= FAR and abs(gap - count * each) < CLOSE


def _squads(p: dict[str, Any]) -> tuple[tuple[int, int | None], ...]:
    full = sorted(
        int(f["index"])
        for f in p.get("army_formation") or ()
        if len(f.get("heroes") or f.get("tempHeroes") or ()) >= FULL_SQUAD
    )
    # The season's zombies are beaten one level after another, by the best squad.
    beaten = (p.get("seasonInfo") or {}).get("fightWinLv")
    top = int(beaten) if isinstance(beaten, int | float) and beaten > 0 else None
    return tuple((number, top if number == 1 else None) for number in full)


def read_login(
    window: str,
    payload: dict[str, Any],
    at: datetime,
    marks: Sequence[int] = (),
    radar_level: int | None = None,
) -> Found:
    user = payload["user"]
    pets = {int(pet["petId"]) for pet in payload.get("petsArr") or () if pet.get("skill")}
    first_row = [n for n, pet in enumerate(PETS, 1) if pet in pets]
    acts = sorted(
        ACT_CARD[int(card["id"])]
        for card in payload.get("residentSkills") or ()
        if int(card.get("id", 0)) in ACT_CARD
    )
    abilities = {
        int(skill["effectId"]): skill.get("num") for skill in payload.get("heroEffectSkills") or ()
    }
    known = [f"{ABILITIES[i]} ({abilities[i]:g})" for i in ABILITIES if abilities.get(i)]
    season = payload.get("seasonInfo") or {}
    unfit: dict[str, str] = {}
    if not user.get("allianceId"):
        unfit |= dict.fromkeys(WITH_ALLIANCE, "연맹이 없음")
    if not first_row:
        unfit["pet_skill_use"] = "첫 줄 펫 스킬이 없음"
    if not acts:
        unfit["survivor_act_use"] = "act가 없음"
    return Found(
        window=window,
        uid=str(user["uid"]),
        name=str(payload.get("playerName") or user.get("name") or ""),
        server=int(user["serverId"]),
        read_at=at.isoformat(),
        energy_seconds=energy_seconds(marks),
        squads=_squads(payload),
        radar_level=radar_level,
        notes=(
            ("연맹", "있음" if user.get("allianceId") else "없음"),
            ("시즌", str(season.get("season", "?"))),
            ("펫 스킬(첫 줄)", ", ".join(map(str, first_row)) or "없음"),
            ("act", ", ".join(map(str, acts)) or "없음"),
            ("영웅 하루 능력", ", ".join(known) or "없음"),
            ("레이더 레벨", str(radar_level) if radar_level else "못 읽음 (레이더를 열면 읽힘)"),
        ),
        unfit=unfit,
    )


# -- the journal ----------------------------------------------------------------


def _login_of(text: str) -> dict[str, Any] | None:
    payload: dict[str, Any] = json.loads(text)
    user = payload.get("user")
    if not isinstance(user, dict) or not user.get("uid") or not user.get("serverId"):
        return None
    return payload


def newest_login(
    conn: sqlite3.Connection, since_rowid: int, uid: str
) -> tuple[datetime, dict[str, Any]] | None:
    """The account's last login in the journal after that row."""
    for at, text in conn.execute(
        "select captured_at, payload_json from raw_observations"
        " where rowid > ? and source_command in (?, ?) order by rowid desc",
        (since_rowid, *LOGINS),
    ):
        payload = _login_of(text)
        if payload is not None and str(payload["user"]["uid"]) == uid:
            return datetime.fromisoformat(at), payload
    return None


def logins_since(
    conn: sqlite3.Connection, since_rowid: int, since: datetime, others: frozenset[str]
) -> dict[str, tuple[datetime, dict[str, Any]]]:
    """By uid, the logins that came after a restart and are no other window's."""
    found: dict[str, tuple[datetime, dict[str, Any]]] = {}
    for at, text in conn.execute(
        "select captured_at, payload_json from raw_observations"
        " where rowid > ? and source_command in (?, ?) order by rowid",
        (since_rowid, *LOGINS),
    ):
        when = datetime.fromisoformat(at)
        payload = _login_of(text)
        if when < since or payload is None:
            continue
        uid = str(payload["user"]["uid"])
        if uid not in others:
            found[uid] = (when, payload)
    return found


def surroundings(
    conn: sqlite3.Connection, since_rowid: int, uid: str, server: int
) -> tuple[list[int], int | None]:
    """The energy marks of the server's accounts, and this one's radar level.

    The radar's answer names nobody. It is taken for this account's while this
    one was the last of the server to log in, as account_state.fold does.
    """
    marks: list[int] = []
    level: int | None = None
    speaker: str | None = None
    for command, value in conn.execute(
        "select source_command, case source_command"
        " when ? then json_extract(payload_json, '$.lastStaminaTime')"
        " when ? then json_extract(payload_json, '$.detectInfo.level')"
        " else json_extract(payload_json, '$.user.uid') end"
        " from raw_observations where rowid > ? and collected_from_server_id = ?"
        " and source_command in (?, ?, ?, ?) order by rowid",
        (ENERGY, RADAR, since_rowid, server, ENERGY, RADAR, *LOGINS),
    ):
        if command in LOGINS:
            speaker = str(value) if value is not None else None
        elif command == ENERGY and isinstance(value, int) and value > 0:
            marks.append(value)
        elif command == RADAR and isinstance(value, int) and speaker == uid:
            level = value
    return marks, level


# -- the file the program reads ---------------------------------------------------


def path_of(folder: Path, window: str) -> Path:
    return folder / f"scan-{window}.json"


def write(folder: Path, found: Found) -> Path:
    path = path_of(folder, found.window)
    path.write_text(json.dumps(asdict(found), ensure_ascii=False, indent=1), encoding="utf-8")
    return path


def read(folder: Path, window: str) -> Found | None:
    try:
        node = json.loads(path_of(folder, window).read_text(encoding="utf-8"))
        node["squads"] = tuple((n, level) for n, level in node["squads"])
        node["notes"] = tuple((a, b) for a, b in node["notes"])
        return Found(**node)
    except (OSError, ValueError, TypeError, KeyError):
        return None
