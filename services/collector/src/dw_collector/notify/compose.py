"""Turning facts into Discord messages.

Pure functions, because everything that can be wrong here is wrong in the text
rather than in the plumbing: an idempotency key that varies when it should not
posts the same thing twice to 94 people, and a body that runs past Discord's
limit fails the whole request with a 400 that says nothing useful.

Nothing in this module talks to the network or to a database.
"""

from __future__ import annotations

import hashlib
import re
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

# One PostgREST row. `dict[str, Any]` everywhere it appears, named once so the
# signatures below read as intent rather than as a repeated type argument.
Row = dict[str, Any]

# Discord's own caps. An embed description over 4096 characters, or a title over
# 256, is rejected with a 400 — so this truncates rather than letting a busy
# fortnight take the whole message down.
TITLE_LIMIT = 256
BODY_LIMIT = 4096
# Left for the marker that says text was cut. Truncating silently would leave a
# report that looks complete and is not.
ELLIPSIS = "\n… (truncated)"


@dataclass(frozen=True)
class Message:
    """One thing to say, and the key that stops it being said twice."""

    channel: str
    event: str
    idempotency_key: str
    title: str
    body: str
    # One picture for the embed, when the guide carried any. Discord renders an
    # embed's `image` but does NOT understand `![alt](url)` in a description — it
    # prints the markup verbatim — so an image has to be lifted out of the text and
    # attached here, or it arrives as clutter instead of a picture.
    image_url: str | None = None
    # What a template may use beyond {title} and {body} (0410): the values this
    # message was made from, as text. The keys are the ones the database's
    # catalogue (`internal.discord_message_catalog`) offers for the event, which
    # tests/test_notify_vars.py holds the composers to.
    vars: dict[str, str] | None = None


def clamp(text: str, limit: int) -> str:
    """Cut to `limit`, saying so when it cuts."""
    if len(text) <= limit:
        return text
    if limit <= len(ELLIPSIS):
        return text[:limit]
    return text[: limit - len(ELLIPSIS)] + ELLIPSIS


# An image line, matching `lib/richText`'s block rule: alone on its line. A
# comment rather than a string above the assignment, which would look like a
# docstring and is not one.
IMAGE_LINE = re.compile(r"^!\[([^\]]*)\]\((\S+?)\)(\{wide\})?$")

# `[text]{red}` on the board is text in a colour. Discord has no colours in an
# embed description, so the markers come off and the WORDS stay: a channel
# reading "[Rally at 9]{red}" is worse than one reading "Rally at 9", and the
# emphasis was never the message.
#
# Same for `{wide}` above — a width the board honours and Discord has no notion
# of. Both are stripped here rather than being kept out of the subset, because
# the board is where these posts are read and the channel is the copy.
COLOUR_SPAN = re.compile(r"\[([^\]]+)\]\{[a-z]+\}")


TABLE_SEPARATOR_CELL = re.compile(r"^:?-{3,}:?$")


def table_cells(line: str) -> list[str]:
    """The cells of one `| a | b |` line, as `lib/richText.tableCells` reads it.

    `\\|` is a pipe inside a cell — a player's name can contain one.
    """
    inner = line.strip()
    if inner.startswith("|"):
        inner = inner[1:]
    if inner.endswith("|") and not inner.endswith("\\|"):
        inner = inner[:-1]
    return [cell.strip().replace("\\|", "|") for cell in re.split(r"(?<!\\)\|", inner)]


def _flatten_table(lines: list[str]) -> list[str]:
    """One table as Discord can show it, or the lines unchanged.

    Discord draws no tables, and a grid of pipes in an embed reads as noise. The
    header becomes one bold line naming the columns and every row a bullet of its
    cells joined by ` · `, empty cells left out. Without a separator row under
    the first line it was never a table (the board shows it as typed), so it is
    passed on as typed.
    """
    if len(lines) < 2 or not all(
        TABLE_SEPARATOR_CELL.match(cell) for cell in table_cells(lines[1])
    ):
        return lines
    head = [cell for cell in table_cells(lines[0]) if cell]
    out = [f"**{' · '.join(head)}**"] if head else []
    for line in lines[2:]:
        cells = [cell for cell in table_cells(line) if cell]
        if cells:
            out.append("- " + " · ".join(cells))
    return out


def flatten_tables(text: str) -> str:
    """Every pipe table in a body, flattened for Discord (`_flatten_table`)."""
    out: list[str] = []
    run: list[str] = []
    for line in text.split("\n"):
        if line.strip().startswith("|"):
            run.append(line)
            continue
        if run:
            out += _flatten_table(run)
            run = []
        out.append(line)
    if run:
        out += _flatten_table(run)
    return "\n".join(out)


def strip_board_only_markup(text: str) -> str:
    """Take out the markers Discord cannot render, keeping the text.

    Tables first: their cells may carry colour markers, which then come off
    with everybody else's.
    """
    return COLOUR_SPAN.sub(r"\1", flatten_tables(text))


ALLOWED_IMAGE_EXTENSIONS = frozenset({"png", "jpg", "jpeg", "webp", "gif"})


def attachment_name(image_url: str) -> str:
    """The filename Discord sees, which `attachment://` in the embed must match.

    The two agreeing is the whole contract — a mismatch renders an embed with no
    picture and no error at all, which is the kind of failure that gets shipped.
    Hence one function, used by both the payload and the upload.

    `picture.<ext>` rather than the object's own name: that name is a uuid and tells
    a reader nothing when they save the file. The extension is carried across
    because Discord decides whether to render an attachment inline partly from it,
    and it is taken from an ALLOWLIST rather than from the string — a URL ending
    `.php` or `.html` must not become a filename Discord serves under that name.
    """
    tail = image_url.rsplit(".", 1)[-1].split("?")[0].lower()
    extension = tail if tail in ALLOWED_IMAGE_EXTENSIONS else "png"
    return f"picture.{extension}"


def split_images(body: str) -> tuple[str, list[str]]:
    """The body without its image lines, and the image URLs in order.

    The dashboard and the channel disagree about images and this is where the
    disagreement is handled: the board renders them in place, Discord cannot, so
    they come out of the text here rather than being printed as `![…](…)`.

    URLS ARE NOT VALIDATED against the bucket. The collector is downstream of a
    body that the dashboard already refused to render as an image unless it came
    from `post-images` — checking again here would put the rule in two places, and
    the two would drift. What arrives is whatever an author typed; the worst case is
    an embed Discord declines to render, not something unsafe.

    The alt text is dropped. Discord has nowhere to put it — an embed image has no
    caption — and repeating it as a line of body text would read as a stray phrase.
    """
    kept: list[str] = []
    images: list[str] = []
    for line in body.replace("\r\n", "\n").split("\n"):
        match = IMAGE_LINE.match(line.strip())
        if match is None:
            kept.append(line)
            continue
        images.append(match.group(2))
    # Collapse the blank run an extracted image leaves behind, so the channel does
    # not get a paragraph gap where the picture used to be.
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(kept))
    return text, images


def finish_dressed_payload(payload: dict[str, object], image_url: str | None) -> dict[str, object]:
    """A payload the database dressed (0410), made ready to post from here.

    The database renders the wording, mentions, colour and name
    (`public.discord_payload`, the same function its own cron posts). What it
    cannot do is what only this side knows about: the board-only markup a
    dashboard post carries, and the picture this worker uploads beside the
    payload. Both are applied to the first embed, as `discord_payload` does.
    """
    finished = dict(payload)
    embeds = finished.get("embeds")
    if isinstance(embeds, list) and embeds and isinstance(embeds[0], dict):
        embed = dict(embeds[0])
        for key, limit in (("title", TITLE_LIMIT), ("description", BODY_LIMIT)):
            value = embed.get(key)
            if isinstance(value, str):
                embed[key] = clamp(strip_board_only_markup(value), limit)
        if image_url is not None:
            embed["image"] = {"url": f"attachment://{attachment_name(image_url)}"}
        finished["embeds"] = [embed, *embeds[1:]]
    return finished


def discord_payload(message: Message) -> dict[str, object]:
    """The request body for a webhook.

    An embed rather than plain `content`: the description cap is 4096 against
    content's 2000, and a rank report for 95 members does not fit in 2000.
    """
    # Stripped at the boundary, not at the source: the row in the database is
    # what the board renders, and rewriting it on the way out is the only place
    # that knows Discord is the audience. An embed TITLE renders no markdown at
    # all, so it loses the colour markers here too — bold asterisks in a title
    # are Discord's own business and it prints them as typed either way.
    embed: dict[str, object] = {
        "title": clamp(strip_board_only_markup(message.title), TITLE_LIMIT),
        "description": clamp(strip_board_only_markup(message.body), BODY_LIMIT),
    }
    if message.image_url is not None:
        # `attachment://`, NOT the object's own URL.
        #
        # 0082 pointed Discord at a public bucket, which meant every picture the
        # alliance uploaded was readable by anybody holding the URL. 0083 closed the
        # bucket, and this is what replaces it: the worker uploads the FILE beside
        # this payload and the embed refers to its own attachment by name. Discord
        # keeps its own copy, the channel shows the picture, and nothing of ours is
        # left fetchable.
        #
        # A signed URL would not serve instead — it expires, and the channel would be
        # left with a dead thumbnail weeks later.
        embed["image"] = {"url": f"attachment://{attachment_name(message.image_url)}"}
    return {"embeds": [embed]}


def rank_period_message(
    *,
    channel: str,
    period_start: str,
    period_end: str,
    scoring_version: int,
    rows: list[Row],
    previous: list[Row] | None = None,
    alliance_key: str | None = None,
) -> Message:
    """A summary of one built rank period.

    `alliance_key` is set for any alliance but the primary (0199): each own
    alliance builds its own periods, and two alliances announcing the same
    fortnight are two announcements. The primary keeps the key it always had,
    so nothing already sent is sent again.

    The key carries the scoring VERSION as well as the period. Rebuilding a period
    under the same version produces the same answer, so it must not post again;
    building it under a new version produces a different answer, so it must. That
    distinction is the whole reason `scoring_version` exists (0071).
    """
    tiers = Counter(str(row.get("tier")) for row in rows)
    reasons = Counter(str(row.get("tier_reason")) for row in rows)

    lines = [
        f"**{period_start[:10]} → {period_end[:10]}**  ·  scoring v{scoring_version}",
        "",
        "  ".join(f"{tier} {count}" for tier, count in sorted(tiers.items()) if tier != "None")
        or "no tiers assigned",
    ]

    ungraded = tiers.get("None", 0)
    if ungraded:
        lines.append(f"ungraded {ungraded}")

    # Why anybody is ungraded, because "12 have no tier" invites the wrong
    # conclusion. An R4 without a tier is deliberate; a member with nothing
    # captured is a schedule failure and reads the same on a count alone.
    interesting = {
        reason: count for reason, count in reasons.items() if reason not in {"score", "None"}
    }
    if interesting:
        lines.append("")
        for reason, count in sorted(interesting.items()):
            lines.append(f"· {count} — {reason}")

    moved = tier_changes(rows, previous or [])
    changes = [f"· {name}: {was} → {now}" for name, was, now in moved[:25]]
    if len(moved) > 25:
        changes.append(f"… and {len(moved) - 25} more")
    if moved:
        lines.append("")
        lines.append(f"**Rank changes ({len(moved)})**")
        lines.extend(changes)
    elif previous:
        lines.append("")
        lines.append("Nobody changed rank.")

    return Message(
        channel=channel,
        event="rank_period",
        idempotency_key=rank_period_key(period_start, scoring_version, alliance_key),
        title="Rank period built",
        body="\n".join(lines),
        vars={
            "period": f"{period_start[:10]} → {period_end[:10]}",
            "version": str(scoring_version),
            "tiers": lines[2],
            "changes": "\n".join(changes) if moved else "Nobody changed rank.",
        },
    )


def rank_period_key(
    period_start: str, scoring_version: int, alliance_key: str | None = None
) -> str:
    """The one key a rank period posts under, from either path (0409).

    The settings screen's Send to Discord (`announce_rank_period`) writes this
    same form since 0409. Before it, the button keyed `…:v<version>` and the
    two paths could each post the same period once; `hand_sent_rank_period_key`
    is that old form, which the worker still checks for.
    """
    return f"rank_period:{period_start[:10]}:{scoring_version}" + (
        f":{alliance_key}" if alliance_key else ""
    )


def hand_sent_rank_period_key(
    period_start: str, scoring_version: int, alliance_key: str | None = None
) -> str:
    """The key Send to Discord used before 0409 (0355/0356): `v` before the version."""
    return f"rank_period:{period_start[:10]}:v{scoring_version}" + (
        f":{alliance_key}" if alliance_key else ""
    )


def tier_changes(rows: list[Row], previous: list[Row]) -> list[tuple[str, str, str]]:
    """Members whose tier differs from the previous period.

    Only where BOTH periods graded them. A member who was ungraded and now has a
    tier has not been promoted — they have been measured for the first time, and
    announcing that as a promotion would be a lie about somebody's conduct.
    """
    before = {row["player_id"]: row for row in previous}
    out: list[tuple[str, str, str]] = []
    for row in rows:
        was = before.get(row["player_id"], {}).get("tier")
        now = row.get("tier")
        if was is None or now is None or was == now:
            continue
        out.append((str(row.get("name") or row["player_id"][:8]), str(was), str(now)))
    return sorted(out)


def departure_message(
    *,
    channel: str,
    alliance_name: str | None,
    alliance_id: str,
    game_uid: int,
    last_known_name: str | None,
    last_power: int | None,
    last_seen_in_alliance_at: str,
    confirmed: bool | None,
) -> Message:
    """One member seen leaving.

    EXPLICIT ARGUMENTS, not the row dict this used to take. Taking the row meant
    this module carried its own guess at `alliance_departures`'s column names —
    and the guess was wrong: the view calls them `last_known_name`, `last_power`
    and `confirmed`, not `name`, `power` and `snapshot_complete`. Every test
    passed, because the tests handed it the same invented keys. The first live run
    answered 400.

    With named parameters the mapping lives in exactly one place — the caller's
    `select` — and a wrong column is a TypeError here rather than a message with
    "UID None" in it.

    Keyed on the last sighting, not on the uid: somebody who leaves, rejoins and
    leaves again is two departures and worth saying twice. Keyed on the uid alone,
    the second one would be swallowed.

    RAISES on an unconfirmed departure, rather than posting it with a caveat.
    0067's comment says it outright: an unscrolled capture looks exactly like a
    departure "and must not be reported as one". The first version read that,
    posted anyway, and added a warning line — and 20 present members were
    announced as having left. A message that cannot be safely sent should not be
    constructible, so the check is here as well as in the caller's filter.
    """
    if confirmed is not True:
        raise ValueError(
            f"refusing to compose an unconfirmed departure for {game_uid}: the "
            "newest roster capture did not cover the whole alliance, so absence "
            "from it is not evidence of leaving (0067)"
        )
    name = last_known_name or f"UID {game_uid}"
    last_seen = last_seen_in_alliance_at or ""
    lines = [
        f"**{name}** is no longer in the alliance roster.",
        "",
        f"Last seen in {alliance_name or 'the alliance'}: {last_seen[:16].replace('T', ' ')}Z",
    ]
    if last_power is not None:
        lines.append(f"Power at the time: {int(last_power):,}")
    return Message(
        channel=channel,
        event="departures",
        idempotency_key=f"departure:{alliance_id}:{game_uid}:{last_seen}",
        title="Member left the alliance",
        body="\n".join(lines),
        vars={
            "name": name,
            "alliance": alliance_name or "the alliance",
            "last_seen": f"{last_seen[:16].replace('T', ' ')}Z",
            "power": f"{int(last_power):,}" if last_power is not None else "",
        },
    )


def guide_message(
    *,
    channel: str,
    guide_id: str,
    title: str,
    body: str,
    category: str,
    published_at: str,
    dashboard_url: str | None = None,
) -> Message:
    """A guide the alliance just published.

    THE BODY GOES THROUGH ALMOST VERBATIM, and that is why the markup subset was
    chosen the way it was. Discord understands `**bold**`, `*italic*`, backtick
    code, `[text](url)`, `- bullets` and `##` headings, and treats a single
    newline as a line break — the same reading `lib/richText` gives them. Nothing
    here rewrites the text, so what a member sees on the board and what the
    channel shows are the same words.

    Tables were left out of the subset for this reason: they do not survive the
    trip, and a guide that renders one way in two places is worse than one that
    renders plainly in both.

    IMAGES ARE THE EXCEPTION, and they need lifting rather than passing through.
    Discord does not understand `![alt](url)` — it prints those characters — so
    every image line is taken out of the text and the first URL is attached to the
    embed, where Discord shows it as a picture. When a guide carries more than one,
    the channel says so and points at the dashboard rather than posting a wall.

    KEYED ON `published_at`, not on the guide id alone. Editing a published guide
    leaves that timestamp alone, so a typo fix does not re-announce. Unpublishing
    and publishing again sets a new one, which is a new publication and worth
    saying — that is the distinction the key exists to make.

    AND ON THE CHANNEL, since 0133 let a guide name several. Without it the
    second room is silent: the first message inserted takes the key and the rest
    are dropped as duplicates by the very mechanism meant to stop repeats. 0133
    re-states the pre-0133 keys in this shape so the change does not re-announce
    the board.
    """
    # Since 0382 `category` is the label the writer picked, snapshotted when the
    # guide was saved; the three keys below are rows written before that. An
    # uncategorised guide carries '', and gets no kind line rather than an empty
    # pair of underscores, which Discord prints as they are.
    kind = {"info": "Information", "strategy": "Strategy", "tip": "Tip"}.get(category, category)
    text, images = split_images(body)
    lines = [f"_{kind}_", "", text.strip()] if kind.strip() else [text.strip()]
    link = ""
    if len(images) > 1:
        lines += ["", f"_{len(images)} pictures — the rest are on the dashboard._"]
    if dashboard_url is not None:
        # Because the body is clamped to Discord's embed limit and a long guide
        # will lose its tail. A reader who hits the cut needs somewhere to go.
        # The guide's OWN address, not the board's. Somebody following this from the
        # channel wants the thing that was announced, and 0079 gave every post a
        # link worth sending.
        link = f"{dashboard_url.rstrip('/')}/#/guides/{guide_id}"
        lines += ["", f"[Read it on the dashboard]({link})"]
    return Message(
        channel=channel,
        event="guides",
        idempotency_key=f"guide:{guide_id}:{published_at}:{channel}",
        title=title,
        body="\n".join(lines),
        vars={"text": text.strip(), "category": kind, "link": link},
        image_url=images[0] if images else None,
    )


def notice_message(
    *,
    channel: str,
    announcement_id: str,
    title: str,
    body: str,
    live_at: str,
    dashboard_url: str | None = None,
) -> Message:
    """A notice the alliance just posted.

    The same shape as a guide, deliberately: same markup subset, same image
    handling, same "read it on the dashboard" tail. A notice and a guide differ in
    what they are FOR, not in how they travel.

    KEYED ON `live_at` — the later of the notice's start and its publication
    (0108). Fixing a typo leaves both alone, so it does not re-announce; moving the
    start window is a different announcement and should say so, and so is
    unpublishing and publishing again. That is the same distinction `published_at`
    draws for guides, now drawn from the same column.

    NOT keyed on `updated_at`, which would make every correction a fresh post to 94
    people.

    AND ON THE CHANNEL, for the reason `guide_message` gives: since 0133 a notice
    may name several rooms, and one key for all of them means only the first room
    hears about it.
    """
    text, images = split_images(body)
    tail: list[str] = []
    link = ""
    if len(images) > 1:
        tail += ["", f"_{len(images)} pictures — the rest are on the dashboard._"]
    if dashboard_url is not None:
        link = f"{dashboard_url.rstrip('/')}/#/notices/{announcement_id}"
        tail += ["", f"[Read it on the dashboard]({link})"]
    # THE TEXT is cut, not the whole message. A long notice — a full rank table
    # is ~85 rows — runs past the embed cap, and cutting at the payload took the
    # dashboard link off the end, which is exactly when a reader needs it. The
    # board-only markup comes off first so the room is measured on what Discord
    # will actually show.
    head = ["_Notice_", ""]
    room = BODY_LIMIT - len("\n".join([*head, "", *tail]))
    lines = [*head, clamp(strip_board_only_markup(text.strip()), room), *tail]
    return Message(
        channel=channel,
        event="notices",
        idempotency_key=f"notice:{announcement_id}:{live_at}:{channel}",
        title=title,
        body="\n".join(lines),
        vars={"text": lines[len(head)], "link": link},
        image_url=images[0] if images else None,
    )


def claim_message(
    *,
    channel: str,
    user_id: str,
    display_name: str | None,
    player_name: str | None,
    game_uid: int | None,
    created_at: str,
    note: str | None,
    dashboard_url: str | None,
) -> Message:
    """Somebody has asked to be linked to a player, and an admin must decide.

    THE ONLY EVENT HERE THAT DOES NOT COME FROM A CAPTURE. It comes from the
    website, which is why it matters where the notifier runs: a claim filed while
    the collector's machine is off is a claim nobody hears about until it comes
    back. Moving `dw-notify` off that machine is what makes this event honest.

    Keyed on the player as well as the claimant. `player_claims` is keyed by
    `user_id` alone, so a member who is rejected and then claims a DIFFERENT
    player updates the same row — keyed on the user alone that second claim would
    be swallowed as a duplicate of the first, and the admin would never see it.
    """
    who = display_name or f"member {user_id[:8]}"
    whom = player_name or (f"UID {game_uid}" if game_uid is not None else "an unnamed player")
    lines = [
        f"**{who}** is asking to be linked to **{whom}**.",
        "",
        f"Filed: {created_at[:16].replace('T', ' ')}Z",
    ]
    if note:
        lines.extend(["", f"> {clamp(note.strip(), 500)}"])
    if dashboard_url:
        lines.extend(["", f"{dashboard_url.rstrip('/')}/settings"])
    return Message(
        channel=channel,
        event="player_claim",
        idempotency_key=f"player_claim:{user_id}:{game_uid}:{created_at}",
        title="Player link requested",
        body="\n".join(lines),
    )


def reminder_message(
    *,
    channel: str,
    reminder_id: str,
    title: str,
    starts_at: str,
    minutes_before: int,
    category_label: str | None,
) -> Message:
    """A calendar entry is about to start.

    THE ONLY EVENT HERE THAT IS ABOUT A MOMENT RATHER THAN A STATE. Every other
    one describes something that is true — a member has gone, a collector is
    silent — and is still true five minutes later, so arriving late costs
    nothing. This one is about to stop being true. A reminder that turns up after
    the bear hunt has started is not a late reminder, it is a wrong one.

    That is why the caller asks for a narrow window rather than for everything
    overdue, and why the key carries `starts_at`: moving the entry is new news
    and has to be sayable again. Keyed on the reminder alone, an entry pushed
    back an hour would announce the old time and then stay quiet.
    """
    when = starts_at[:16].replace("T", " ")
    lead = "now" if minutes_before == 0 else f"in {minutes_before} minutes"
    kind = f"_{category_label}_\n\n" if category_label else ""
    return Message(
        channel=channel,
        event="schedule_reminder",
        idempotency_key=f"schedule_reminder:{reminder_id}:{starts_at}",
        title=title,
        body=f"{kind}Starting {lead} — {when}Z",
    )


def waiting_message(
    *,
    channel: str,
    user_id: str,
    created_at: str,
    last_sign_in_at: str | None,
    dashboard_url: str | None,
) -> Message:
    """Somebody signed in and got no further.

    They have no `app_users` row, because 0021 only creates one when a join code
    is redeemed — so they see an empty site, nothing explains why, and until 0123
    nothing recorded that they had arrived at all.

    NO NAME AND NO EMAIL, and that is the point rather than a limitation. This
    person is a stranger by definition: they have not proved they belong to the
    alliance, and an alert about them should not be the thing that publishes their
    address to a Discord channel. The uid prefix is enough to find them on the
    members screen, which is where the decision gets made and where the email
    already lives behind `members.manage`.
    """
    lines = [
        f"Somebody signed in and has no access yet (`{user_id[:8]}`).",
        "",
        f"Signed up: {created_at[:16].replace('T', ' ')}Z",
    ]
    if last_sign_in_at:
        lines.append(f"Last sign-in: {last_sign_in_at[:16].replace('T', ' ')}Z")
    lines.extend(["", "They need a join code before they can see anything."])
    if dashboard_url:
        lines.append(f"{dashboard_url.rstrip('/')}/settings")
    return Message(
        channel=channel,
        event="new_signup",
        idempotency_key=f"new_signup:{user_id}",
        title="Someone is waiting for access",
        body="\n".join(lines),
    )


def silence_message(
    *,
    channel: str,
    event: str,
    collector_name: str,
    collector_id: str,
    since: str,
    what: str,
    consequence: str,
) -> Message:
    """The collector stopped doing something, and nobody is at the keyboard.

    KEYED ON THE EPISODE, not on the hour. `since` is the last timestamp seen
    before the silence, and it does not move while the silence lasts — so every
    pass composes the same key and the outbox posts exactly one message per
    outage. Keyed on "now" instead, a fortnight away would arrive home to four
    thousand identical messages, and the channel would be useless for the one
    thing it was added to do.

    `what` and `consequence` rather than one body string: the two silences read
    almost the same and mean different things, and the difference is the only
    part worth reading at 3am.
    """
    lines = [
        f"**{collector_name}** {what}",
        "",
        f"Last seen: {since[:16].replace('T', ' ')}Z",
        consequence,
    ]
    return Message(
        channel=channel,
        event=event,
        idempotency_key=f"{event}:{collector_id}:{since}",
        title="Collection stopped",
        body="\n".join(lines),
        vars={"collector": collector_name, "since": f"{since[:16].replace('T', ' ')}Z"},
    )


def resumed_message(
    *,
    channel: str,
    event: str,
    collector_name: str,
    collector_id: str,
    since: str,
) -> Message:
    """The silence above ended.

    Rides the SAME event as the silence it closes, so it cannot be switched off
    separately. An alert you can enable without its all-clear is a worse alert:
    the reader is left refreshing a dashboard to find out whether the thing they
    were told about is still true.

    Keyed on the episode it closes — the same `since` the silence was keyed on —
    so one outage produces one alarm and one all-clear, whatever happens next.
    """
    return Message(
        channel=channel,
        event=event,
        idempotency_key=f"{event}:resumed:{collector_id}:{since}",
        title="Collection resumed",
        vars={"collector": collector_name, "since": f"{since[:16].replace('T', ' ')}Z"},
        body=(
            f"**{collector_name}** is reporting again. "
            f"The gap started {since[:16].replace('T', ' ')}Z."
        ),
    )


#: `cat_group` of a Large Treasure Spot on season_sites_live: the hundreds of
#: the client's lucky_cats key (0315).
LARGE_TREASURE_GROUP = 15
#: `status` of a lantern nobody has lit.
SITE_UNLIT = 3
#: `status` of a site open to explore.
SITE_OPEN = 2


def _site_closes_at(row: Row) -> datetime | None:
    """When a site is gone: its hour from the reveal, or its expiry."""
    expires = row.get("expires_at")
    if not isinstance(expires, str):
        return None
    closes = datetime.fromisoformat(expires)
    revealed, limit = row.get("revealed_at"), row.get("limit_seconds")
    if isinstance(revealed, str) and isinstance(limit, int):
        opened_until = datetime.fromisoformat(revealed) + timedelta(seconds=limit)
        closes = min(closes, opened_until)
    return closes


def _left(until: datetime | None, now: datetime) -> str:
    if until is None:
        return ""
    minutes = int((until - now).total_seconds() // 60)
    if minutes < 1:
        return "under a minute left"
    if minutes < 60:
        return f"{minutes}m left"
    return f"{minutes // 60}h {minutes % 60:02d}m left"


#: The end of a spot's line that `_left` wrote.
_TIME_LEFT = re.compile(r" · (?:under a minute|(?:\d+h )?\d+m) left$")


def has_new_spots(spots: str, last_spots: str) -> bool:
    """Whether a spot list says anything the room's last one did not.

    Compared line by line with the time left taken off, so a new spot, a lit
    lantern or a changed explorer count is news. A list that only LOST lines is
    not: a spot closing on time was already announced by its countdown, and
    posting the rest again is the repeat this exists to stop.
    """
    last = {_TIME_LEFT.sub("", line) for line in last_spots.splitlines()}
    return any(_TIME_LEFT.sub("", line) not in last for line in spots.splitlines())


def treasure_message(
    *,
    channel: str,
    server_id: int,
    sites: list[Row],
    now: datetime,
) -> Message | None:
    """Every Large Treasure Spot standing on one server, as the game's coordinates.

    THE COORDINATE IS THE GAME'S, `game_x` / `game_y` from the view, in the
    form a share link carries — `#580[X:456 Y:261]` — so a member can paste a
    line straight into the game's jump box. Our own tile would land one square
    off (0315).

    KEYED ON EACH SPOT AND ITS STATE, never on the time left: a lantern being
    lit or another scout exploring is an update, the clock is not. A spot
    going away changes the key too, and `has_new_spots` is what keeps that
    from posting. The key carries the channel, as guides do, so a second room
    is not silenced by the first.

    None when there is nothing standing: "no treasure" is not news worth a
    message, and posting it would make the empty list the thing that repeats.
    """
    if not sites:
        return None
    lines: list[str] = []
    identities: list[str] = []
    # Unlit first — those are the ones to go and light — then by expiry.
    ordered = sorted(sites, key=lambda r: (r.get("status") != SITE_UNLIT, str(r.get("expires_at"))))
    for row in ordered:
        if not (isinstance(row.get("game_x"), int) and isinstance(row.get("game_y"), int)):
            continue
        status = row.get("status")
        if status == SITE_UNLIT:
            state = "unlit lantern"
        elif status == SITE_OPEN:
            state = f"open · {row.get('participant_count') or 0} exploring"
        else:
            state = "being lit"
        left = _left(_site_closes_at(row), now)
        tail = f" · {left}" if left else ""
        lines.append(f"`#{server_id}[X:{row['game_x']} Y:{row['game_y']}]` · {state}{tail}")
        # The uuid too, so a later lantern on the same square is a new spot.
        identities.append(f"{row.get('site_uuid')},{row['game_x']},{row['game_y']},{state}")
    if not lines:
        return None
    digest = hashlib.sha1(";".join(sorted(identities)).encode()).hexdigest()[:16]
    count = len(lines)
    return Message(
        vars={"server": str(server_id), "count": str(count), "spots": "\n".join(lines)},
        channel=channel,
        event="treasure_spots",
        idempotency_key=f"treasure:{server_id}:{digest}:{channel}",
        title=clamp(f"Large Treasure Spots · #{server_id} · {count}", TITLE_LIMIT),
        body=clamp(
            "\n".join(
                [
                    "_Lanterns still hiding a Large Treasure Spot, and spots already open. "
                    "Light-bearing troops near a lantern reveal it; scouts explore the spot._",
                    "",
                    *lines,
                ]
            ),
            BODY_LIMIT,
        ),
    )


def wiring_check_message(channel: str) -> Message:
    """What the settings screen's "Send test" button sends.

    Not named `test_*`: pytest collects anything so named from any imported
    module and then fails trying to inject `channel` as a fixture. It did.

    The key carries no timestamp, so this helper posts once per channel, ever.
    The settings screen no longer uses it: its button adds a ten-minute window
    (`test:<channel>:<window>`) so a channel can be tested again later, since
    nobody can delete an outbox row from the site.
    """
    return Message(
        channel=channel,
        event="test",
        idempotency_key=f"test:{channel}",
        title="Dark War dashboard",
        body=f"Notifications for **{channel}** are wired up.",
    )
