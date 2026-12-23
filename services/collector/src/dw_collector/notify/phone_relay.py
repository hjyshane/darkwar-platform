"""Has a game server moved out of the phone's tunnel?

The phone's WireGuard tunnel carries only the game servers' addresses, and iOS
takes numbers there, not names. If a server gets a new address the game still
works, outside the tunnel, and collection from the phone stops without a sign
(docs/runbooks/iphone-wifi-capture.md). So the names are looked up here and
compared with what the tunnel holds.

Not covered: a game that starts using a name nobody has listed.
"""

from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable, Iterable

import structlog

from dw_collector.notify.compose import Message

log = structlog.get_logger()

EVENT = "phone_relay"

# The game server's names and the address each had when the tunnel was made.
# The phone has connected through both. When one moves: edit the tunnel on the
# phone, then this and GAME_ADDRESSES in scripts/windows/show_phone_relay_qr.py
# (a test holds the two together).
TUNNELLED: dict[str, str] = {
    "game-ds-gcp-r1.omnilojoapps.com": "34.48.132.238",
    "game-ds-aws-r1.omnilojoapps.com": "75.2.106.185",
}

Resolver = Callable[[str], Iterable[str]]


def resolve(host: str) -> set[str]:
    """The host's public IPv4 addresses.

    Private and null addresses are dropped: a DNS filter answers 0.0.0.0 for a
    name it blocks, and that is not the game moving.
    """
    found = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_STREAM)
    addresses = {str(entry[4][0]) for entry in found}
    return {address for address in addresses if ipaddress.ip_address(address).is_global}


def moved_messages(channel: str, resolver: Resolver = resolve) -> list[Message]:
    """One message per name that now leads outside the tunnel.

    Keyed on the new addresses, so a move is told once however long it lasts
    and however many collectors notice it. Every name is looked up before
    anything is written: the line to paste replaces the tunnel's whole list, so
    each message has to carry the other name's new address too.
    """
    known = set(TUNNELLED.values())
    moved: dict[str, list[str]] = {}
    for host in TUNNELLED:
        try:
            new = sorted(set(resolver(host)) - known)
        except OSError as error:
            # No network, or the name is gone. The first says nothing about
            # the game, and the two look the same from here.
            log.warning("notify.phone_relay_lookup_failed", host=host, error=str(error))
            continue
        if new:
            moved[host] = new
    allowed = sorted(known.union(*moved.values()))
    return [_message(channel, host, new, allowed) for host, new in moved.items()]


def _message(channel: str, host: str, new: list[str], allowed: list[str]) -> Message:
    lines = [
        f"`{host}` now leads to **{', '.join(new)}**, which the phone's tunnel does not carry.",
        "",
        "The game still works, but nothing is collected from the phone when it connects there.",
        "",
        "On the phone: WireGuard > the tunnel > Edit > Allowed IPs, set to",
        f"`{', '.join(f'{address}/32' for address in allowed)}`",
        "Then save, turn the tunnel off and on, and restart the game.",
    ]
    return Message(
        channel=channel,
        event=EVENT,
        idempotency_key=f"{EVENT}:{host}:{','.join(new)}",
        title="Game server address changed",
        body="\n".join(lines),
    )
