"""Fixture sanitizers: real captures in, committable fixtures out.

Deterministic by design — running the extractor twice over the same pcap
yields byte-identical fixtures. Sanitized: player uids (server suffix
preserved — uid embeds the home server, see D-1), names, map coordinates
(pointId), and the alliance id. Structure, field names, and every other
value stay exactly as decoded, because the fixture's job is to pin the real
protocol shape.
"""

from __future__ import annotations

import base64
import hashlib
import json
from collections.abc import Callable
from typing import Any

from dw_collector.protocol.worldmap import (
    WorldMapDecodeError,
    decode_point,
    mask_people,
)

UID_SUFFIX_LEN = 6


def _fake_uid(original: str) -> str:
    """Content-derived fake uid: the same real player maps to the same fake
    uid in EVERY fixture (CBFW members genuinely appear in both the roster
    and the arena Top100), and distinct players cannot collide the way an
    index-based mapping does. The server suffix survives (D-1)."""
    suffix = original[-UID_SUFFIX_LEN:] if len(original) > UID_SUFFIX_LEN else original
    digest = int(hashlib.sha256(original.encode()).hexdigest(), 16) % 10**9
    return f"9{digest:09d}{suffix}"


def sanitize_al_rank(payload: dict[str, Any]) -> dict[str, Any]:
    members = payload.get("list")
    if not isinstance(members, list):
        return payload

    sanitized_members = []
    for index, member in enumerate(members, start=1):
        clean = dict(member)
        if "uid" in clean:
            clean["uid"] = _fake_uid(str(clean["uid"]))
        if "name" in clean:
            clean["name"] = f"Member{index:02d}"
        if clean.get("pointId"):
            clean["pointId"] = 100000 + index
        sanitized_members.append(clean)

    sanitized = dict(payload)
    sanitized["list"] = sanitized_members
    if isinstance(payload.get("allianceId"), str):
        sanitized["allianceId"] = hashlib.md5(str(payload["allianceId"]).encode()).hexdigest()
    officials = payload.get("allianceOfficialArr")
    if isinstance(officials, list):
        sanitized["allianceOfficialArr"] = [
            {**o, "uid": _fake_uid(str(o.get("uid", "")))} for o in officials
        ]
    return sanitized


def sanitize_user_get_arena_info(payload: dict[str, Any]) -> dict[str, Any]:
    entries = payload.get("rankArr")
    if not isinstance(entries, list):
        return payload

    sanitized_entries = []
    for index, entry in enumerate(entries, start=1):
        clean = dict(entry)
        if "uid" in clean:
            clean["uid"] = _fake_uid(str(clean["uid"]))
        if "name" in clean:
            clean["name"] = f"Arena{index:03d}"
        if clean.get("alName"):
            clean["alName"] = f"Alliance{index:02d}"
        if clean.get("abbr"):
            clean["abbr"] = f"A{index:03d}"
        # The defence lineup is KEPT. It used to be blanked as an "opaque
        # protobuf", a precaution taken before anyone decoded it. Every field
        # path across 806 real lineups is now accounted for (protocol/army.py):
        # hero ids, slots, levels, stars, equipment, per-hero power, a
        # per-instance hero uuid, and exactly one string — the troop type id,
        # "107009" and friends. No names, no uids, no coordinates, so nothing
        # this module is charged with masking. Blanking it would also leave the
        # lineup parser with no fixture to be tested against.
        if clean.get("mainBuildPoint"):
            clean["mainBuildPoint"] = 100000 + index
        sanitized_entries.append(clean)

    sanitized = dict(payload)
    sanitized["rankArr"] = sanitized_entries
    # Top-level power/army describe the COLLECTOR account. Power is masked
    # because it is a real figure about the operator; the lineup is kept for
    # the same reason the entries' lineups are.
    if "power" in sanitized:
        sanitized["power"] = 100000000
    return sanitized


def _fake_alliance_id(original: str) -> str:
    """Same md5 mapping sanitize_al_rank uses for allianceId, so one real
    alliance keeps one fake id across every fixture."""
    return hashlib.md5(original.encode()).hexdigest()


def sanitize_alliance_rank(payload: dict[str, Any]) -> dict[str, Any]:
    entries = payload.get("allianceRanking")
    if not isinstance(entries, list):
        return payload

    sanitized_entries = []
    for index, entry in enumerate(entries, start=1):
        clean = dict(entry)
        if "uid" in clean:
            clean["uid"] = _fake_alliance_id(str(clean["uid"]))
        if clean.get("alliancename"):
            clean["alliancename"] = f"Alliance{index:02d}"
        if clean.get("abbr"):
            clean["abbr"] = f"A{index:03d}"
        if clean.get("leader"):
            clean["leader"] = f"Leader{index:02d}"
        sanitized_entries.append(clean)

    sanitized = dict(payload)
    sanitized["allianceRanking"] = sanitized_entries
    # The collector account's own alliance power.
    if "selfPower" in sanitized:
        sanitized["selfPower"] = 10000000000
    return sanitized


def sanitize_get_al_info(payload: dict[str, Any]) -> dict[str, Any]:
    sanitized = dict(payload)
    if isinstance(payload.get("uid"), str):
        sanitized["uid"] = _fake_alliance_id(str(payload["uid"]))
    if payload.get("leaderUid"):
        sanitized["leaderUid"] = _fake_uid(str(payload["leaderUid"]))
    for key, replacement in (
        ("name", "Alliance Detail"),
        ("abbr", "ADET"),
        ("leaderName", "Leader01"),
        # Free text written by players; never worth committing verbatim.
        ("announce", "[redacted announcement]"),
        ("intro", "[redacted intro]"),
    ):
        if payload.get(key):
            sanitized[key] = replacement
    return sanitized


def sanitize_server_rank(payload: dict[str, Any]) -> dict[str, Any]:
    entries = payload.get("serverRanking")
    if not isinstance(entries, list):
        return payload

    sanitized_entries = []
    for index, entry in enumerate(entries, start=1):
        clean = dict(entry)
        if "uid" in clean:
            clean["uid"] = _fake_uid(str(clean["uid"]))
        if clean.get("name"):
            clean["name"] = f"Ranked{index:03d}"
        if clean.get("allianceName"):
            clean["allianceName"] = f"Alliance{index:02d}"
        if clean.get("abbr"):
            clean["abbr"] = f"A{index:03d}"
        sanitized_entries.append(clean)

    sanitized = dict(payload)
    sanitized["serverRanking"] = sanitized_entries
    if "selfPower" in sanitized:
        sanitized["selfPower"] = 100000000
    return sanitized


def _sanitize_profile(profile: dict[str, Any], label: str) -> dict[str, Any]:
    """Shared field masking for the two player-profile responses."""
    clean = dict(profile)
    if clean.get("uid"):
        clean["uid"] = _fake_uid(str(clean["uid"]))
    if clean.get("name"):
        clean["name"] = label
    if clean.get("allianceId"):
        clean["allianceId"] = _fake_alliance_id(str(clean["allianceId"]))
    if clean.get("allianceName"):
        clean["allianceName"] = "Alliance01"
    if clean.get("allianceAbbrName"):
        clean["allianceAbbrName"] = "A001"
    if clean.get("abbr"):
        clean["abbr"] = "A001"
    # Player-written profile text.
    if clean.get("info"):
        clean["info"] = []
    return clean


def sanitize_get_new_user_info(payload: dict[str, Any]) -> dict[str, Any]:
    return _sanitize_profile(payload, "ProfilePlayer")


def sanitize_get_user_info_multi(payload: dict[str, Any]) -> dict[str, Any]:
    entries = payload.get("uids")
    if not isinstance(entries, list):
        return payload
    sanitized = dict(payload)
    sanitized["uids"] = [
        _sanitize_profile(entry, f"MultiPlayer{index:02d}")
        for index, entry in enumerate(entries, start=1)
    ]
    return sanitized


def sanitize_alliance_donate_rank(payload: dict[str, Any]) -> dict[str, Any]:
    """Serves both donation rankings. get.week.alliance.donate.rank returns the
    same {uid, score, updateTime} rankList as the daily one — different period,
    identical shape — so masking it twice would be two names for one function."""
    entries = payload.get("rankList")
    if not isinstance(entries, list):
        return payload
    sanitized = dict(payload)
    # Scores and update times are the data; only the identity is masked.
    sanitized["rankList"] = [{**e, "uid": _fake_uid(str(e.get("uid", "")))} for e in entries]
    return sanitized


def sanitize_kill_rank(payload: dict[str, Any]) -> dict[str, Any]:
    """Same masking as server.rank — the two responses differ in the metric
    they report, not in the identities they expose."""
    return sanitize_server_rank(payload)


BATTLE_CONTENT_KEEP = 64


def sanitize_mail_read_share(payload: dict[str, Any]) -> dict[str, Any]:
    """Mail carrying a battle report.

    The report body is another player's full army composition, so the fixture
    keeps only its first characters — enough to prove the parser extracts the
    right field, without committing someone's battle to the repo. A decoder,
    when it exists, will need its own deliberately captured sample.
    """
    messages = payload.get("msg")
    if not isinstance(messages, list):
        return payload

    sanitized_messages = []
    for index, mail in enumerate(messages, start=1):
        clean = dict(mail)
        for key in ("uid", "fromUser", "toUser"):
            if clean.get(key):
                clean[key] = _fake_uid(str(clean[key]))
        if clean.get("fromName"):
            clean["fromName"] = f"Sender{index:02d}"
        local = clean.get("contentsLocal")
        if isinstance(local, str) and local:
            try:
                body = json.loads(local)
            except json.JSONDecodeError:
                body = None
            if isinstance(body, dict) and isinstance(body.get("obj"), dict):
                content = body["obj"].get("battleContent")
                if isinstance(content, str):
                    body["obj"]["battleContent"] = content[:BATTLE_CONTENT_KEEP]
                clean["contentsLocal"] = json.dumps(body, ensure_ascii=False)
        sanitized_messages.append(clean)

    sanitized = dict(payload)
    sanitized["msg"] = sanitized_messages
    return sanitized


def sanitize_get_fight_report_detail(payload: dict[str, Any]) -> dict[str, Any]:
    """Same reasoning as the mail body: a report is somebody's full army
    composition, so the fixture keeps only enough to prove the parser reads
    the right field."""
    sanitized = dict(payload)
    contents = payload.get("contents")
    if isinstance(contents, str):
        sanitized["contents"] = contents[:BATTLE_CONTENT_KEEP]
    return sanitized


def sanitize_rank_get_by_range(payload: dict[str, Any]) -> dict[str, Any]:
    """Same masking as server.rank — the boards differ in the metric they
    report, not in the identities they expose. selfPower is the COLLECTOR's
    own component power, so it is replaced too."""
    entries = payload.get("serverRanking")
    if not isinstance(entries, list):
        return payload

    sanitized_entries = []
    for index, entry in enumerate(entries, start=1):
        clean = dict(entry)
        if "uid" in clean:
            clean["uid"] = _fake_uid(str(clean["uid"]))
        if clean.get("name"):
            clean["name"] = f"Ranked{index:03d}"
        if clean.get("allianceName"):
            clean["allianceName"] = f"Alliance{index:02d}"
        if clean.get("abbr"):
            clean["abbr"] = f"A{index:03d}"
        sanitized_entries.append(clean)

    sanitized = dict(payload)
    sanitized["serverRanking"] = sanitized_entries
    if "selfPower" in sanitized:
        sanitized["selfPower"] = 10000000
    return sanitized


def sanitize_al_battle_rank_info(payload: dict[str, Any]) -> dict[str, Any]:
    """A duel ranking names BOTH alliances, so the mapping has to be per
    alliance rather than per row.

    Numbering alliances by row index — which this did — gave 165 members 165
    different alliance names and destroyed the one structure the fixture
    exists to show: whose score is whose. Distinct real alliances now map to
    distinct fake ones, stable within the payload.
    """
    entries = payload.get("rankInfo")
    if not isinstance(entries, list):
        return payload

    alliances: dict[str, int] = {}
    for entry in entries:
        real = entry.get("alName")
        if real and real not in alliances:
            alliances[real] = len(alliances) + 1

    sanitized = dict(payload)
    sanitized["rankInfo"] = [
        {
            **e,
            "uid": _fake_uid(str(e.get("uid", ""))),
            **({"name": f"Fighter{i:03d}"} if e.get("name") else {}),
            **({"alName": f"Alliance{alliances[e['alName']]:02d}"} if e.get("alName") else {}),
            **(
                {"abbr": f"A{alliances[e['alName']]:02d}"}
                if e.get("alName") and e.get("abbr")
                else {}
            ),
        }
        for i, e in enumerate(entries, start=1)
    ]
    return sanitized


def sanitize_alliance_season_score_rank(payload: dict[str, Any]) -> dict[str, Any]:
    """Season alliance score board (0136).

    One row per alliance, so the per-alliance mapping al.battle.rank.info
    needed is trivially satisfied — but the mapping is keyed on allianceId
    rather than on the row index, so the same alliance keeps the same fake
    identity here and in every other fixture.

    `leader` is a PLAYER's name, not an alliance's. Masked as a person.

    Kept: rank, oldRank, score, power, serverId, country, icon. serverId
    especially — the board reaches servers outside the tracked group (580,
    584, 586, 588 in the real response) and that fact is half of what this
    fixture exists to pin.
    """
    entries = payload.get("rankList")
    if not isinstance(entries, list):
        return payload

    sanitized = dict(payload)
    sanitized["rankList"] = [
        {
            **e,
            **(
                {"allianceId": _fake_alliance_id(str(e["allianceId"]))}
                if isinstance(e.get("allianceId"), str)
                else {}
            ),
            **({"allianceName": f"Alliance{i:02d}"} if e.get("allianceName") else {}),
            **({"abbr": f"A{i:02d}"} if e.get("abbr") else {}),
            **({"leader": f"Leader{i:02d}"} if e.get("leader") else {}),
        }
        for i, e in enumerate(entries, start=1)
    ]
    # selfScore/selfRank/selfOldRank describe the COLLECTOR's own alliance.
    # Masked for the same reason server.rank masks selfPower: it is a real
    # figure about the operator, and no parser reads it.
    if "selfScore" in sanitized:
        sanitized["selfScore"] = 1000
    return sanitized


def sanitize_desert_force_server_rank(payload: dict[str, Any]) -> dict[str, Any]:
    """Season player force board (0136).

    Note the key is `alliancename`, all lower case — the alliance board
    above spells the same concept `allianceName`. That is the game's
    inconsistency, not a typo here, and the fixture must preserve it or the
    parser would be tested against a shape the server never sends.

    No serverId on these entries (0 of 149 in the real response), so the
    parser decodes the home server from the uid. `_fake_uid` preserves the
    trailing six digits precisely so that decode still works on the fixture.
    """
    entries = payload.get("serverRanking")
    if not isinstance(entries, list):
        return payload

    alliances: dict[str, int] = {}
    for entry in entries:
        real = entry.get("allianceId")
        if isinstance(real, str) and real and real not in alliances:
            alliances[real] = len(alliances) + 1

    def _al(entry: dict[str, Any]) -> int:
        return alliances.get(str(entry.get("allianceId")), 0)

    sanitized = dict(payload)
    sanitized["serverRanking"] = [
        {
            **e,
            "uid": _fake_uid(str(e.get("uid", ""))),
            **({"name": f"Force{i:03d}"} if e.get("name") else {}),
            **(
                {"allianceId": _fake_alliance_id(str(e["allianceId"]))}
                if isinstance(e.get("allianceId"), str) and e["allianceId"]
                else {}
            ),
            **({"alliancename": f"Alliance{_al(e):02d}"} if e.get("alliancename") else {}),
            **({"abbr": f"A{_al(e):02d}"} if e.get("abbr") else {}),
        }
        for i, e in enumerate(entries, start=1)
    ]
    if "selfForceValue" in sanitized:
        sanitized["selfForceValue"] = 1000
    return sanitized


def sanitize_world_get_new(payload: dict[str, Any]) -> dict[str, Any]:
    """The map viewport: mask the people, keep the map.

    `points` are base64 protobuf, not JSON, so this is the first sanitizer
    that has to rewrite a binary payload. It decodes each point, replaces the
    city's uid and name, and re-emits every other byte untouched — verified
    on 10,395 real points, where 8,133 non-city entries came back
    byte-identical and 2,262 cities kept their coordinate, type, HQ level and
    server while losing the person.

    Coordinates are deliberately KEPT. They are what the fixture exists to
    pin — the packing, the type ids, the field numbering — and a map with
    invented coordinates would test nothing. What identifies somebody is the
    uid and the name, and both are gone.

    The uid mapping is the shared content-derived one, so the same player is
    the same fake across every fixture; names are numbered by first
    appearance so one player keeps one name within the viewport.
    """
    points = payload.get("points")
    if not isinstance(points, list):
        return payload

    names: dict[str, str] = {}

    def name_for(real: str) -> str:
        if real not in names:
            names[real] = f"City{len(names) + 1:03d}"
        return names[real]

    cleaned: list[str | bytes] = []
    for entry in points:
        if not isinstance(entry, (str, bytes)):
            continue
        try:
            # Decoded only to prove it is readable. Every point then goes
            # through the masker, which finds a person by SHAPE — a city, a
            # season building and a type-21 object each carry a uid, in
            # different fields, and only one of them is a city.
            decode_point(entry)
        except WorldMapDecodeError:
            # A point this build cannot read is dropped rather than copied
            # through unmasked: it might be carrying somebody.
            continue
        cleaned.append(mask_people(entry, uid_for=_fake_uid, name_for=name_for))

    sanitized = dict(payload)
    sanitized["points"] = cleaned
    return sanitized


def _alliance_masker() -> Callable[[str | None], int]:
    """Number alliances by first appearance, so one real alliance keeps one
    fake identity within a payload and two different ones never merge."""
    seen: dict[str, int] = {}

    def number(real: str | None) -> int:
        key = real or ""
        if key not in seen:
            seen[key] = len(seen) + 1
        return seen[key]

    return number


def sanitize_dragon_assign_player_info(payload: dict[str, Any]) -> dict[str, Any]:
    """Black Gold signup list (the game calls the event `dragon`).

    Every member of the collector's alliance, with the team and slot the
    officers put them in. Masked: uid (server suffix kept, D-1) and name.
    `abbr` is the member's OWN alliance tag, which is the collector's — one
    tag for the whole list — and is replaced like any alliance identity.

    Kept: power, level, joinTime, state, teamIndex, timeIndexRecord and both
    battleWillingness flags. Those ARE the signup, and the fixture exists to
    pin how the game encodes it.
    """
    users = payload.get("users")
    if not isinstance(users, list):
        return payload

    alliance = _alliance_masker()
    sanitized = dict(payload)
    sanitized["users"] = [
        {
            **u,
            "uid": _fake_uid(str(u.get("uid", ""))),
            **({"name": f"Member{i:02d}"} if u.get("name") else {}),
            **({"abbr": f"A{alliance(u['abbr']):02d}"} if u.get("abbr") else {}),
        }
        for i, u in enumerate(users, start=1)
    ]
    return sanitized


def sanitize_dragon_battle_history(payload: dict[str, Any]) -> dict[str, Any]:
    """Black Gold battle history: one entry per team per event.

    `enemyAllianceId` on the real response is OUR alliance id on every
    entry that carries it — the game's bug, not ours. The same md5 mapping is applied to
    both fields, so the fixture keeps that equality and the parser's refusal
    to trust the field stays testable.
    """
    entries = payload.get("historyArr")
    if not isinstance(entries, list):
        return payload

    alliance = _alliance_masker()

    def masked(e: dict[str, Any]) -> dict[str, Any]:
        clean = dict(e)
        for field in ("allianceId", "enemyAllianceId"):
            if isinstance(clean.get(field), str) and clean[field]:
                clean[field] = _fake_alliance_id(clean[field])
        if clean.get("name"):
            n = alliance(clean["name"])
            clean["name"] = f"Alliance{n:02d}"
            if clean.get("abbr"):
                clean["abbr"] = f"A{n:02d}"
        if clean.get("enemyName"):
            n = alliance(clean["enemyName"])
            clean["enemyName"] = f"Alliance{n:02d}"
            if clean.get("enemyAbbr"):
                clean["enemyAbbr"] = f"A{n:02d}"
        return clean

    sanitized = dict(payload)
    sanitized["historyArr"] = [masked(e) for e in entries]
    return sanitized


# The one system-mail type a parser reads. Everything else in the inbox —
# rally reports, deliveries, the collector's own reward mail — is dropped
# from a fixture rather than masked: none of it is needed to pin the report's
# shape, and each type would need its own proof that nothing personal survives.
BLACK_GOLD_REPORT_MAIL_TYPE = 147


def sanitize_chat_get_system_mails(payload: dict[str, Any]) -> dict[str, Any]:
    """A page of the collector's system inbox, cut down to Black Gold
    battle reports and masked.

    A report's body is a JSON STRING (`contentsLocal`) holding both sides of
    the battle: alliance id, name and tag per side, and every participant's
    uid and name. All of those are masked, and the string is re-encoded the
    way the server sends it, so the parser still has to decode it.

    `toUser` is the collector's own uid and is remapped like any other.
    Mail uids, timestamps, dialog ids and every score stay as decoded.
    """
    mails = payload.get("msg")
    if not isinstance(mails, list):
        return payload

    alliance = _alliance_masker()
    player_names: dict[str, str] = {}

    def player_name(uid: str) -> str:
        if uid not in player_names:
            player_names[uid] = f"Player{len(player_names) + 1:03d}"
        return player_names[uid]

    def masked_side(side: dict[str, Any]) -> dict[str, Any]:
        clean = dict(side)
        n = alliance(str(side.get("allianceId")))
        if isinstance(clean.get("allianceId"), str):
            clean["allianceId"] = _fake_alliance_id(clean["allianceId"])
        if clean.get("name"):
            clean["name"] = f"Alliance{n:02d}"
        if clean.get("abbr"):
            clean["abbr"] = f"A{n:02d}"
        clean["userArr"] = [
            {
                **u,
                "uid": _fake_uid(str(u.get("uid", ""))),
                **({"name": player_name(str(u.get("uid")))} if u.get("name") else {}),
                **({"abbr": f"A{n:02d}"} if u.get("abbr") else {}),
            }
            for u in side.get("userArr", [])
        ]
        return clean

    kept = []
    for mail in mails:
        if mail.get("type") != BLACK_GOLD_REPORT_MAIL_TYPE:
            continue
        clean = dict(mail)
        if clean.get("toUser"):
            clean["toUser"] = _fake_uid(str(clean["toUser"]))
        body = json.loads(clean["contentsLocal"])
        obj = body.get("obj", {})
        if isinstance(obj.get("allianceId"), str):
            obj["allianceId"] = _fake_alliance_id(obj["allianceId"])
        obj["scoreInfo"] = [masked_side(s) for s in obj.get("scoreInfo", [])]
        clean["contentsLocal"] = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
        kept.append(clean)

    sanitized = dict(payload)
    sanitized["msg"] = kept
    return sanitized


def sanitize_push_mail(payload: dict[str, Any]) -> dict[str, Any]:
    """One pushed mail. A Black Gold report is masked exactly as it is on the
    inbox page. ANY OTHER MAIL keeps its type and uid and nothing else:
    push.mail carries player-to-player messages, and no fixture may hold one.
    """
    if payload.get("type") != BLACK_GOLD_REPORT_MAIL_TYPE:
        return {"type": payload.get("type"), "uid": payload.get("uid")}
    page: list[dict[str, Any]] = sanitize_chat_get_system_mails({"msg": [payload]})["msg"]
    return page[0]


def sanitize_dragon_activity_info(payload: dict[str, Any]) -> dict[str, Any]:
    """The current Black Gold event: both teams, their matchups and, once
    fought, the results. One real alliance maps to one fake identity across
    the matchup AND the result rows, so the parser's "ours is the alliance in
    every matchup" rule still has something to find."""
    teams = payload.get("teamArr")
    if not isinstance(teams, list):
        return payload

    alliance = _alliance_masker()

    def masked_side(side: dict[str, Any]) -> dict[str, Any]:
        clean = dict(side)
        n = alliance(str(side.get("allianceId")))
        if isinstance(clean.get("allianceId"), str):
            clean["allianceId"] = _fake_alliance_id(clean["allianceId"])
        if clean.get("name"):
            clean["name"] = f"Alliance{n:02d}"
        if clean.get("abbr"):
            clean["abbr"] = f"A{n:02d}"
        return clean

    def masked_team(team: dict[str, Any]) -> dict[str, Any]:
        clean = dict(team)
        clean["vsInfoArr"] = [masked_side(s) for s in team.get("vsInfoArr", [])]
        if isinstance(team.get("resultInfo"), list):
            clean["resultInfo"] = [
                {**r, "allianceId": _fake_alliance_id(str(r.get("allianceId")))}
                for r in team["resultInfo"]
            ]
        return clean

    sanitized = dict(payload)
    sanitized["teamArr"] = [masked_team(t) for t in teams]
    return sanitized


# Enough of each list to exercise the parser; a whole account's inventory is
# not needed to prove the shape, and is more of an account than a fixture
# should carry.
_INIT_LIST_LIMIT = 8

_INIT_FIELDS: dict[str, tuple[str, ...]] = {
    "items": ("itemId", "count"),
    "building_new": ("bId", "lv"),
    "heroEquips": ("equipId", "heroId", "level", "promote"),
    "heroIntensifys": ("heroId", "lv"),
    # Hero levels: heroId and lev, and the instance uuid squads name heroes
    # by (0236); stats and skills stay behind.
    "userHero": ("heroId", "lev", "uuid"),
    "modCarEquipArr": ("equipId", "lv"),
    "science_new": ("itemId", "level"),
    "heroEquipUniques": ("equipId", "heroId", "level"),
    # Timed buffs (account_state._timed): no identity in them.
    "status": ("effNum", "effVal", "startTime", "endTime", "stateId"),
}


def sanitize_init(payload: dict[str, Any]) -> dict[str, Any]:
    """The login response, cut down to what the account_state parser reads.

    Everything else in `init` — linked sign-in names, mail, chat, purchase
    state, formations — is dropped outright rather than masked: nothing reads
    it, so there is no shape to preserve. The uid keeps its server suffix
    and the character's name is replaced.
    """
    raw_user = payload.get("user")
    user: dict[str, Any] = raw_user if isinstance(raw_user, dict) else {}
    clean: dict[str, Any] = {
        "user": {
            "uid": _fake_uid(str(user.get("uid", ""))),
            "serverId": user.get("serverId"),
            "name": "Player01",
        }
    }
    for key, fields in _INIT_FIELDS.items():
        entries = payload.get(key)
        if not isinstance(entries, list):
            continue
        clean[key] = [
            {field: entry[field] for field in fields if field in entry}
            for entry in entries[:_INIT_LIST_LIMIT]
            if isinstance(entry, dict)
        ]
    # Squads (0236): the index and each slot's hero uuid. ownerUid, names,
    # soldiers and state stay behind.
    formations = payload.get("army_formation")
    if isinstance(formations, list):
        clean["army_formation"] = [
            {
                "index": f.get("index"),
                **{
                    key: [
                        {"heroUuid": s.get("heroUuid"), "index": s.get("index")}
                        for s in f.get(key) or []
                        if isinstance(s, dict)
                    ]
                    for key in ("heroes", "tempHeroes")
                },
            }
            for f in formations
            if isinstance(f, dict)
        ]
    # Vehicle and pets (0237): levels and training only.
    if isinstance(payload.get("userModCar"), dict):
        car = payload["userModCar"]
        clean["userModCar"] = {k: car[k] for k in ("level", "exp") if k in car}
    if isinstance(payload.get("modCarEquipSuit"), dict):
        clean["modCarEquipSuit"] = {"level": payload["modCarEquipSuit"].get("level")}
    if isinstance(payload.get("petsArr"), list):
        clean["petsArr"] = [
            {
                "petId": p.get("petId"),
                "level": p.get("level"),
                "breakthroughLevel": p.get("breakthroughLevel"),
                "refiningAttrs": [
                    {"attrId": r.get("attrId"), "value": r.get("value")}
                    for r in p.get("refiningAttrs") or []
                    if isinstance(r, dict)
                ],
            }
            for p in payload["petsArr"][:_INIT_LIST_LIMIT]
            if isinstance(p, dict)
        ]
    # The server's buff totals: effect id -> number, nothing personal.
    if isinstance(payload.get("effect"), dict):
        clean["effect"] = dict(payload["effect"])
    # Resource stock: key -> amount, nothing personal.
    if isinstance(payload.get("resource"), dict):
        clean["resource"] = dict(payload["resource"])
    return clean


def sanitize_rank_get(payload: dict[str, Any]) -> dict[str, Any]:
    """`rank.get` boards (type 17 = Zombie Siege, 0383): the arena board's
    masking, with players numbered as players. Score, rank, power and both
    server fields stay: they are what the parser reads."""
    sanitized = sanitize_user_get_arena_info(payload)
    entries = sanitized.get("rankArr")
    if isinstance(entries, list):
        sanitized["rankArr"] = [
            {**entry, "name": f"Player{index:03d}"} if "name" in entry else entry
            for index, entry in enumerate(entries, start=1)
        ]
    return sanitized


def _sanitize_board_alliance(alliance: dict[str, Any]) -> dict[str, Any]:
    """One alliance as a Furnace Fury payload names it. Every stand-in comes
    from the shared md5 of the id, so one real alliance reads the same in the
    battle list, the results list and its member board — the fixtures can
    then pin that the two lists meet on one key. Scores and roles stay."""
    clean = dict(alliance)
    fake = _fake_alliance_id(str(clean.get("allianceId") or ""))
    if "allianceId" in clean:
        clean["allianceId"] = fake
    if "alName" in clean:
        clean["alName"] = f"Alliance {fake[:6]}"
    if "abbr" in clean:
        clean["abbr"] = fake[:4].upper()
    if clean.get("alIcon"):
        clean["alIcon"] = "1;1;1;1"
    return clean


def sanitize_furnace_fury_wars(payload: dict[str, Any]) -> dict[str, Any]:
    """`domain.al.his` (`warHis`) and `domain.al.war.result` (`array`): the
    Furnace Fury battles, each with its two alliances in `vsInfo`. Times,
    scores and results stay: they are what the parser reads."""
    sanitized = dict(payload)
    for key in ("warHis", "array"):
        battles = payload.get(key)
        if not isinstance(battles, list):
            continue
        cleaned = []
        for battle in battles:
            if not isinstance(battle, dict):
                cleaned.append(battle)
                continue
            out = dict(battle)
            sides = battle.get("vsInfo")
            if isinstance(sides, list):
                out["vsInfo"] = [
                    _sanitize_board_alliance(side) if isinstance(side, dict) else side
                    for side in sides
                ]
            cleaned.append(out)
        sanitized[key] = cleaned
    return sanitized


def sanitize_furnace_fury_board(payload: dict[str, Any]) -> dict[str, Any]:
    """A Furnace Fury member board — the day's (`al.fight.act.member.score`)
    or a past battle's (`domain.al.war.member.score.his`), the same shape:
    `alInfo` plus `memberScores`. uids remapped with the server suffix kept,
    names derived from the fake uid (so one member reads the same on the day's
    board and the history's, whatever the order), avatars dropped; scores
    stay."""
    sanitized = dict(payload)
    if isinstance(payload.get("alInfo"), dict):
        sanitized["alInfo"] = _sanitize_board_alliance(payload["alInfo"])
    members = payload.get("memberScores")
    if isinstance(members, list):
        cleaned = []
        for member in members:
            if not isinstance(member, dict):
                cleaned.append(member)
                continue
            out = dict(member)
            fake = _fake_uid(str(out.get("uid", "")))
            if "uid" in out:
                out["uid"] = fake
            if "name" in out:
                out["name"] = f"Player {fake[1:7]}"
            if out.get("pic"):
                out["pic"] = ""
            cleaned.append(out)
        sanitized["memberScores"] = cleaned
    return sanitized


SANITIZERS: dict[str, Callable[[dict[str, Any]], dict[str, Any]]] = {
    "init": sanitize_init,
    "domain.al.his": sanitize_furnace_fury_wars,
    "domain.al.war.result": sanitize_furnace_fury_wars,
    "domain.al.war.member.score.his": sanitize_furnace_fury_board,
    "al.fight.act.member.score": sanitize_furnace_fury_board,
    "push.mail": sanitize_push_mail,
    "dragon.activity.info": sanitize_dragon_activity_info,
    "dragon.assign.player.info": sanitize_dragon_assign_player_info,
    "dragon.battle.history": sanitize_dragon_battle_history,
    "chat.get.system.mails": sanitize_chat_get_system_mails,
    "rank.get.by.range": sanitize_rank_get_by_range,
    "rank.get": sanitize_rank_get,
    "get.fight.report.detail": sanitize_get_fight_report_detail,
    "mail.read.share": sanitize_mail_read_share,
    "kill.rank": sanitize_kill_rank,
    "al.battle.rank.info": sanitize_al_battle_rank_info,
    "get.daily.alliance.donate.rank": sanitize_alliance_donate_rank,
    "get.week.alliance.donate.rank": sanitize_alliance_donate_rank,
    "al.rank": sanitize_al_rank,
    "alliance.rank": sanitize_alliance_rank,
    "get.al.info": sanitize_get_al_info,
    "get.new.user.info": sanitize_get_new_user_info,
    "get.user.info.multi": sanitize_get_user_info_multi,
    "server.rank": sanitize_server_rank,
    "user.get.arena.info": sanitize_user_get_arena_info,
    "get.alliance.season.score.rank": sanitize_alliance_season_score_rank,
    "desert.force.server.rank": sanitize_desert_force_server_rank,
    "world.get.new": sanitize_world_get_new,
}


# A rally's map positions move by one fixed offset, so every distance (and so
# every march speed the fixture pins) survives while no real city does.
_RALLY_SHIFT = (211, 211)
_RALLY_POSITION_KEYS = ("startId", "targetPos", "attackPointId", "targetPointId")


def _shift_point(point: int) -> int:
    x, y = point % 1000 - 1, point // 1000
    return (x + _RALLY_SHIFT[0] + 1) + (y + _RALLY_SHIFT[1]) * 1000


def _same_length(label: str, length: int) -> str:
    """`label` cut or padded to exactly `length` ASCII characters, so it can
    replace a string inside a protobuf without moving any length prefix."""
    if len(label) >= length:
        return label[-length:] if length > 0 else ""
    return label + "x" * (length - len(label))


def sanitize_alliance_march(payload: dict[str, Any]) -> dict[str, Any]:
    """`push.alliance.march.create` / `.refresh` (a rally and the marches
    joining it, 0386).

    Every march carries `armyBytes`, a protobuf that holds its owner's uid, name
    and alliance tag as strings. They are replaced INSIDE the bytes by strings
    of the same byte length, so the blob still decodes to the same heroes,
    troops and factor; a uid keeps its server suffix (D-1). Names and tags map
    one to one within the payload, positions move by one offset (distances
    stay), alliance ids take the md5 every fixture uses. Times, uuids, heroes
    and the monthly-pass end stay: they are what the parser reads.
    """
    marches: list[dict[str, Any]] = []
    if isinstance(payload.get("leaderMarch"), dict):
        marches.append(payload["leaderMarch"])
    marches += [m for m in payload.get("members") or [] if isinstance(m, dict)]

    swaps: dict[str, str] = {}

    def uid(original: Any) -> Any:
        if not isinstance(original, str) or not original:
            return original
        if original not in swaps:
            fake = _fake_uid(original)
            suffix = original[-UID_SUFFIX_LEN:]
            swaps[original] = (
                _same_length(fake[:-UID_SUFFIX_LEN], len(original) - len(suffix)) + suffix
            )
        return swaps[original]

    def text(original: Any, label: str) -> Any:
        """A name or tag: its stand-in is derived from what it belongs to, so
        one player reads the same in every fixture."""
        if not isinstance(original, str) or not original:
            return original
        if original not in swaps:
            swaps[original] = _same_length(label, len(original.encode()))
        return swaps[original]

    def name_of(owner: Any, name: Any) -> Any:
        fake = uid(owner)
        return text(name, f"P{fake[1:5]}" if isinstance(fake, str) else "P")

    def tag(original: Any) -> Any:
        if not isinstance(original, str) or not original:
            return original
        return text(original, "T" + hashlib.md5(original.encode()).hexdigest()[:3])

    def clean(march: dict[str, Any]) -> dict[str, Any]:
        out = dict(march)
        out["ownerName"] = name_of(march.get("ownerUid"), march.get("ownerName"))
        out["ownerUid"] = uid(march.get("ownerUid"))
        out["abbr"] = tag(march.get("abbr"))
        if out.get("ownerIcon"):
            out["ownerIcon"] = ""
        for key in _RALLY_POSITION_KEYS:
            if isinstance(march.get(key), int) and march[key] > 0:
                out[key] = _shift_point(march[key])
        if isinstance(march.get("path"), str) and march["path"]:
            out["path"] = ";".join(
                str(_shift_point(int(p))) if p.isdigit() else p for p in march["path"].split(";")
            )
        return out

    sanitized = dict(payload)
    sanitized["attackName"] = name_of(payload.get("attackUid"), payload.get("attackName"))
    sanitized["attackUid"] = uid(payload.get("attackUid"))
    for key in ("attackAllianceAbbr", "targetAAbbr"):
        sanitized[key] = tag(payload.get(key))
    for key in ("attackAllianceId", "targetAId"):
        if isinstance(payload.get(key), str) and payload[key]:
            sanitized[key] = _fake_alliance_id(payload[key])
    if sanitized.get("attackIcon"):
        sanitized["attackIcon"] = ""
    for key in _RALLY_POSITION_KEYS:
        if isinstance(payload.get(key), int) and payload[key] > 0:
            sanitized[key] = _shift_point(payload[key])
    if isinstance(payload.get("leaderMarch"), dict):
        sanitized["leaderMarch"] = clean(payload["leaderMarch"])
    if isinstance(payload.get("members"), list):
        sanitized["members"] = [clean(m) if isinstance(m, dict) else m for m in payload["members"]]

    # Inside the blobs: every real string swapped for its same-length stand-in.
    # Longest first, so a name inside another name is not half-replaced.
    pairs = sorted(
        ((real.encode(), fake.encode()) for real, fake in swaps.items()),
        key=lambda pair: -len(pair[0]),
    )
    for march in [sanitized.get("leaderMarch"), *(sanitized.get("members") or [])]:
        if not isinstance(march, dict):
            continue
        blob = march.get("armyBytes")
        if not (isinstance(blob, str) and blob.startswith("b64:")):
            continue
        raw = base64.b64decode(blob[4:])
        for real, fake in pairs:
            if len(real) != len(fake):
                msg = "a swap inside armyBytes must keep the byte length"
                raise ValueError(msg)
            raw = raw.replace(real, fake)
        march["armyBytes"] = "b64:" + base64.b64encode(raw).decode()
    return sanitized


# --- push.battle.round.batch: Zombie Siege rounds (0415) ----------------------
#
# Every round is a protobuf blob. The strings in it are player uids (field 4 of
# a march's unit) and the numbers that place it are map points (field 4 of a
# march); nothing else names anybody. The blob is decoded along the round's
# known shape, those two are replaced, and it is written back: unlike a rally's
# armyBytes, a point is a varint whose length may change, so a byte swap is
# not enough. Every other field -- uuids, troops, the effect logs -- is written
# back exactly as read, which `test_round_blobs_reencode_byte_for_byte` pins.

_ROUND_SHAPE: dict[str, dict[int, str]] = {
    "round": {2: "pair", 3: "holder"},
    "holder": {1: "pair", 2: "march"},
    "pair": {1: "march", 2: "march"},
    "march": {1: "unit", 4: "point"},
    "unit": {4: "uid"},
}

_PbField = tuple[int, int, Any]


def _pb_varint(buf: bytes, i: int) -> tuple[int, int]:
    result = shift = 0
    while True:
        byte = buf[i]
        i += 1
        result |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            return result, i


def pb_read(buf: bytes) -> list[_PbField] | None:
    """(field, wire type, value) in order; fixed-width values stay raw bytes."""
    out: list[_PbField] = []
    i = 0
    try:
        while i < len(buf):
            key, i = _pb_varint(buf, i)
            number, wire = key >> 3, key & 7
            if number == 0:
                return None
            value: Any
            if wire == 0:
                value, i = _pb_varint(buf, i)
            elif wire in (1, 5):
                width = 8 if wire == 1 else 4
                value = buf[i : i + width]
                if len(value) != width:
                    return None
                i += width
            elif wire == 2:
                length, i = _pb_varint(buf, i)
                value = buf[i : i + length]
                if len(value) != length:
                    return None
                i += length
            else:
                return None
            out.append((number, wire, value))
    except IndexError:
        return None
    return out


def _pb_put_varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def pb_write(fields: list[_PbField]) -> bytes:
    out = bytearray()
    for number, wire, value in fields:
        out += _pb_put_varint(number << 3 | wire)
        if wire == 0:
            out += _pb_put_varint(value)
        elif wire == 2:
            out += _pb_put_varint(len(value)) + value
        else:
            out += value
    return bytes(out)


def _round_rewrite(buf: bytes, shape: str) -> bytes:
    fields = pb_read(buf)
    if fields is None:
        return buf
    out: list[_PbField] = []
    for number, wire, value in fields:
        part = _ROUND_SHAPE[shape].get(number)
        if part == "uid" and wire == 2:
            text = value.decode("ascii", "replace")
            value = _fake_uid(text).encode() if text.isdigit() else value
        elif part == "point" and wire == 0 and value > 0:
            value = _shift_point(value)
        elif part in _ROUND_SHAPE and wire == 2:
            value = _round_rewrite(value, part)
        out.append((number, wire, value))
    return pb_write(out)


def sanitize_push_battle_round_batch(payload: dict[str, Any]) -> dict[str, Any]:
    """Uids and map points out of every round blob; everything else as read."""
    sanitized = dict(payload)
    reports = payload.get("reports")
    if not isinstance(reports, list):
        return sanitized
    out: list[Any] = []
    for report in reports:
        blob = report.get("contentBytes") if isinstance(report, dict) else None
        if not (isinstance(blob, str) and blob.startswith("b64:")):
            out.append(report)
            continue
        raw = _round_rewrite(base64.b64decode(blob[4:]), "round")
        out.append({**report, "contentBytes": "b64:" + base64.b64encode(raw).decode()})
    sanitized["reports"] = out
    return sanitized


SANITIZERS["push.battle.round.batch"] = sanitize_push_battle_round_batch
