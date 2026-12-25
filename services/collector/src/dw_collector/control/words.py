"""What the widgets of the window say, in the language chosen."""

from __future__ import annotations

import tkinter as tk
from tkinter import ttk
from typing import Any, TypeVar

from dw_collector.control.lang import t

W = TypeVar("W", bound=tk.Misc)


class Words:
    """What the widgets say, so that a change of language can say it again.

    Relabelled in place and not built anew: a run in progress, a choice in a
    table and what is half typed all live in the widgets.
    """

    def __init__(self) -> None:
        self._widgets: dict[tk.Misc, tuple[str, dict[str, object]]] = {}
        self._tabs: list[tuple[ttk.Notebook, tk.Misc, str]] = []

    def on(self, widget: W, text: str, **values: Any) -> W:
        self._widgets[widget] = (text, values)
        widget["text"] = t(text, **values)
        return widget

    def tab(self, notebook: ttk.Notebook, tab: tk.Widget, text: str) -> None:
        self._tabs.append((notebook, tab, text))
        notebook.add(tab, text=t(text))

    def again(self) -> None:
        for widget, (text, values) in self._widgets.items():
            widget["text"] = t(text, **values)
        for notebook, tab, text in self._tabs:
            notebook.tab(tab, text=t(text))  # type: ignore[no-untyped-call]
