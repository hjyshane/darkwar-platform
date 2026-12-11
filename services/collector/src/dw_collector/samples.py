"""Payload samples: the values the discovery inbox leaves out (0391).

`schema_observations` and `command_request_shapes` carry the SHAPE of what the
game says and asks — keys and types, never a value. That was enough to notice a
new command and not enough to promote one: whether a time is seconds or
milliseconds, what `t` or `ko` mean, which request names the war a board belongs
to — all of that is in the values, and the values stayed in the journal of the
machine that happened to capture them. On 2026-12-11 the Soul Stone war history
screens were opened on the Windows PC, and a session on the Mac could see their
keys and nothing else.

So a few real payloads now go to Supabase, where every machine can read them:

- WHAT: an inbound response that produced no rows (an unknown command, or a
  known one whose parser skipped this variant — `rank.get` board 18, a system
  mail), and the client's requests, already masked by `request_log`.
- HOW MANY: the first `DAILY_CAP` per (UTC day, direction, command, `type`) on
  each collector. `type` is the bucket because one command often carries
  several boards or mail kinds, and five copies of the commonest would
  otherwise crowd out the one that matters.
- HOW LONG: 30 days in the cloud (0391's purge job). This is a workbench for
  judging commands, not an archive — a command worth keeping gets a parser.

What never goes, whatever it is:

- Anything whose command NAME says login, account, payment or credentials
  (`_PRIVATE_WORDS`). The login response carries linked-account names, mail
  addresses and purchases; a name match is crude, and a false positive costs
  one sample of a harmless command.
- Chat. Other players' chat does not reach the client over this channel; what
  does is the account's OWN typed text (`al.msg` and `chat.room.send`
  requests, the latter into private rooms) and a handful of gift pushes.
  Nothing to parse, and the private rooms are private.
- Mail sent by a player, unless its type is a known alliance mail
  (`ALLIANCE_MAIL_TYPES`). System mail (no sender) and alliance mail are what
  the owner wants; a player's mail of any other type may be a personal
  message, and no personal message has ever been seen to learn its type from.
  Inbox pages keep their other mail and say how many they withheld. Every
  other mail command (read marks, delete lists, saves) is left out too.
  Battle and scout reports are not affected: `report_mail` (0206) already
  stores them, so their observations produce rows and are not sampled.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from dw_collector.models import NormalizedRow, Observation, json_default

TARGET_TABLE = "command_payload_samples"
DAILY_CAP = 5
# One sample at most this big. The largest unparsed response in the Mac
# journal (11-26 to 12-10) was the login reply at 0.53 MB, which is excluded
# anyway; a battle-round batch averages 29 KB. A bigger payload keeps its
# shape in schema_observations and stays in the journal.
MAX_SAMPLE_BYTES = 512 * 1024

# Seen 2026-11 to 2026-12 from an officer of CBFW: 45 "ALLIANCE DUEL - DAY 3",
# "WELCOME TO STATE 580"; 111 "Permanent Hive Layout Notice", "Capital Clash
# Local". Both are mail to the whole alliance.
ALLIANCE_MAIL_TYPES = frozenset({45, 111})

# Matched against the WORDS of a command (dots and camelCase split), not its
# letters: `pay` must catch `pay.action` and `player.pay.tag.info` without
# catching a battle `replay`.
_PRIVATE_WORDS = frozenset(
    {
        "login", "logout", "account", "auth", "token", "session", "sig",
        "pay", "recharge", "purchase", "order", "receipt", "iap", "bind", "verify",
        "addr", "address", "device", "sdk", "passport", "password", "identity",
        "realname",
    }
)  # fmt: skip
# Login traffic whose NAME carries no such word. `init` is the login reply
# itself: linked-account names, mail addresses, purchases — account_state
# strips them before anything syncs, and a raw sample would not. The same set
# request_log keeps to shape only.
_ALWAYS_EXCLUDED = frozenset({"init", "login", "account.login.new"})
_CHAT_WORDS = frozenset({"chat", "msg"})
_MAIL_WORDS = frozenset({"mail", "mails"})
_MAIL_PUSH = "push.mail"
_MAIL_INBOX = "chat.get.system.mails"


def _words(command: str) -> set[str]:
    return {
        word.lower()
        for part in command.split(".")
        for word in re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+", part)
    }


def excluded(command: str) -> bool:
    """True for a command whose payloads are never sampled, by name alone."""
    if command in _ALWAYS_EXCLUDED:
        return True
    if command in (_MAIL_PUSH, _MAIL_INBOX):
        return False
    return bool(_words(command) & (_PRIVATE_WORDS | _CHAT_WORDS | _MAIL_WORDS))


def _from_player(mail: dict[str, Any]) -> bool:
    return mail.get("fromUser") not in (None, "", 0, "0")


def keep_mail(mail: dict[str, Any]) -> bool:
    """System mail, or a player's mail of a known alliance type."""
    return not _from_player(mail) or mail.get("type") in ALLIANCE_MAIL_TYPES


def sample_payload(observation: Observation) -> dict[str, Any] | None:
    """The payload as it may leave the machine, or None when none of it may."""
    command = observation.source_command
    if excluded(command):
        return None
    payload = observation.payload
    if command == _MAIL_PUSH and observation.direction == "inbound":
        return payload if keep_mail(payload) else None
    mails = payload.get("msg")
    if command == _MAIL_INBOX and isinstance(mails, list):
        kept = [m for m in mails if not isinstance(m, dict) or keep_mail(m)]
        if len(kept) != len(mails):
            return {**payload, "msg": kept, "_withheld": len(mails) - len(kept)}
    return payload


def bucket(payload: dict[str, Any]) -> str:
    """The payload's own `type`, which tells boards and mail kinds apart."""
    value = payload.get("type")
    if isinstance(value, bool):
        return ""
    if isinstance(value, int) or (isinstance(value, str) and len(value) <= 32):
        return str(value)
    return ""


def canonical(payload: dict[str, Any]) -> str:
    """The journal's own serialization (Journal.record), so a live sample and
    one backfilled from `payload_json` hash to the same key."""
    return json.dumps(payload, sort_keys=True, default=json_default)


def wants_sample(rows: list[NormalizedRow]) -> bool:
    """An observation that produced nothing but a discovery row."""
    return all(row.target_table == "schema_observations" for row in rows)


def sample_row(observation: Observation) -> NormalizedRow | None:
    payload = sample_payload(observation)
    if payload is None:
        return None
    text = canonical(payload)
    if len(text.encode("utf-8")) > MAX_SAMPLE_BYTES:
        return None
    # The RAW payload names the sample (CLAUDE.md: never the derived row), so
    # a change to what is withheld does not mint a second copy on backfill.
    digest = hashlib.sha256(canonical(observation.payload).encode("utf-8")).hexdigest()[:32]
    return NormalizedRow(
        target_table=TARGET_TABLE,
        idempotency_key=f"sample:{observation.direction}:{observation.source_command}:{digest}",
        row={
            "collector_id": str(observation.collector_id),
            "observation_id": str(observation.observation_id),
            "direction": observation.direction,
            "source_command": observation.source_command,
            "bucket": bucket(observation.payload),
            "captured_at": observation.captured_at.isoformat(),
            "collected_from_server_id": observation.collected_from_server_id,
            # Bytes are already base64 text in `text`; the row must be plain JSON.
            "payload": json.loads(text),
        },
    )
