"""The alliance's packets: only an icon with a number is opened."""

from __future__ import annotations

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import packets
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import TEMPLATES, Look, ScreenError

(POUCH, POUCH_DOT), (ICON, ICON_DOT) = packets.ICONS
_NOISE = np.random.default_rng(3).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)


class Game:
    """The chat's line, the chat, the list of packets, one packet, who got it."""

    def __init__(self, waiting: dict[Look, int], *, emptied: bool = False) -> None:
        self.waiting, self.emptied = waiting, emptied
        self.at, self.now = "map", 0.0
        self.icon: Look | None = None
        self.strays: list[tuple[str, int, int]] = []
        self.drawn: dict[tuple[Look | bool, ...], Frame] = {}

    def looks(self) -> list[Look]:
        claim = [packets.CLAIM] if self.icon and self.waiting.get(self.icon) else []
        return {
            "map": [packets.ENVELOPE],
            "chat": [packets.CHAT_UP, POUCH, ICON],
            "list": [packets.LIST_UP, *claim],
            "packet": [packets.OPEN],
            "opened": [packets.CLOSE],
        }[self.at]

    def corner(self, look: Look) -> tuple[int, int]:
        x = look.region[0] + 20 + (100 if look is ICON else 0)
        return x, look.region[1] + 20

    def look(self) -> Frame:
        self.now += 0.5
        looks = self.looks()
        shown = (*looks, *(bool(self.waiting.get(icon)) for icon in (POUCH, ICON)))
        if shown not in self.drawn:
            self.drawn[shown] = self._draw(looks)
        return self.drawn[shown]

    def _draw(self, looks: list[Look]) -> Frame:
        image = Image.fromarray(_NOISE)
        draw = ImageDraw.Draw(image)
        for look in looks:
            x, y = self.corner(look)
            image.paste(Image.open(TEMPLATES / f"{look.template}.png").convert("RGB"), (x, y))
            dot = {POUCH: POUCH_DOT, ICON: ICON_DOT}.get(look)
            if dot and self.waiting.get(look):
                x0, y0, x1, y1 = dot
                mid = (x + (x0 + x1) // 2, y + (y0 + y1) // 2)
                draw.ellipse((mid[0] - 10, mid[1] - 10, mid[0] + 10, mid[1] + 10), fill="red")
        return Frame.from_image(image)

    def _on(self, look: Look, x: int, y: int) -> bool:
        if look not in self.looks():
            return False
        left, top = self.corner(look)
        width, height = Image.open(TEMPLATES / f"{look.template}.png").size
        return left <= x < left + width and top <= y < top + height

    def tap(self, x: int, y: int) -> None:
        if self._on(packets.ENVELOPE, x, y):
            self.at = "chat"
        elif self._on(POUCH, x, y) or self._on(ICON, x, y):
            self.at, self.icon = "list", POUCH if self._on(POUCH, x, y) else ICON
        elif self._on(packets.CLAIM, x, y):
            self.at = "opened" if self.emptied else "packet"
        elif self._on(packets.OPEN, x, y):
            self.at = "opened"
        elif self._on(packets.CLOSE, x, y):
            assert self.icon is not None
            self.waiting[self.icon] -= 1
            self.at = "list"
        elif self.at == "list" and (x, y) == packets.LIST_X:
            self.at = "chat"
        else:
            self.strays.append((self.at, x, y))


def _screen(game: Game, monkeypatch: pytest.MonkeyPatch) -> ch.ChoreScreen:
    client = AdbClient.__new__(AdbClient)
    monkeypatch.setattr(client, "tap", game.tap, raising=False)

    def sleep(seconds: float) -> None:
        game.now += seconds

    return ch.ChoreScreen(client, sleep=sleep, clock=lambda: game.now, capture=game.look)


@pytest.mark.parametrize("emptied", [False, True])
@pytest.mark.parametrize("waiting", [{POUCH: 2}, {ICON: 1}, {POUCH: 1, ICON: 1}])
def test_every_packet_behind_a_number_is_opened(
    waiting: dict[Look, int], emptied: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    game = Game(dict(waiting), emptied=emptied)
    assert packets.open_packets(_screen(game, monkeypatch)) == sum(waiting.values())
    assert set(game.waiting.values()) == {0}
    assert (game.at, game.strays) == ("chat", [])


def test_an_icon_without_a_number_is_not_pressed(monkeypatch: pytest.MonkeyPatch) -> None:
    """It may be where a packet is sent, for rubies."""
    game = Game({})
    assert packets.open_packets(_screen(game, monkeypatch)) == 0
    assert (game.at, game.icon) == ("chat", None)


def test_without_an_envelope_nothing_is_pressed(monkeypatch: pytest.MonkeyPatch) -> None:
    game = Game({POUCH: 1})
    game.at = "chat"
    assert packets.open_packets(_screen(game, monkeypatch)) is None
    assert game.at == "chat"


def test_a_list_that_never_ends_is_given_up(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(packets, "MOST", 3)
    game = Game({POUCH: 4})
    with pytest.raises(ScreenError, match="still a packet"):
        packets.open_packets(_screen(game, monkeypatch))
