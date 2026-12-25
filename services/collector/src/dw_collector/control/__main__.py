"""dw-control: choose what the automation does in each BlueStacks window.

Tkinter, as dw-console is, because it ships with Python. In Korean, unlike the
console: this one is for the person who plays, not for whoever repairs it.

The title must not hold a word of idle.DEFAULT_PROTECTED_TERMS, or this window
in front would read as "the emulator is in use" and hold every run back.
"""

from __future__ import annotations

import ctypes
import os
import queue
import subprocess
import threading
import tkinter as tk
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from datetime import datetime
from functools import partial
from tkinter import font as tkfont
from tkinter import messagebox, scrolledtext, ttk
from typing import Any

import httpx

from dw_collector.control import model
from dw_collector.control.model import Form, InputError
from dw_collector.envfile import load_env_file
from dw_collector.ui_worker import account_scan, instances, profiles
from dw_collector.ui_worker.jobs import JOBS, Job, missing
from dw_collector.ui_worker.profiles import Profile, Rule, Settings
from dw_collector.ui_worker.scan_requests import ScanRequest

TITLE = "콜렉터 자동화 제어"
REFRESH_MS = 5000
POLL_MS = 200
#: Asking Windows which windows are open takes a second or two.
WINDOWS_EVERY = 6
#: Refreshes between two looks at what the website asks for.
REQUESTS_EVERY = 4
MUTED, BAD, GOOD = "#6b6b6b", "#b3261e", "#1b6e3c"
KINDS = (("auto", "기본"), ("every", "간격(분)마다"), ("at", "정한 시각마다"))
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
        self._head()

    def _head(self) -> None:
        for key, text, _ in self.columns:
            mark = "" if key != self.by else " ▼" if self.down else " ▲"
            self.tree.heading(key, text=text + mark)

    def _sort(self, key: str) -> None:
        if self.by != key:
            self.by, self.down = key, False
        elif not self.down:
            self.down = True
        else:
            self.by, self.down = None, False
        self._head()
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


@dataclass
class Running:
    label: str
    process: subprocess.Popen[str]
    done: Callable[[bool], None] | None = None


class Control:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.folder = profiles.state_dir()
        self.settings = Settings()
        self.running: dict[str, Running] = {}
        self.events: queue.Queue[tuple[str, str | int]] = queue.Queue()
        self.found_windows: queue.Queue[list[model.WindowRow]] = queue.Queue()
        self.shown: list[model.WindowRow] = []
        self.open_mark = profiles.ProgramOpen(self.folder)
        self.auto_task: bool | None = None
        self.scan_task: bool | None = None
        self.slots: model.Slots = {}
        #: What the website asks for, and in which window that was looked up.
        self.asked: tuple[str, list[ScanRequest]] = ("", [])
        self.auto_at = datetime.min
        self.ticks = 0
        self.form_for: str | None = None

        root.title(TITLE)
        # Fonts follow the display's scale by themselves; pixels do not.
        self.scale = root.winfo_fpixels("1i") / 96
        width = min(self._px(1260), root.winfo_screenwidth() - 40)
        height = min(self._px(760), root.winfo_screenheight() - 90)
        root.geometry(f"{width}x{height}")
        line = tkfont.nametofont("TkDefaultFont").metrics("linespace")
        ttk.Style(root).configure("Treeview", rowheight=line + self._px(5))
        self.window = tk.StringVar()
        self.allowed = tk.BooleanVar()
        self.paused = tk.BooleanVar()
        self.background = tk.BooleanVar()
        self.kind = tk.StringVar(value="auto")
        self.every = tk.StringVar()
        self.at = tk.StringVar()
        self.once = tk.StringVar()
        self._build_top(root)
        self.tabs = ttk.Notebook(root)
        self.tabs.pack(fill="both", expand=True, padx=10, pady=(4, 10))
        self._build_jobs()
        self._build_queue()
        self._build_account()
        self._build_log()

        threading.Thread(target=self._ask_task, daemon=True).start()
        self._refresh()
        self._poll()

    def _px(self, size: int) -> int:
        return round(size * self.scale)

    # -- layout ------------------------------------------------------------------

    def _build_top(self, root: tk.Tk) -> None:
        top = ttk.Frame(root)
        top.pack(fill="x", padx=10, pady=(10, 0))
        ttk.Label(top, text="BlueStacks 창").pack(side="left")
        self.choice = ttk.Combobox(top, textvariable=self.window, state="readonly", width=24)
        self.choice.pack(side="left", padx=6)
        self.choice.bind("<<ComboboxSelected>>", lambda _: self._chosen())
        self.state = ttk.Label(top, width=8)
        self.state.pack(side="left")
        ttk.Button(top, text="창 열기", command=self._open_window).pack(side="left", padx=2)
        ttk.Button(top, text="계정 스캔", command=self._scan_account).pack(side="left", padx=2)
        ttk.Checkbutton(
            top, text="이 창에서 자동화 허용", variable=self.allowed, command=self._allow
        ).pack(side="left", padx=12)
        second = ttk.Frame(root)
        second.pack(fill="x", padx=10, pady=(4, 0))
        ttk.Checkbutton(
            second, text="전체 일시 정지", variable=self.paused, command=self._pause
        ).pack(side="left")
        ttk.Checkbutton(
            second,
            text="프로그램을 닫아도 계속 돌기",
            variable=self.background,
            command=self._background,
        ).pack(side="left", padx=12)
        self.banner = ttk.Label(second, foreground=BAD)
        self.banner.pack(side="left", padx=12)

    def _build_jobs(self) -> None:
        tab = ttk.Frame(self.tabs)
        self.tabs.add(tab, text="루틴 · 스캔")
        self.jobs = Table(tab, self._wide(COLUMNS))
        self.table = self.jobs.tree
        self.table.column("on", anchor="center")
        self.table.column("last", stretch=True)
        self.table.bind("<<TreeviewSelect>>", lambda _: self._show_job())
        self.table.bind("<ButtonRelease-1>", self._clicked)
        self.table.bind("<space>", lambda _: self._toggle())

        box = ttk.LabelFrame(tab, text="선택한 항목")
        box.pack(fill="x", pady=(8, 0))
        box.columnconfigure(9, weight=1)
        # Two lines are kept free, or the table would jump with every choice.
        self.about = tk.Label(
            box,
            text="표에서 항목을 고르면 하는 일을 설명합니다. '켬' 칸을 누르면 켜고 끕니다.",
            height=2,
            justify="left",
            anchor="nw",
            wraplength=self._px(1180),
        )
        self.about.grid(row=0, column=0, columnspan=10, sticky="w", padx=6, pady=(4, 2))
        ttk.Label(box, text="시간표").grid(row=1, column=0, sticky="w", padx=6)
        self.radios: list[ttk.Radiobutton] = []
        for i, (kind, text) in enumerate(KINDS):
            radio = ttk.Radiobutton(box, text=text, value=kind, variable=self.kind)
            radio.grid(row=1, column=1 + 2 * i, sticky="w")
            self.radios.append(radio)
        ttk.Entry(box, textvariable=self.every, width=6).grid(row=1, column=4, padx=(0, 10))
        ttk.Entry(box, textvariable=self.at, width=18).grid(row=1, column=6)
        ttk.Button(box, text="설정 저장", command=self._save_job).grid(row=1, column=7, padx=6)
        self.details = ttk.Frame(box)
        self.details.grid(row=4, column=0, columnspan=10, sticky="w", padx=6, pady=(0, 4))
        self.options: dict[str, tk.StringVar] = {}
        ttk.Label(box, text="한 번 예약").grid(row=2, column=0, sticky="w", padx=6, pady=4)
        ttk.Entry(box, textvariable=self.once, width=16).grid(
            row=2, column=1, columnspan=3, sticky="w"
        )
        ttk.Button(box, text="예약 추가", command=self._book).grid(row=2, column=4, sticky="w")
        ttk.Button(box, text="예약 모두 취소", command=self._unbook).grid(
            row=2, column=5, columnspan=2, sticky="w"
        )
        self.fix = ttk.Button(box, text="실패 해제", command=self._mend)
        self.fix.grid(row=2, column=7)
        self.go = ttk.Button(box, text="지금 실행", command=self._run_now)
        self.go.grid(row=1, column=8, rowspan=2, sticky="ns", padx=10)
        ttk.Label(
            box,
            foreground=MUTED,
            wraplength=self._px(1180),
            justify="left",
            text="시각은 이 PC의 시간이고, 여러 개면 쉼표로 나눕니다. 예: 09:30, 21:10."
            " 루틴은 정한 시각부터 1시간 동안 할 일을 합니다."
            " 한 번 예약은 21:10 또는 12-25 21:10처럼 적고, 꺼진 항목도 그때는 합니다.",
        ).grid(row=3, column=0, columnspan=10, sticky="w", padx=6, pady=(0, 4))

    def _build_account(self) -> None:
        tab = ttk.Frame(self.tabs)
        self.tabs.add(tab, text="계정 정보")
        self.fields: dict[str, tk.StringVar] = {}
        self.read: dict[str, ttk.Label] = {}
        entries = (
            ("uid", "UID", "모든 루틴"),
            ("server", "서버", "모든 루틴"),
            ("energy_seconds", "에너지 1 회복 (초)", "랠리, 레이더, 보스"),
            ("pet_rest_hours", "1번 펫 스킬 쿨타임 (시간)", "펫 스킬. 비우면 1번은 안 씀"),
            ("radar_store", "레이더 저장 한도", "레이더. 게임의 레이더 화면에서 확인"),
            ("level1", "1부대 좀비 레벨", "랠리, 레이더, 보스"),
            *((f"level{n}", f"{n}부대 좀비 레벨", "비우면 안 보냄") for n in (2, 3, 4)),
            ("scan_servers", "지도 스캔할 서버", "비우면 자기 서버"),
        )
        for i, text in enumerate(("항목", "사용할 값", "스캔으로 읽은 값", "쓰는 곳")):
            ttk.Label(tab, text=text, foreground=MUTED).grid(
                row=0, column=i, sticky="w", padx=8, pady=6
            )
        for row, (key, label, use) in enumerate(entries, 1):
            self.fields[key] = tk.StringVar()
            ttk.Label(tab, text=label).grid(row=row, column=0, sticky="w", padx=8, pady=3)
            ttk.Entry(tab, textvariable=self.fields[key], width=24).grid(row=row, column=1, padx=8)
            self.read[key] = ttk.Label(tab, width=26)
            self.read[key].grid(row=row, column=2, sticky="w", padx=8)
            ttk.Label(tab, text=use, foreground=MUTED).grid(row=row, column=3, sticky="w", padx=8)
        buttons = ttk.Frame(tab)
        buttons.grid(row=len(entries) + 1, column=0, columnspan=4, sticky="w", padx=8, pady=8)
        ttk.Button(buttons, text="읽은 값 채우기", command=self._fill).pack(side="left")
        ttk.Button(buttons, text="저장", command=self._save_account).pack(side="left", padx=8)
        ttk.Button(buttons, text="되돌리기", command=self._load_form).pack(side="left")
        self.report = ttk.Label(tab, justify="left", wraplength=self._px(1180))
        self.report.grid(row=len(entries) + 2, column=0, columnspan=4, sticky="w", padx=8)

    def _wide(self, columns: tuple[tuple[str, str, int], ...]) -> list[tuple[str, str, int]]:
        return [(key, text, self._px(width)) for key, text, width in columns]

    def _build_queue(self) -> None:
        tab = ttk.PanedWindow(self.tabs, orient="vertical")
        self.tabs.add(tab, text="작업 현황")
        coming = ttk.LabelFrame(tab, text="실행 중 · 대기 · 예정")
        tab.add(coming, weight=1)
        self.queue = Table(coming, self._wide(QUEUE), height=8)
        done = ttk.LabelFrame(tab, text="끝난 작업 (최신이 위, 같은 결과가 이어지면 한 줄)")
        tab.add(done, weight=1)
        self.done = Table(done, self._wide(DONE), height=8)
        self.done.tree.column("times", anchor="center")

    def _build_log(self) -> None:
        tab = ttk.Frame(self.tabs)
        self.tabs.add(tab, text="직접 실행한 기록")
        ttk.Label(
            tab,
            foreground=MUTED,
            text="이 프로그램에서 시작한 실행의 출력입니다."
            " 예약 작업이 스스로 한 것은 '작업 현황'에 나옵니다.",
        ).pack(anchor="w", padx=6, pady=4)
        self.log = scrolledtext.ScrolledText(tab, state="disabled", wrap="word")
        self.log.pack(fill="both", expand=True)

    # -- what is shown -------------------------------------------------------------

    @property
    def key(self) -> str:
        return self.window.get().strip().lower()

    @property
    def profile(self) -> Profile:
        return self.settings.profile(self.key)

    def _job(self) -> Job | None:
        chosen = self.table.selection()
        return JOBS.get(chosen[0]) if chosen else None

    def _refresh(self) -> None:
        if self.ticks % WINDOWS_EVERY == 0:
            threading.Thread(target=self._ask_windows, daemon=True).start()
        self.open_mark.hold()
        self._show()
        here = next((w for w in self.shown if w.key == self.key), None)
        if self.ticks % REQUESTS_EVERY == 0 and here is not None and here.running:
            threading.Thread(target=self._ask_requests, args=(self.key,), daemon=True).start()
        self.ticks += 1
        self._run_auto()
        self.root.after(REFRESH_MS, self._refresh)

    def _ask_windows(self) -> None:
        entered = list(self.settings.profiles)
        try:
            running = instances.running_titles()
        except (OSError, subprocess.TimeoutExpired):
            running = []
        self.found_windows.put(model.windows(instances.installed(), running, entered))

    def _ask_requests(self, window: str) -> None:
        history = model.History(self.folder, window)
        try:
            found = model.requests(self.settings, window, history, datetime.now())
        except (httpx.HTTPError, ValueError):
            return  # the last answer stands until the next
        self.asked = (window, found)

    def _ask_task(self) -> None:
        self.scan_task = model.has_task_named(model.SCAN_TASK)
        self.auto_task = model.has_task_named(model.AUTO_TASK)
        self.slots = model.slots() if self.scan_task else {}

    def _show(self) -> None:
        try:
            self.settings = profiles.load(self.folder)
        except profiles.ProfileError as exc:
            self.banner.configure(text=f"설정 파일을 읽지 못해 자동화가 멈춰 있습니다: {exc}")
            return
        self.paused.set(self.settings.paused)
        self.background.set(self.auto_task is not False and self.settings.background)
        self.allowed.set(self.profile.allowed)
        here = next((w for w in self.shown if w.key == self.key), None)
        self.state.configure(text="" if here is None else "실행 중" if here.running else "꺼짐")
        self.banner.configure(text=self._banner(here))
        if not self.key:
            return
        found = account_scan.read(self.folder, self.key)
        history, now = model.History(self.folder, self.key), datetime.now()
        rows = model.rows(
            self.settings,
            self.key,
            history,
            found,
            now,
            tasks=self.scan_task is not False,
            slots=self.slots,
        )
        running = history.running(now)
        self.jobs.show([self._job_line(row, running) for row in rows])
        off = self.settings.paused or not self.profile.allowed
        self.queue.show(
            [
                Line(
                    line.key,
                    (line.state, line.label, line.when, line.about),
                    (at, line.label, at, line.about),
                    ("now",) if line.state == model.RUNNING else (),
                )
                for at, line in enumerate(
                    model.queue(
                        [] if off else rows,
                        running,
                        now,
                        self.asked[1] if self.asked[0] == self.key and not off else (),
                    )
                )
            ]
        )
        self.done.show([self._done_line(run) for run in history.log()])
        if self.form_for != self.key:
            self._load_form()

    def _job_line(self, row: model.Row, running: dict[str, datetime]) -> Line:
        name = row.job.name
        busy = f"{self.key}:{name}" in self.running or {name, f"scan:{name}"} & running.keys()
        values = (
            "☑" if row.on else "☐",
            row.job.label,
            row.job.about,
            row.timetable,
            "실행 중" if busy else row.upcoming,
            row.last,
            row.note,
        )
        return Line(
            name,
            values,
            (not row.on, *values[1:4], row.due, row.ended, row.note),
            ("bad",) if row.broken else () if row.on else ("off",),
        )

    def _done_line(self, run: model.Run) -> Line:
        ending = run.ending.partition(" ")
        return Line(
            f"{run.name}@{run.at.timestamp()}",
            (
                f"{run.at:%m/%d %H:%M:%S}",
                model.label_of(run.name),
                ending[0],
                run.times if run.times > 1 else "",
                ending[2],
            ),
            (run.at, model.label_of(run.name), run.ok, run.times, ending[2]),
            () if run.ok else ("bad",),
        )

    def _banner(self, here: model.WindowRow | None) -> str:
        if self.settings.paused:
            return "전체 일시 정지 중: 예약과 지금 실행도 하지 않습니다."
        if here is not None and here.main:
            return "본계정 창입니다. 자동화를 켤 수 없습니다 (ADR-0003)."
        if self.key and not self.profile.account.uid:
            return "아직 모르는 계정입니다. 계정 스캔 → 계정 정보 저장 → 자동화 허용 순서로 하세요."
        if self.key and not self.profile.allowed:
            return "이 창에서는 자동화가 허용되지 않았습니다."
        if here is not None and not here.running:
            return "BlueStacks 창이 꺼져 있어, 대기 중인 작업은 창을 열어야 시작합니다."
        if self.auto_task is False:
            return "이 PC에는 Windows 작업이 없어, 이 프로그램이 켜져 있는 동안만 자동으로 돕니다."
        if not self.settings.background:
            return "이 프로그램이 켜져 있는 동안만 자동으로 돕니다."
        return ""

    def _show_job(self) -> None:
        job = self._job()
        if job is None:
            return
        rule = self.profile.rule(job.name)
        kind = "at" if rule.at else "every" if rule.every is not None else "auto"
        self.kind.set(kind)
        self.every.set(str(rule.every or job.every or ""))
        self.at.set(", ".join(rule.at))
        needs = ", ".join(model.LABELS[n] for n in (*job.needs, *job.uses))
        self.about.configure(
            text=f"{job.label}: {job.about}" + (f" (쓰는 정보: {needs})" if needs else "")
        )
        ready = "disabled" if job.switch_only else "normal"
        self.go.configure(state=ready)
        for radio in self.radios:
            radio.configure(state=ready)
        self._show_options(job, rule)

    def _show_options(self, job: Job, rule: Rule) -> None:
        for old in self.details.winfo_children():
            old.destroy()
        self.options = {
            o.key: tk.StringVar(value=str(profiles.option(job.name, rule, o.key)))
            for o in job.options
        }
        for row, option in enumerate(job.options):
            ttk.Label(self.details, text=option.label).grid(row=row, column=0, sticky="w", pady=2)
            ttk.Entry(self.details, textvariable=self.options[option.key], width=6).grid(
                row=row, column=1, padx=8
            )
            ttk.Label(
                self.details, foreground=MUTED, text=f"{option.about} (기본 {option.default})"
            ).grid(row=row, column=2, sticky="w")
        # An emptied frame keeps its height unless it is told to give it up.
        if not job.options:
            self.details.configure(height=1)

    # -- windows and switches --------------------------------------------------------

    def _chosen(self) -> None:
        self.form_for = None
        self.table.delete(*self.table.get_children())
        self._show()

    def _open_window(self) -> None:
        here = next((w for w in self.shown if w.key == self.key), None)
        if here is not None and here.running:
            self._say("이미 열려 있습니다.")
        elif here is None or not model.open_window(here.title):
            messagebox.showwarning(TITLE, "이 PC에서 그 이름의 BlueStacks를 찾지 못했습니다.")

    def _change(self, edit: Callable[[Settings], Settings]) -> bool:
        try:
            self.settings = model.change(self.folder, edit)
        except (InputError, profiles.ProfileError, OSError) as exc:
            messagebox.showwarning(TITLE, str(exc))
            self._show()
            return False
        self._show()
        return True

    def _pause(self) -> None:
        paused = self.paused.get()
        self._change(lambda s: replace(s, paused=paused))

    def _background(self) -> None:
        wanted = self.background.get()
        if not wanted or self.auto_task is not False:
            self._change(lambda s: replace(s, background=wanted))
            return
        self.background.set(False)
        if not messagebox.askokcancel(
            TITLE,
            "Windows에 2분마다 도는 예약 작업을 만듭니다. 관리자 승인 창이 뜹니다.\n"
            "그 뒤로는 이 프로그램을 닫아도 자동화가 계속 돕니다.",
        ):
            return

        def done(ok: bool) -> None:
            self._ask_task()
            if ok and self.auto_task:
                self._change(lambda s: replace(s, background=True))
                return
            self._show()
            messagebox.showwarning(
                TITLE, "예약 작업을 만들지 못했습니다. '직접 실행한 기록'에서 이유를 확인하세요."
            )

        argv = model.register_task(model.COLLECTOR_DIR, self.scan_task)
        self._start("task", "예약 작업 만들기", argv, done, "관리자 승인을 기다립니다.")

    def _allow(self) -> None:
        window, allowed = self.key, self.allowed.get()
        if not window:
            self.allowed.set(False)
            return
        if allowed and window not in instances.COLLECTOR_WINDOWS:
            sure = messagebox.askyesno(
                TITLE,
                f"{self.window.get()!r} 창의 계정을 자동으로 조작합니다.\n"
                "자동화는 게임 규정에 걸려 계정이 제재될 수 있습니다. 켤까요?",
            )
            if not sure:
                self.allowed.set(False)
                return
        self._change(lambda s: model.allow(s, window, allowed))

    def _rule(self, edit: Callable[[Rule], Rule]) -> bool:
        job, window = self._job(), self.key
        if job is None or not window:
            return False

        def with_rule(settings: Settings) -> Settings:
            rule = settings.profile(window).rule(job.name)
            return profiles.set_rule(settings, window, job.name, edit(rule))

        return self._change(with_rule)

    def _clicked(self, event: tk.Event[tk.Misc]) -> None:
        if self.table.identify_column(event.x) == "#1" and self.table.identify_row(event.y):
            self._toggle()

    def _toggle(self) -> None:
        self._rule(lambda rule: replace(rule, on=not rule.on))

    def _save_job(self) -> None:
        job, kind = self._job(), self.kind.get()
        if job is None:
            return
        text = self.every.get() if kind == "every" else self.at.get()
        typed = {key: field.get() for key, field in self.options.items()}
        if self._rule(
            lambda rule: model.set_options(model.set_timetable(rule, kind, text), job, typed)
        ):
            model.look_again(self.folder, self.key, job)
            self._say(f"{job.label}: 설정을 저장했습니다.")
            self._show()
            self._show_job()

    def _book(self) -> None:
        job = self._job()
        if job is None:
            return
        if job.switch_only:
            messagebox.showinfo(TITLE, "이 항목은 켜고 끄기만 할 수 있습니다.")
            return
        text = self.once.get()

        def booked(rule: Rule) -> Rule:
            at = model.booking(text, datetime.now())
            return replace(rule, once=tuple(sorted({*rule.once, at})))

        if self._rule(booked):
            self.once.set("")

    def _unbook(self) -> None:
        self._rule(lambda rule: replace(rule, once=()))

    def _mend(self) -> None:
        job = self._job()
        if job is not None:
            model.mend(self.folder, self.key, job)
            self._say(f"{job.label}: 실패 기록을 지우고 다시 켰습니다.")
            self._show()

    # -- the account --------------------------------------------------------------------

    def _form(self) -> Form:
        value = {key: field.get() for key, field in self.fields.items()}
        return Form(
            uid=value["uid"],
            server=value["server"],
            energy_seconds=value["energy_seconds"],
            pet_rest_hours=value["pet_rest_hours"],
            radar_store=value["radar_store"],
            levels=tuple(value[f"level{n}"] for n in model.SQUAD_NUMBERS),
            scan_servers=value["scan_servers"],
        )

    def _put_form(self, form: Form) -> None:
        for key in ("uid", "server", "energy_seconds", "pet_rest_hours", "radar_store"):
            self.fields[key].set(getattr(form, key))
        for number, level in zip(model.SQUAD_NUMBERS, form.levels, strict=True):
            self.fields[f"level{number}"].set(level)
        self.fields["scan_servers"].set(form.scan_servers)

    def _load_form(self) -> None:
        self.form_for = self.key
        self._put_form(model.form_of(self.profile))
        self._show_found()

    def _show_found(self) -> None:
        found = account_scan.read(self.folder, self.key)
        for label in self.read.values():
            label.configure(text="")
        if found is None:
            self.report.configure(text="아직 스캔하지 않았습니다.")
            return
        self.read["uid"].configure(text=f"{found.uid} ({found.name})")
        self.read["server"].configure(text=str(found.server))
        self.read["energy_seconds"].configure(
            text=f"{found.energy_seconds:g}" if found.energy_seconds else "못 읽음"
        )
        self.read["pet_rest_hours"].configure(text="직접 입력")
        self.read["radar_store"].configure(
            text=f"직접 입력 (레이더 {found.radar_level}레벨)" if found.radar_level else "직접 입력"
        )
        squads = dict(found.squads)
        for number in model.SQUAD_NUMBERS:
            level = squads.get(number)
            text = "영웅 5명이 아님" if number not in squads else "직접 입력"
            self.read[f"level{number}"].configure(text=str(level) if level else text)
        read_at = datetime.fromisoformat(found.read_at).astimezone()
        read = " · ".join(f"{name}: {value}" for name, value in found.notes)
        self.report.configure(text=f"{read_at:%m/%d %H:%M} 로그인 기준\n{read}")

    def _fill(self) -> None:
        found = account_scan.read(self.folder, self.key)
        if found is None:
            messagebox.showinfo(TITLE, "먼저 계정 스캔을 하세요.")
            return
        self._put_form(model.filled(self._form(), found))

    def _save_account(self) -> None:
        window, form = self.key, self._form()
        if not window:
            return

        def entered(settings: Settings) -> Settings:
            return profiles.put(settings, model.with_form(settings.profile(window), form))

        if self._change(entered):
            self._load_form()
            self._say("계정 정보를 저장했습니다.")

    def _scan_account(self) -> None:
        window = self.key
        here = next((w for w in self.shown if w.key == window), None)
        if not window or (here is not None and here.main):
            return
        restart = not self.profile.account.uid
        if not restart:
            restart = messagebox.askyesno(
                TITLE,
                "게임을 다시 시작해서 새로 읽을까요?\n'아니오'면 마지막 로그인에서 읽습니다.",
            )
        elif not messagebox.askokcancel(
            TITLE,
            "이 창의 게임을 한 번 다시 시작해서 어느 계정인지 읽습니다.\n"
            "캡처가 켜져 있어야 하고, 몇 분 걸립니다.",
        ):
            return
        if window not in instances.COLLECTOR_WINDOWS and not self._change(
            lambda s: profiles.put(s, s.profile(window))
        ):
            return

        def done(ok: bool) -> None:
            if ok and self.key == window:
                self._show_found()
                self.tabs.select(1)  # type: ignore[no-untyped-call]
                messagebox.showinfo(
                    TITLE,
                    "읽었습니다. 계정 이름을 확인하고 '읽은 값 채우기', '저장'을 누르세요.",
                )

        self._start(
            f"{window}:account", "계정 스캔", model.scan_account(window, restart=restart), done
        )

    # -- runs ------------------------------------------------------------------------------

    def _run_now(self) -> None:
        job, window = self._job(), self.key
        if job is None or not window:
            return
        if self.settings.paused:
            messagebox.showwarning(TITLE, "전체 일시 정지를 먼저 푸세요.")
        elif not self.profile.allowed:
            messagebox.showwarning(TITLE, "이 창의 자동화를 먼저 허용하세요.")
        elif lacks := missing(job, self.profile.account):
            needs = ", ".join(model.LABELS[need] for need in lacks)
            messagebox.showwarning(TITLE, f"계정 정보에 {needs}을(를) 먼저 적으세요.")
        else:
            self._start(f"{window}:{job.name}", job.label, model.run_now(window, job))

    def _run_auto(self) -> None:
        """Where Windows has no task for it, the open program is the clock."""
        now = datetime.now()
        if self.auto_task is not False or now - self.auto_at < model.AUTO_EVERY:
            return
        if profiles.windows_to_run(self.settings, instances.installed()):
            self.auto_at = now
            self._start("auto", "자동 실행", model.clock(self.scan_task))

    def _start(
        self,
        key: str,
        label: str,
        argv: list[str],
        done: Callable[[bool], None] | None = None,
        note: str = "다른 실행이 화면을 쓰고 있으면 끝날 때까지 기다립니다.",
    ) -> None:
        if key in self.running:
            self._say(f"{label}: 이미 실행 중입니다.")
            return
        try:
            process = model.start(argv)
        except OSError as exc:
            messagebox.showerror(TITLE, str(exc))
            return
        self.running[key] = Running(label, process, done)
        self._say(f"{label}: 시작했습니다. {note}")
        threading.Thread(target=self._read, args=(key, process), daemon=True).start()
        self._show()

    def _read(self, key: str, process: subprocess.Popen[str]) -> None:
        assert process.stdout is not None
        for line in process.stdout:
            self.events.put((key, line.rstrip()))
        self.events.put((key, process.wait()))

    def _poll(self) -> None:
        while not self.found_windows.empty():
            self._windows_came(self.found_windows.get())
        while not self.events.empty():
            key, what = self.events.get()
            if isinstance(what, str):
                self._say(f"  {self.running[key].label}: {what}")
                continue
            ended = self.running.pop(key)
            self._say(f"{ended.label}: {'끝났습니다.' if what == 0 else '실패했습니다.'}")
            self._show()
            if ended.done is not None:
                ended.done(what == 0)
        self.root.after(POLL_MS, self._poll)

    def _windows_came(self, found: list[model.WindowRow]) -> None:
        self.shown = found
        self.choice.configure(values=[w.title for w in found])
        if not self.key and found:
            free = [w for w in found if not w.main] or found
            self.window.set(free[0].title)
            self._chosen()

    def _say(self, text: str) -> None:
        self.log.configure(state="normal")
        self.log.insert("end", f"{datetime.now():%H:%M:%S} {text}\n")
        self.log.see("end")
        self.log.configure(state="disabled")


def _sharp() -> None:
    """Draw at the display's own resolution instead of being blown up."""
    windll = getattr(ctypes, "windll", None)
    if windll is not None:
        windll.user32.SetProcessDPIAware()


def main() -> None:
    _sharp()
    load_env_file()
    if "DW_SQLITE_PATH" not in os.environ:
        # Without it the settings would go to a folder no run reads.
        messagebox.showerror(TITLE, ".env의 DW_SQLITE_PATH를 찾지 못했습니다.")
        return
    root = tk.Tk()
    control = Control(root)
    root.mainloop()
    control.open_mark.release()


if __name__ == "__main__":
    main()
