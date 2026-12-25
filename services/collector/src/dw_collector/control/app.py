"""The window: the automation in one tab, the collection in the other."""

from __future__ import annotations

import os
import tkinter as tk
from pathlib import Path
from tkinter import font as tkfont
from tkinter import ttk

from dw_collector.console.panel import Collection
from dw_collector.control import lang
from dw_collector.control.automation import Automation
from dw_collector.control.lang import t
from dw_collector.control.table import BAD
from dw_collector.control.words import Words
from dw_collector.ui_worker import profiles

WIDTH, HEIGHT = 1260, 800


class App:
    def __init__(self, root: tk.Tk, env_file: Path | None = None) -> None:
        self.root = root
        self.words = Words()
        # Fonts follow the display's scale by themselves; pixels do not.
        scale = root.winfo_fpixels("1i") / 96
        width = min(round(WIDTH * scale), root.winfo_screenwidth() - 40)
        height = min(round(HEIGHT * scale), root.winfo_screenheight() - 90)
        root.geometry(f"{width}x{height}")
        line = tkfont.nametofont("TkDefaultFont").metrics("linespace")
        ttk.Style(root).configure("Treeview", rowheight=line + round(5 * scale))
        root.title(t(lang.TITLE))

        self.tabs = ttk.Notebook(root)
        self.tabs.pack(fill="both", expand=True, padx=6, pady=6)
        automation, collection = ttk.Frame(self.tabs), ttk.Frame(self.tabs)
        self.words.tab(self.tabs, automation, "자동화")
        self.words.tab(self.tabs, collection, "수집")
        self._build_language(root)

        self.automation: Automation | None = None
        if "DW_SQLITE_PATH" in os.environ:
            self.automation = Automation(root, automation, self.words)
        else:
            # Without it the settings would go to a folder no run reads. The
            # other tab still opens: it is where one sees what is wrong.
            self.words.on(
                ttk.Label(automation, foreground=BAD),
                ".env의 DW_SQLITE_PATH를 찾지 못해 자동화를 다룰 수 없습니다.",
            ).pack(anchor="w", padx=10, pady=10)
            self.tabs.select(collection)  # type: ignore[no-untyped-call]
        self.collection = Collection(root, collection, self.words, env_file)

    def _build_language(self, root: tk.Tk) -> None:
        """At the right of the tabs, where there is room and it is always seen."""
        self.language = tk.StringVar(value=lang.LANGUAGES[lang.chosen()])
        choice = ttk.Combobox(
            root,
            textvariable=self.language,
            values=list(lang.LANGUAGES.values()),
            state="readonly",
            width=9,
        )
        choice.place(relx=1.0, x=-8, y=4, anchor="ne")
        choice.bind("<<ComboboxSelected>>", lambda _: self._speak())

    def _speak(self) -> None:
        by_name = {name: code for code, name in lang.LANGUAGES.items()}
        lang.use(by_name[self.language.get()])
        if self.automation is not None:
            lang.save(self.automation.folder)
        self.again()

    def again(self) -> None:
        """Say everything in the language now chosen."""
        self.root.title(t(lang.TITLE))
        self.words.again()
        if self.automation is not None:
            self.automation.again()
        self.collection.again()

    def close(self) -> None:
        if self.automation is not None:
            self.automation.close()


def run(env_file: Path | None) -> None:
    lang.load(profiles.state_dir())
    root = tk.Tk()
    app = App(root, env_file)
    root.mainloop()
    app.close()
