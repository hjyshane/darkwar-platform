"""dw-notify's half of the template promise (0410).

The database's catalogue (`internal.discord_message_catalog`) tells the
settings screen which placeholders each message's template may use. For the
messages this worker composes, those are the keys of `Message.vars`. Nothing
connects the two at run time: a key the catalogue offers and the composer
never fills is left in the channel as typed, `{name}` and all. So each
composer is held here to the newest migration's list.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from pathlib import Path

import pytest

from dw_collector.notify.compose import (
    SITE_UNLIT,
    Message,
    departure_message,
    finish_dressed_payload,
    guide_message,
    notice_message,
    rank_period_message,
    resumed_message,
    silence_message,
    treasure_message,
)

MIGRATIONS = Path(__file__).resolve().parents[3] / "supabase" / "migrations"


def _catalogue() -> dict[str, set[str]]:
    """Each collector message's placeholders, from the newest migration that
    defines the catalogue, less {title} and {body}, which every row has."""
    newest = [
        path
        for path in sorted(MIGRATIONS.glob("*.sql"))
        if "function internal.discord_message_catalog()" in path.read_text(encoding="utf-8")
    ][-1]
    found = re.findall(
        r"\('(\w+)', 'collector', array\[([^\]]*)\]", newest.read_text(encoding="utf-8")
    )
    return {event: set(re.findall(r"'(\w+)'", names)) - {"title", "body"} for event, names in found}


def _composed() -> list[Message]:
    rank = rank_period_message(
        channel="c",
        period_start="2026-12-01T02:00:00+00:00",
        period_end="2026-12-15T02:00:00+00:00",
        scoring_version=7,
        rows=[{"player_id": "p1", "name": "Ann", "tier": "R4", "tier_reason": "score"}],
        previous=[{"player_id": "p1", "name": "Ann", "tier": "R3"}],
    )
    departure = departure_message(
        channel="c",
        alliance_name="Alpha",
        alliance_id="a1",
        game_uid=1,
        last_known_name="Ann",
        last_power=41_200_000,
        last_seen_in_alliance_at="2026-12-20T18:04:00+00:00",
        confirmed=True,
    )
    guide = guide_message(
        channel="c",
        guide_id="g1",
        title="Black Gold",
        body="Hold the gate.",
        category="strategy",
        published_at="2026-12-20T18:04:00+00:00",
        dashboard_url="https://cbfw.us",
    )
    notice = notice_message(
        channel="c",
        announcement_id="n1",
        title="Bear hunt",
        body="Gather at 20:00.",
        live_at="2026-12-20T18:04:00+00:00",
        dashboard_url="https://cbfw.us",
    )
    treasure = treasure_message(
        channel="c",
        server_id=580,
        sites=[{"game_x": 456, "game_y": 261, "status": SITE_UNLIT, "expires_at": None}],
        now=datetime(2026, 12, 21, tzinfo=UTC),
        slot="s",
    )
    assert treasure is not None
    stalled = silence_message(
        channel="c",
        event="data_stalled",
        collector_name="PC-1",
        collector_id="x",
        since="2026-12-21T08:00:00+00:00",
        what="is quiet.",
        consequence="Nothing new.",
    )
    resumed = resumed_message(
        channel="c",
        event="data_stalled",
        collector_name="PC-1",
        collector_id="x",
        since="2026-12-21T08:00:00+00:00",
    )
    return [rank, departure, guide, notice, treasure, stalled, resumed]


@pytest.mark.parametrize("message", _composed(), ids=lambda m: f"{m.event}:{m.title}")
def test_each_composer_fills_what_the_catalogue_offers(message: Message) -> None:
    offered = _catalogue()
    assert message.event in offered, f"{message.event} is not in the catalogue"
    assert set(message.vars or {}) == offered[message.event]
    assert all(isinstance(value, str) for value in (message.vars or {}).values())


def test_the_catalogue_lists_every_collector_message() -> None:
    assert set(_catalogue()) == {
        "notices",
        "guides",
        "rank_period",
        "departures",
        "treasure_spots",
        "data_stalled",
    }


def test_the_values_are_the_ones_in_the_body() -> None:
    [rank, departure, guide, notice, treasure, *_] = _composed()
    assert rank.vars == {
        "period": "2026-12-01 → 2026-12-15",
        "version": "7",
        "tiers": "R4 1",
        "ungraded": "",
        "changes": "· Ann: R3 → R4",
    }
    assert departure.vars == {
        "name": "Ann",
        "alliance": "Alpha",
        "last_seen": "2026-12-20 18:04Z",
        "power": "41,200,000",
    }
    assert guide.vars == {
        "text": "Hold the gate.",
        "category": "Strategy",
        "link": "https://cbfw.us/#/guides/g1",
    }
    assert notice.vars == {"text": "Gather at 20:00.", "link": "https://cbfw.us/#/notices/n1"}
    assert (treasure.vars or {})["spots"] in treasure.body


def test_a_dressed_payload_keeps_its_dressing_and_gains_the_picture() -> None:
    dressed: dict[str, object] = {
        "content": "<@&300000000000000001> Hi",
        "embeds": [{"title": "Hi", "description": "[x]{red}", "color": 255}],
        "allowed_mentions": {"parse": [], "roles": ["300000000000000001"]},
        "username": "Roster",
    }
    finished = finish_dressed_payload(dressed, "https://x.test/object/post-images/a/b.png")
    embed = finished["embeds"][0]  # type: ignore[index]
    assert embed["color"] == 255
    assert embed["image"]["url"].startswith("attachment://")
    assert embed["description"] == "x"
    assert finished["allowed_mentions"] == dressed["allowed_mentions"]
    assert finished["username"] == "Roster"
    assert dressed["embeds"][0]["description"] == "[x]{red}"  # type: ignore[index]


def test_a_dressed_guide_is_cut_after_its_markup_comes_off() -> None:
    # The database leaves a row dw-notify posts uncut (0410, Codex on #791):
    # cutting the raw text would spend Discord's 4096 on colour markers the
    # channel never sees and drop the guide's closing link.
    link = "[Read it on the dashboard](https://cbfw.us/#/guides/1)"
    raw = "[Hold]{red} " * 450 + link
    assert len(raw) > 4096
    finished = finish_dressed_payload({"embeds": [{"title": "T", "description": raw}]}, None)
    description = finished["embeds"][0]["description"]  # type: ignore[index]
    assert description == "Hold " * 450 + link
    assert len(description) <= 4096
