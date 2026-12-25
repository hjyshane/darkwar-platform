"""The tables of the automation tab, whose headings sort them."""

from __future__ import annotations

import tkinter as tk
from collections.abc import Iterable
from dataclasses import dataclass
from functools import partial
from tkinter import ttk
from typing import Any

from dw_collector.control.lang import t

MUTED, BAD, GOOD = "#6b6b6b", "#b3261e", "#1b6e3c"
#: Key, heading and width of each column: the jobs, what waits, what is done.
COLUMNS = (
    ("on", "켬", 40),
    ("name", "이름", 150),
    ("about", "하는 일", 330),
    ("when", "시간표", 220),
    ("next", "다음", 90),
    ("last", "마지막 실행", 230),
    ("note", "확인할 것", 160),
)
QUEUE = (
    ("state", "상태", 90),
    ("name", "작업", 170),
    ("when", "시각", 110),
    ("about", "내용", 500),
)
DONE = (
    ("at", "끝난 시각", 120),
    ("name", "작업", 170),
    ("ok", "결과", 60),
    ("times", "연속", 60),
    ("detail", "내용", 460),
)


@dataclass
class Line:
    key: str
    values: tuple[object, ...]
    #: What each column is sorted by.
    sort: tuple[Any, ...]
    tags: tuple[str, ...] = ()


def in_order(lines: list[Line], column: int, down: bool) -> list[Line]:
    """Sorted by one column; an empty cell comes last either way."""
    empty = [line for line in lines if line.sort[column] in (None, "")]
    rest = [line for line in lines if line.sort[column] not in (None, "")]
    return sorted(rest, key=lambda line: line.sort[column], reverse=down) + empty


class Table:
    """Rows under headings that sort them; a click on the third time puts them back."""

    def __init__(self, parent: tk.Misc, columns: Iterable[tuple[str, str, int]], **kwargs: Any):
        self.columns = list(columns)
        self.by: str | None = None
        self.down = False
        self.lines: list[Line] = []
        frame = ttk.Frame(parent)
        frame.pack(fill="both", expand=True)
        self.tree = ttk.Treeview(
            frame,
            columns=[c[0] for c in self.columns],
            show="headings",
            selectmode="browse",
            **kwargs,
        )
        for key, _, width in self.columns:
            self.tree.heading(key, command=partial(self._sort, key))
            self.tree.column(key, width=width, anchor="w", stretch=False)
        self.tree.column(self.columns[-1][0], stretch=True)
        bar = ttk.Scrollbar(frame, command=self.tree.yview)
        across = ttk.Scrollbar(frame, orient="horizontal", command=self.tree.xview)
        self.tree.configure(yscrollcommand=bar.set, xscrollcommand=across.set)
        across.pack(side="bottom", fill="x")
        self.tree.pack(side="left", fill="both", expand=True)
        bar.pack(side="right", fill="y")
        self.tree.tag_configure("off", foreground=MUTED)
        self.tree.tag_configure("bad", foreground=BAD)
        self.tree.tag_configure("now", foreground=GOOD)
        self.head()

    def head(self) -> None:
        """Write the headings, in the chosen language."""
        for key, text, _ in self.columns:
            mark = "" if key != self.by else " ▼" if self.down else " ▲"
            self.tree.heading(key, text=t(text) + mark)

    def _sort(self, key: str) -> None:
        if self.by != key:
            self.by, self.down = key, False
        elif not self.down:
            self.down = True
        else:
            self.by, self.down = None, False
        self.head()
        self.show(self.lines)

    def show(self, lines: list[Line]) -> None:
        """Change what is there instead of filling it anew, which would lose the
        selection and the place scrolled to."""
        self.lines = lines
        if self.by is not None:
            lines = in_order(lines, [c[0] for c in self.columns].index(self.by), self.down)
        for gone in set(self.tree.get_children()) - {line.key for line in lines}:
            self.tree.delete(gone)
        for i, line in enumerate(lines):
            if self.tree.exists(line.key):
                self.tree.item(line.key, values=line.values, tags=line.tags)
                self.tree.move(line.key, "", i)
            else:
                self.tree.insert("", i, iid=line.key, values=line.values, tags=line.tags)
