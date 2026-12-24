"""The mail: a window over the tabs hides what is still unread, and Delete is near."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import cast

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import auto
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look

WHITE, TAN, RED = (250, 240, 224), (222, 178, 130), (230, 10, 10)
NOW = datetime(2026, 12, 24, 3, tzinfo=UTC)


class Mail:
    """Three tabs of mail. `stubborn` ones stay unread until opened."""

    def __init__(self, *, gifts: bool, stubborn: dict[str, set[int]] | None = None) -> None:
        self.unread = {"Jungle": {0, 1}, "Alliance": {0}, "System": {0, 1, 2}}
        self.gifts, self.stubborn = gifts, stubborn or {}
        self.at, self.tab, self.now = "map", "System", 0.0
        self.strays: list[tuple[str, int, int]] = []
        self.opened: list[tuple[str, int]] = []

    def looks(self) -> list[Look]:
        return {
            "map": [ch.ON_MAP, auto.MAIL],
            "list": [BACK_ARROW, auto.MAIL_ALL],
            "window": [ch.CONGRATS],
            "letter": [BACK_ARROW],
        }[self.at]

    def _box(self, look: Look) -> tuple[int, int, int, int]:
        width, height = Image.open(TEMPLATES / f"{look.template}.png").size
        x, y = look.region[0] + 8, look.region[1] + 8
        return x, y, x + width, y + height

    def look(self) -> Frame:
        self.now += 0.5
        noise = np.random.default_rng(3).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
        image = Image.fromarray(noise)
        draw = ImageDraw.Draw(image)
        if self.at == "list":
            for n, y in enumerate(auto.MAIL_ROWS):
                paper = WHITE if n in self.unread[self.tab] else TAN
                draw.rectangle((60, y - 75, 1015, y + 75), fill=paper)
            for name, (x, _) in auto.MAIL_TABS.items():
                if self.unread.get(name):
                    draw.ellipse((x + 52, 118, x + 86, 152), fill=RED)
        for look in self.looks():
            image.paste(
                Image.open(TEMPLATES / f"{look.template}.png").convert("RGB"), self._box(look)[:2]
            )
        return Frame.from_image(image)

    def tap(self, x: int, y: int) -> None:
        def on(look: Look) -> bool:
            x0, y0, x1, y1 = self._box(look)
            return look in self.looks() and x0 <= x < x1 and y0 <= y < y1

        tab = next((name for name, at in auto.MAIL_TABS.items() if at == (x, y)), None)
        if on(auto.MAIL):
            self.at = "list"
        elif on(auto.MAIL_ALL):
            had = bool(self.unread[self.tab])
            self.unread[self.tab] = set(self.stubborn.get(self.tab, set()))
            self.at = "window" if self.gifts and had else "list"
        elif self.at == "window" or (self.at == "letter" and on(BACK_ARROW)):
            self.at = "list"
        elif self.at == "list" and tab is not None:
            self.tab = tab
        elif self.at == "list" and x == auto.MAIL_ROW_X and y in auto.MAIL_ROWS:
            row = auto.MAIL_ROWS.index(y)
            self.opened.append((self.tab, row))
            self.unread[self.tab].discard(row)
            self.stubborn.get(self.tab, set()).discard(row)
            self.at = "letter"
        else:
            self.strays.append((self.at, x, y))

    def run(self) -> str:
        def sleep(seconds: float) -> None:
            self.now += seconds

        screen = ch.ChoreScreen(
            cast(AdbClient, self), sleep=sleep, clock=lambda: self.now, capture=self.look
        )
        turn = auto.Turn(screen, Account("collector", "1", 580), AccountState(), NOW, ())
        return auto.mail(turn).detail


@pytest.mark.parametrize("gifts", [True, False])
def test_every_marked_tab_is_read_past_the_window_of_what_was_claimed(gifts: bool) -> None:
    game = Mail(gifts=gifts)
    assert game.run() == "read and claimed all"
    assert not any(game.unread.values())
    assert game.opened == [] and game.strays == []


def test_what_stays_unread_is_opened_and_left_by_the_arrow() -> None:
    game = Mail(gifts=True, stubborn={"Alliance": {0}})
    assert game.run() == "read and claimed all"
    assert game.opened == [("Alliance", 0)]
    assert game.strays == []
