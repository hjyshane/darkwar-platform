"""Rubies the alliance shares in its chat: the red envelope over the chat's line.

It opens the alliance's chat, where the icon with a number has the packets not
opened yet. Seen on the collector on 2026-12-24 with two tax shares of the
Merchant Guild; the envelope's own icon beside the pouch had no number then.

NEVER PRESSED: an icon without a number, which may be where a packet is SENT,
and anything else in the chat. Nothing is ever written there.
"""

from __future__ import annotations

from dw_collector.ui_worker.chores import GLIMPSE, ChoreScreen
from dw_collector.ui_worker.dots import has_dot
from dw_collector.ui_worker.goto_screen import Look

#: The envelope turns; this is the side it shows for most of the time.
ENVELOPE = Look("auto_packet_bubble", (560, 1600, 840, 1800))
CHAT_UP = Look("auto_chat_title", (0, 10, 300, 100))
_ICONS = (600, 10, 1080, 120)
#: The pouch and the envelope, each with where its number goes.
ICONS = (
    (Look("auto_packet_pouch", _ICONS), (30, -14, 70, 26)),
    (Look("auto_packet_icon", _ICONS), (25, -20, 70, 20)),
)
LIST_UP = Look("auto_packet_list", (400, 320, 700, 400))
LIST_X = (908, 356)
CLAIM = Look("auto_packet_claim", (720, 420, 920, 1660))
OPEN = Look("auto_packet_open", (420, 1080, 660, 1300))
CLOSE = Look("auto_packet_close", (380, 1300, 730, 1450))
#: More than were ever waiting; a list that never ends is a tap that is lost.
MOST = 10


def open_packets(screen: ChoreScreen) -> int | None:
    """How many were opened; None where no envelope asks for it."""
    if screen.locate(ENVELOPE) is None:
        return None
    screen.press(ENVELOPE, CHAT_UP)
    screen.pause(1.0)
    opened = 0
    for icon, number in ICONS:
        frame = screen.frame()
        hit = screen.locate(icon, frame)
        if hit is None or not has_dot(frame, hit, number):
            continue
        screen.client.tap(*hit.center)
        screen.need(LIST_UP)
        opened += _open_all(screen)
        screen.client.tap(*LIST_X)
        screen.pause(1.5)
    return opened


def _open_all(screen: ChoreScreen) -> int:
    for done in range(MOST):
        hit = screen.wait_for(CLAIM, GLIMPSE)
        if hit is None:
            return done
        screen.client.tap(*hit.center)
        # One that others emptied meanwhile may show who got it straight away.
        if screen.wait_for(OPEN, GLIMPSE) is not None:
            screen.press(OPEN, CLOSE)
        screen.press(CLOSE, LIST_UP)
    raise screen.fail(f"still a packet to claim after {MOST}")
