"""The automation tab: what the automation does in each BlueStacks window."""

from __future__ import annotations

import queue
import sqlite3
import subprocess
import threading
import tkinter as tk
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime
from tkinter import messagebox, scrolledtext, ttk

import httpx

from dw_collector.control import model
from dw_collector.control.lang import TITLE, t
from dw_collector.control.model import Form, InputError
from dw_collector.control.table import BAD, COLUMNS, DONE, MUTED, QUEUE, Line, Table
from dw_collector.control.words import Words
from dw_collector.ui_worker import account_scan, instances, profiles
from dw_collector.ui_worker.jobs import JOBS, Job, missing
from dw_collector.ui_worker.profiles import Profile, Rule, Settings
from dw_collector.ui_worker.scan_requests import ScanRequest

REFRESH_MS = 5000
POLL_MS = 200
#: Asking Windows which windows are open takes a second or two.
WINDOWS_EVERY = 6
#: Refreshes between two looks at what the website asks for.
REQUESTS_EVERY = 4
NO_JOB = "표에서 항목을 고르면 하는 일을 설명합니다. '켬' 칸을 누르면 켜고 끕니다."
KINDS = (("auto", "기본"), ("every", "간격(분)마다"), ("at", "정한 시각마다"))
#: The account's entry: the field, its name, and what uses it.
ACCOUNT = (
    ("uid", "UID", "모든 루틴"),
    ("server", "서버", "모든 루틴"),
    ("energy_seconds", "에너지 1 회복 (초)", "랠리, 레이더, 보스"),
    ("pet_rest_hours", "1번 펫 스킬 쿨타임 (시간)", "펫 스킬. 비우면 1번은 안 씀"),
    ("radar_store", "레이더 저장 한도", "레이더. 게임의 레이더 화면에서 확인"),
    ("level1", "{n}부대 좀비 레벨", "랠리, 레이더, 보스"),
    *((f"level{n}", "{n}부대 좀비 레벨", "비우면 안 보냄") for n in (2, 3, 4)),
    ("scan_servers", "지도 스캔할 서버", "비우면 자기 서버"),
)


@dataclass
class Running:
    label: str
    process: subprocess.Popen[str]
    done: Callable[[bool], None] | None = None


class Automation:
    def __init__(self, root: tk.Tk, parent: tk.Misc, words: Words) -> None:
        self.root = root
        self.words = words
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

        # Fonts follow the display's scale by themselves; pixels do not.
        self.scale = root.winfo_fpixels("1i") / 96
        self.window = tk.StringVar()
        self.allowed = tk.BooleanVar()
        self.paused = tk.BooleanVar()
        self.background = tk.BooleanVar()
        self.shared = tk.BooleanVar()
        self.kind = tk.StringVar(value="auto")
        self.every = tk.StringVar()
        self.at = tk.StringVar()
        self.once = tk.StringVar()
        self._build_top(parent)
        self.tabs = ttk.Notebook(parent)
        self.tabs.pack(fill="both", expand=True, padx=10, pady=(4, 10))
        self._build_jobs()
        self._build_queue()
        self._build_account()
        self._build_log()

        threading.Thread(target=self._ask_task, daemon=True).start()
        self._refresh()
        self._poll()

    def close(self) -> None:
        self.open_mark.release()

    def again(self) -> None:
        """Say in the language now chosen what `words` does not hold."""
        for table in (self.jobs, self.queue, self.done):
            table.head()
        self.dropped.configure(text="")
        job = self._job()
        if job is not None:
            typed = {key: field.get() for key, field in self.options.items()}
            self._describe(job)
            self._show_options(job, self.profile.rule(job.name))
            for key, text in typed.items():
                self.options[key].set(text)
        self._show()
        self._show_found()

    def _px(self, size: int) -> int:
        return round(size * self.scale)

    # -- layout ------------------------------------------------------------------

    def _button(self, parent: tk.Misc, text: str, command: Callable[[], None]) -> ttk.Button:
        return self.words.on(ttk.Button(parent, command=command), text)

    def _check(
        self, parent: tk.Misc, text: str, variable: tk.BooleanVar, command: Callable[[], None]
    ) -> ttk.Checkbutton:
        return self.words.on(ttk.Checkbutton(parent, variable=variable, command=command), text)

    def _build_top(self, parent: tk.Misc) -> None:
        on = self.words.on
        top = ttk.Frame(parent)
        top.pack(fill="x", padx=10, pady=(10, 0))
        on(ttk.Label(top), "BlueStacks 창").pack(side="left")
        self.choice = ttk.Combobox(top, textvariable=self.window, state="readonly", width=24)
        self.choice.pack(side="left", padx=6)
        self.choice.bind("<<ComboboxSelected>>", lambda _: self._chosen())
        self.state = ttk.Label(top, width=8)
        self.state.pack(side="left")
        self._button(top, "창 열기", self._open_window).pack(side="left", padx=2)
        self._button(top, "계정 스캔", self._scan_account).pack(side="left", padx=2)
        self._check(top, "이 창에서 자동화 허용", self.allowed, self._allow).pack(
            side="left", padx=12
        )
        second = ttk.Frame(parent)
        second.pack(fill="x", padx=10, pady=(4, 0))
        self._check(second, "전체 일시 정지", self.paused, self._pause).pack(side="left")
        self._check(second, "프로그램을 닫아도 계속 돌기", self.background, self._background).pack(
            side="left", padx=12
        )
        self.banner = ttk.Label(second, foreground=BAD)
        self.banner.pack(side="left", padx=12)

    def _build_jobs(self) -> None:
        on = self.words.on
        tab = ttk.Frame(self.tabs)
        self.words.tab(self.tabs, tab, "루틴 · 스캔")
        whose = ttk.Frame(tab)
        whose.pack(fill="x", padx=6, pady=4)
        on(ttk.Label(whose), "작업 설정").pack(side="left")
        for shared, text in ((False, "계정마다 따로"), (True, "모든 계정이 같이")):
            on(
                ttk.Radiobutton(whose, value=shared, variable=self.shared, command=self._share),
                text,
            ).pack(side="left", padx=(8, 0))
        on(
            ttk.Label(whose, foreground=MUTED),
            "켬/끔, 시간표, 세부 설정이 해당됩니다."
            " 계정 정보와 한 번 예약은 늘 계정마다 따로입니다.",
        ).pack(side="left", padx=12)
        self.jobs = Table(tab, self._wide(COLUMNS))
        self.table = self.jobs.tree
        self.table.column("on", anchor="center")
        self.table.column("last", stretch=True)
        self.table.bind("<<TreeviewSelect>>", lambda _: self._show_job())
        self.table.bind("<ButtonRelease-1>", self._clicked)
        self.table.bind("<space>", lambda _: self._toggle())

        box = on(ttk.LabelFrame(tab), "선택한 항목")
        box.pack(fill="x", pady=(8, 0))
        box.columnconfigure(9, weight=1)
        # Two lines are kept free, or the table would jump with every choice.
        self.about = on(
            tk.Label(box, height=2, justify="left", anchor="nw", wraplength=self._px(1180)),
            NO_JOB,
        )
        self.about.grid(row=0, column=0, columnspan=10, sticky="w", padx=6, pady=(4, 2))
        on(ttk.Label(box), "시간표").grid(row=1, column=0, sticky="w", padx=6)
        self.radios: list[ttk.Radiobutton] = []
        for i, (kind, text) in enumerate(KINDS):
            radio = on(ttk.Radiobutton(box, value=kind, variable=self.kind), text)
            radio.grid(row=1, column=1 + 2 * i, sticky="w")
            self.radios.append(radio)
        ttk.Entry(box, textvariable=self.every, width=6).grid(row=1, column=4, padx=(0, 10))
        ttk.Entry(box, textvariable=self.at, width=18).grid(row=1, column=6)
        self._button(box, "설정 저장", self._save_job).grid(row=1, column=7, padx=6)
        self.details = ttk.Frame(box)
        self.details.grid(row=4, column=0, columnspan=10, sticky="w", padx=6, pady=(0, 4))
        self.options: dict[str, tk.StringVar] = {}
        on(ttk.Label(box), "한 번 예약").grid(row=2, column=0, sticky="w", padx=6, pady=4)
        ttk.Entry(box, textvariable=self.once, width=16).grid(
            row=2, column=1, columnspan=3, sticky="w"
        )
        self._button(box, "예약 추가", self._book).grid(row=2, column=4, sticky="w")
        self._button(box, "예약 모두 취소", self._unbook).grid(
            row=2, column=5, columnspan=2, sticky="w"
        )
        self.fix = self._button(box, "실패 해제", self._mend)
        self.fix.grid(row=2, column=7)
        self.go = self._button(box, "지금 실행", self._run_now)
        self.go.grid(row=1, column=8, rowspan=2, sticky="ns", padx=10)
        on(
            ttk.Label(box, foreground=MUTED, wraplength=self._px(1180), justify="left"),
            "시각은 이 PC의 시간이고, 여러 개면 쉼표로 나눕니다. 예: 09:30, 21:10."
            " 루틴은 정한 시각부터 1시간 동안 할 일을 합니다."
            " 한 번 예약은 21:10 또는 12-25 21:10처럼 적고, 꺼진 항목도 그때는 합니다.",
        ).grid(row=3, column=0, columnspan=10, sticky="w", padx=6, pady=(0, 4))

    def _build_account(self) -> None:
        on = self.words.on
        tab = ttk.Frame(self.tabs)
        self.words.tab(self.tabs, tab, "계정 정보")
        self.account_tab = tab
        self.fields: dict[str, tk.StringVar] = {}
        self.read: dict[str, ttk.Label] = {}
        for i, text in enumerate(("항목", "사용할 값", "스캔으로 읽은 값", "쓰는 곳")):
            on(ttk.Label(tab, foreground=MUTED), text).grid(
                row=0, column=i, sticky="w", padx=8, pady=6
            )
        for row, (key, label, use) in enumerate(ACCOUNT, 1):
            number = key.removeprefix("level")
            self.fields[key] = tk.StringVar()
            on(ttk.Label(tab), label, n=number).grid(row=row, column=0, sticky="w", padx=8, pady=3)
            ttk.Entry(tab, textvariable=self.fields[key], width=24).grid(row=row, column=1, padx=8)
            self.read[key] = ttk.Label(tab, width=26)
            self.read[key].grid(row=row, column=2, sticky="w", padx=8)
            on(ttk.Label(tab, foreground=MUTED), use).grid(row=row, column=3, sticky="w", padx=8)
        buttons = ttk.Frame(tab)
        buttons.grid(row=len(ACCOUNT) + 1, column=0, columnspan=4, sticky="w", padx=8, pady=8)
        self._button(buttons, "읽은 값 채우기", self._fill).pack(side="left")
        self._button(buttons, "저장", self._save_account).pack(side="left", padx=8)
        self._button(buttons, "되돌리기", self._load_form).pack(side="left")
        self.report = ttk.Label(tab, justify="left", wraplength=self._px(1180))
        self.report.grid(row=len(ACCOUNT) + 2, column=0, columnspan=4, sticky="w", padx=8)

    def _wide(self, columns: tuple[tuple[str, str, int], ...]) -> list[tuple[str, str, int]]:
        return [(key, text, self._px(width)) for key, text, width in columns]

    def _build_queue(self) -> None:
        tab = ttk.PanedWindow(self.tabs, orient="vertical")
        self.words.tab(self.tabs, tab, "작업 현황")
        coming = self.words.on(ttk.LabelFrame(tab), "실행 중 · 대기 · 예정")
        tab.add(coming, weight=1)
        bar = ttk.Frame(coming)
        bar.pack(side="bottom", fill="x", padx=6, pady=4)
        self._button(bar, "선택한 작업 빼기", self._drop).pack(side="left")
        self.words.on(
            ttk.Label(bar, foreground=MUTED),
            "이번 차례만 건너뜁니다. 계속 안 하려면 '루틴 · 스캔' 탭에서 끄세요.",
        ).pack(side="left", padx=8)
        self.dropped = ttk.Label(bar)
        self.dropped.pack(side="left", padx=8)
        self.queue = Table(coming, self._wide(QUEUE), height=8)
        self.queue.tree.bind("<Delete>", lambda _: self._drop())
        done = self.words.on(
            ttk.LabelFrame(tab), "끝난 작업 (최신이 위, 같은 결과가 이어지면 한 줄)"
        )
        tab.add(done, weight=1)
        self.done = Table(done, self._wide(DONE), height=8)
        self.done.tree.column("times", anchor="center")

    def _build_log(self) -> None:
        tab = ttk.Frame(self.tabs)
        self.words.tab(self.tabs, tab, "직접 실행한 기록")
        self.words.on(
            ttk.Label(tab, foreground=MUTED),
            "이 프로그램에서 시작한 실행의 출력입니다."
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
            self.banner.configure(
                text=t("설정 파일을 읽지 못해 자동화가 멈춰 있습니다: {why}", why=exc)
            )
            return
        self.paused.set(self.settings.paused)
        self.background.set(self.auto_task is not False and self.settings.background)
        self.shared.set(self.settings.shared is not None)
        self.allowed.set(self.profile.allowed)
        here = next((w for w in self.shown if w.key == self.key), None)
        self.state.configure(
            text="" if here is None else t("실행 중") if here.running else t("꺼짐")
        )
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
                    (t(line.state), line.label, line.when, line.about),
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
            t(row.job.label),
            t(row.job.about),
            row.timetable,
            t("실행 중") if busy else row.upcoming,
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
            return t("전체 일시 정지 중: 예약과 지금 실행도 하지 않습니다.")
        if self.key and not self.profile.account.uid:
            return t("아직 모르는 계정입니다. 계정 스캔과 저장을 해야 루틴이 돕니다.")
        if self.key and not self.profile.allowed:
            return t("이 창에서는 자동화가 허용되지 않았습니다.")
        if here is not None and not here.running:
            return t("BlueStacks 창이 꺼져 있어, 대기 중인 작업은 창을 열어야 시작합니다.")
        if self.auto_task is False:
            return t(
                "이 PC에는 Windows 작업이 없어, 이 프로그램이 켜져 있는 동안만 자동으로 돕니다."
            )
        if not self.settings.background:
            return t("이 프로그램이 켜져 있는 동안만 자동으로 돕니다.")
        return ""

    def _show_job(self) -> None:
        job = self._job()
        if job is None:
            self._show_no_job()
            return
        rule = self.profile.rule(job.name)
        kind = "at" if rule.at else "every" if rule.every is not None else "auto"
        self.kind.set(kind)
        self.every.set(str(rule.every or job.every or ""))
        self.at.set(", ".join(rule.at))
        ready = "disabled" if job.switch_only else "normal"
        self.go.configure(state=ready)
        for radio in self.radios:
            radio.configure(state=ready)
        self._describe(job)
        self._show_options(job, rule)

    def _show_no_job(self) -> None:
        """Nothing is left of the last one: it may have been another account's."""
        self.kind.set("auto")
        self.every.set("")
        self.at.set("")
        self.about.configure(text=t(NO_JOB))
        for old in self.details.winfo_children():
            old.destroy()
        self.options = {}
        self.details.configure(height=1)

    def _describe(self, job: Job) -> None:
        needs = model.named((*job.needs, *job.uses))
        self.about.configure(
            text=f"{t(job.label)}: {t(job.about)}"
            + (t(" (쓰는 정보: {needs})", needs=needs) if needs else "")
        )

    def _show_options(self, job: Job, rule: Rule) -> None:
        for old in self.details.winfo_children():
            old.destroy()
        self.options = {
            o.key: tk.StringVar(value=str(profiles.option(job.name, rule, o.key)))
            for o in job.options
        }
        for row, option in enumerate(job.options):
            ttk.Label(self.details, text=t(option.label)).grid(
                row=row, column=0, sticky="w", pady=2
            )
            ttk.Entry(self.details, textvariable=self.options[option.key], width=6).grid(
                row=row, column=1, padx=8
            )
            ttk.Label(
                self.details,
                foreground=MUTED,
                text=t("{about} (기본 {default})", about=t(option.about), default=option.default),
            ).grid(row=row, column=2, sticky="w")
        # An emptied frame keeps its height unless it is told to give it up.
        if not job.options:
            self.details.configure(height=1)

    # -- windows and switches --------------------------------------------------------

    def _chosen(self) -> None:
        job, self.form_for = self._job(), None
        self.table.delete(*self.table.get_children())
        self._show()
        # The same job stays chosen, now with this window's settings.
        if job is not None and self.table.exists(job.name):
            self.table.selection_set(job.name)
            self.table.see(job.name)
        self._show_job()

    def _open_window(self) -> None:
        here = next((w for w in self.shown if w.key == self.key), None)
        if here is not None and here.running:
            self._say(t("이미 열려 있습니다."))
        elif here is None or not model.open_window(here.title):
            messagebox.showwarning(t(TITLE), t("이 PC에서 그 이름의 BlueStacks를 찾지 못했습니다."))

    def _change(self, edit: Callable[[Settings], Settings]) -> bool:
        try:
            self.settings = model.change(self.folder, edit)
        except (InputError, profiles.ProfileError, OSError) as exc:
            messagebox.showwarning(t(TITLE), str(exc))
            self._show()
            return False
        self._show()
        return True

    def _pause(self) -> None:
        paused = self.paused.get()
        self._change(lambda s: replace(s, paused=paused))

    def _share(self) -> None:
        shared, window = self.shared.get(), self.key
        if shared == (self.settings.shared is not None):
            return
        if shared and (
            not window
            or not messagebox.askokcancel(
                t(TITLE),
                t(
                    "{window!r} 창의 켬/끔, 시간표, 세부 설정을 이 PC의 모든 창에 씁니다. "
                    "스캔도 들어갑니다.\n"
                    "창마다 정해 둔 것은 그대로 보관하고, '계정마다 따로'를 고르면 다시 씁니다.",
                    window=self.window.get(),
                ),
            )
        ):
            self.shared.set(False)
            return
        try:
            self.settings = model.share(self.folder, window, shared)
        except (profiles.ProfileError, OSError, sqlite3.Error) as exc:
            messagebox.showwarning(t(TITLE), str(exc))
        self._show()
        self._show_job()

    def _background(self) -> None:
        wanted = self.background.get()
        if not wanted or self.auto_task is not False:
            self._change(lambda s: replace(s, background=wanted))
            return
        self.background.set(False)
        if not messagebox.askokcancel(
            t(TITLE),
            t(
                "Windows에 2분마다 도는 예약 작업을 만듭니다. 관리자 승인 창이 뜹니다.\n"
                "그 뒤로는 이 프로그램을 닫아도 자동화가 계속 돕니다."
            ),
        ):
            return

        def done(ok: bool) -> None:
            self._ask_task()
            if ok and self.auto_task:
                self._change(lambda s: replace(s, background=True))
                return
            self._show()
            messagebox.showwarning(
                t(TITLE),
                t("예약 작업을 만들지 못했습니다. '직접 실행한 기록'에서 이유를 확인하세요."),
            )

        argv = model.register_task(model.COLLECTOR_DIR, self.scan_task)
        self._start("task", "예약 작업 만들기", argv, done, "관리자 승인을 기다립니다.")

    def _allow(self) -> None:
        window, allowed = self.key, self.allowed.get()
        if not window:
            self.allowed.set(False)
            return
        cautions = model.cautions(self.settings, window, instances.installed()) if allowed else []
        if allowed and (cautions or window not in instances.COLLECTOR_WINDOWS):
            question = t(
                "{window!r} 창의 계정을 자동으로 조작합니다.\n"
                "자동화는 게임 규정에 걸려 계정이 제재될 수 있습니다. 켤까요?",
                window=self.window.get(),
            )
            if not messagebox.askyesno(t(TITLE), "\n\n".join([*cautions, question])):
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
            messagebox.showinfo(t(TITLE), t("먼저 표에서 항목을 고르세요."))
            return
        text = self.every.get() if kind == "every" else self.at.get()
        typed = {key: field.get() for key, field in self.options.items()}
        if self._rule(
            lambda rule: model.set_options(model.set_timetable(rule, kind, text), job, typed)
        ):
            shared = self.settings.shared is not None
            for window in {self.key, *(profiles.windows_to_run(self.settings) if shared else ())}:
                model.look_again(self.folder, window, job)
            self._say(t("{job}: 설정을 저장했습니다.", job=t(job.label)))
            self._show()
            self._show_job()

    def _book(self) -> None:
        job = self._job()
        if job is None:
            return
        if job.switch_only:
            messagebox.showinfo(t(TITLE), t("이 항목은 켜고 끄기만 할 수 있습니다."))
            return
        text = self.once.get()

        def booked(rule: Rule) -> Rule:
            at = model.booking(text, datetime.now())
            return replace(rule, once=tuple(sorted({*rule.once, at})))

        if self._rule(booked):
            self.once.set("")

    def _unbook(self) -> None:
        self._rule(lambda rule: replace(rule, once=()))

    def _drop(self) -> None:
        """Take the chosen line out of the queue, for this turn."""
        chosen, window = self.queue.tree.selection(), self.key
        if not chosen or not window:
            return
        try:
            said = model.drop(
                self.folder,
                window,
                chosen[0],
                datetime.now(),
                self.asked[1] if self.asked[0] == window else (),
                tasks=self.scan_task is not False,
                slots=self.slots,
            )
        except InputError as exc:
            messagebox.showinfo(t(TITLE), str(exc))
            return
        except (profiles.ProfileError, OSError, sqlite3.Error) as exc:
            messagebox.showwarning(t(TITLE), str(exc))
            return
        self.asked = (
            self.asked[0],
            [r for r in self.asked[1] if chosen[0] != f"web:{r.server}"],
        )
        self.dropped.configure(text=said)
        self._say(said)
        self._show()

    def _mend(self) -> None:
        job = self._job()
        if job is not None:
            model.mend(self.folder, self.key, job)
            self._say(t("{job}: 실패 기록을 지우고 다시 켰습니다.", job=t(job.label)))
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
            self.report.configure(text=t("아직 스캔하지 않았습니다."))
            return
        self.read["uid"].configure(text=f"{found.uid} ({found.name})")
        self.read["server"].configure(text=str(found.server))
        self.read["energy_seconds"].configure(
            text=f"{found.energy_seconds:g}" if found.energy_seconds else t("못 읽음")
        )
        self.read["pet_rest_hours"].configure(text=t("직접 입력"))
        self.read["radar_store"].configure(
            text=t("직접 입력 (레이더 {level}레벨)", level=found.radar_level)
            if found.radar_level
            else t("직접 입력")
        )
        squads = dict(found.squads)
        for number in model.SQUAD_NUMBERS:
            level = squads.get(number)
            text = t("영웅 5명이 아님") if number not in squads else t("직접 입력")
            self.read[f"level{number}"].configure(text=str(level) if level else text)
        read_at = datetime.fromisoformat(found.read_at).astimezone()
        read = " · ".join(f"{t(name)}: {model.noted(value)}" for name, value in found.notes)
        self.report.configure(text=t("{at:%m/%d %H:%M} 로그인 기준", at=read_at) + f"\n{read}")

    def _fill(self) -> None:
        found = account_scan.read(self.folder, self.key)
        if found is None:
            messagebox.showinfo(t(TITLE), t("먼저 계정 스캔을 하세요."))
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
            self._say(t("계정 정보를 저장했습니다."))

    def _scan_account(self) -> None:
        window = self.key
        if not window:
            return
        restart = not self.profile.account.uid
        if not restart:
            restart = messagebox.askyesno(
                t(TITLE),
                t("게임을 다시 시작해서 새로 읽을까요?\n'아니오'면 마지막 로그인에서 읽습니다."),
            )
        elif not messagebox.askokcancel(
            t(TITLE),
            t(
                "이 창의 게임을 한 번 다시 시작해서 어느 계정인지 읽습니다.\n"
                "캡처가 켜져 있어야 하고, 몇 분 걸립니다."
            ),
        ):
            return
        if window not in instances.COLLECTOR_WINDOWS and not self._change(
            lambda s: profiles.put(s, s.profile(window))
        ):
            return

        def done(ok: bool) -> None:
            if ok and self.key == window:
                self._show_found()
                self.tabs.select(self.account_tab)  # type: ignore[no-untyped-call]
                messagebox.showinfo(
                    t(TITLE),
                    t("읽었습니다. 계정 이름을 확인하고 '읽은 값 채우기', '저장'을 누르세요."),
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
            messagebox.showwarning(t(TITLE), t("전체 일시 정지를 먼저 푸세요."))
        elif not self.profile.allowed:
            messagebox.showwarning(t(TITLE), t("이 창의 자동화를 먼저 허용하세요."))
        elif lacks := missing(job, self.profile.account):
            needs = model.named(lacks)
            messagebox.showwarning(
                t(TITLE), t("계정 정보에 {needs}을(를) 먼저 적으세요.", needs=needs)
            )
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
        """`label` and `note` in Korean, as everywhere they are kept."""
        if key in self.running:
            self._say(t("{job}: 이미 실행 중입니다.", job=t(label)))
            return
        try:
            process = model.start(argv)
        except OSError as exc:
            messagebox.showerror(t(TITLE), str(exc))
            return
        self.running[key] = Running(label, process, done)
        self._say(t("{job}: 시작했습니다. {note}", job=t(label), note=t(note)))
        threading.Thread(target=self._read, args=(key, process), daemon=True).start()
        self._show()

    def _read(self, key: str, process: subprocess.Popen[str]) -> None:
        assert process.stdout is not None
        for line in process.stdout:
            self.events.put((key, line.rstrip()))
        self.events.put((key, process.wait()))

    def _poll(self) -> None:
        # What raises is reported by Tk; it must not end the polling for good.
        try:
            while not self.found_windows.empty():
                self._windows_came(self.found_windows.get())
            while not self.events.empty():
                self._heard(*self.events.get())
        finally:
            self.root.after(POLL_MS, self._poll)

    def _heard(self, key: str, what: str | int) -> None:
        """A line of a run's output, or the code it ended with."""
        if isinstance(what, str):
            self._say(f"  {t(self.running[key].label)}: {what}")
            return
        ended = self.running.pop(key)
        said = "{job}: 끝났습니다." if what == 0 else "{job}: 실패했습니다."
        self._say(t(said, job=t(ended.label)))
        self._show()
        if ended.done is not None:
            ended.done(what == 0)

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
