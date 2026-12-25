"""The collection tab: start collection and see whether it is working.

The layout follows the order things fail in: the emulator has to be up
before the game, the game before capture means anything, and capture before
the journal grows. Each row shows what IS, not what was asked for.
"""

from __future__ import annotations

import os
import queue
import threading
import tkinter as tk
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tkinter import filedialog, messagebox, scrolledtext, ttk
from typing import Any

from dw_collector.console import find, logs, session, state
from dw_collector.control.lang import TITLE, t
from dw_collector.control.words import Words
from dw_collector.storage.journal import Journal, PruneReport

REFRESH_MS = 3000
POLL_MS = 200
LOG_TAIL_BYTES = 8192

GOOD = "#1a7f37"
BAD = "#b3261e"
IDLE = "#6b6b6b"


#: What a row says until it has been read.
UNREAD = "…"

ACTIONS = {
    "start": "BlueStacks 시작",
    "game": "Dark War 시작",
    "collect": "수집 시작",
    "stop": "수집 중지",
    "web": "대시보드 열기",
    "docker": "Docker 시작 (로컬 스택)",
    "prune": "저널 정리…",
}
#: The rows of the status tab that have a Korean name; the others are names.
ROWS = {
    "Config": "설정 파일",
    "Journal": "저널",
    "Last observation": "마지막 관측",
    "Outbox": "업로드 대기열",
    "Capture files": "캡처 파일",
    "Latency": "지연",
}
#: What Task Scheduler answers.
TASK_STATUS = {
    "Running": "실행 중",
    "Ready": "대기 (안 돌고 있음)",
    "Disabled": "사용 안 함",
    "Missing": "등록 안 됨",
    "Unknown": "알 수 없음",
}


class Collection:
    def __init__(
        self, root: tk.Tk, parent: tk.Misc, words: Words, env_file: Path | None = None
    ) -> None:
        self.root = root
        self.parent = parent
        self.words = words
        self.env_file = env_file
        self.messages: queue.Queue[str] = queue.Queue()
        #: What a thread wants done to the widgets, which are only this one's.
        self.calls: queue.Queue[Callable[[], object]] = queue.Queue()
        self.journal_path = Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db"))
        self.capture_dir = Path(os.environ.get("DW_CAPTURE_DIR", r"C:\DW_data\live"))
        self.session: session.Session | None = None
        # The refresh in flight, if any — see _spawn_refresh.
        self._refreshing: threading.Thread | None = None

        self._build_actions(parent)
        self.tails = logs.tails()
        self._build_tabs(parent)
        # Coming to the tab should not mean three seconds of old answers.
        parent.bind("<Map>", lambda _: self._look())
        self._tick()
        self._poll()

    def again(self) -> None:
        """The status rows are sentences made of readings: read them again."""
        self._look()

    # --- layout ---------------------------------------------------------

    def _build_actions(self, root: tk.Misc) -> None:
        frame = self.words.on(ttk.LabelFrame(root), "동작")
        frame.pack(fill="x", padx=10, pady=(10, 6))

        commands = {
            "start": self._start_emulator,
            "game": self._start_game,
            "collect": self._start_tasks,
            "stop": self._stop_tasks,
            "web": self._open_dashboard,
            "docker": self._start_docker,
            "prune": self._prune_journal,
        }
        self.buttons: dict[str, ttk.Button] = {}
        for index, (key, label) in enumerate(ACTIONS.items()):
            button = self.words.on(ttk.Button(frame, command=commands[key], width=26), label)
            button.grid(row=index // 3, column=index % 3, padx=5, pady=5)
            self.buttons[key] = button
        # Next to its button, because the window is the retention policy's
        # only other reader: the CLI default is 30, this box remembers that
        # the operator runs it at 14.
        keep = ttk.Frame(frame)
        keep.grid(row=2, column=1, padx=5, pady=5, sticky="w")
        self.words.on(ttk.Label(keep), "남길 날수").grid(row=0, column=0, padx=(0, 4))
        self.prune_days = ttk.Entry(keep, width=5)
        self.prune_days.insert(0, "14")
        self.prune_days.grid(row=0, column=1)

    def _build_tabs(self, root: tk.Misc) -> None:
        """Tabs instead of three console windows.

        The three processes stay as scheduled tasks — owning them here would
        stop collection every time this window is closed, which is the
        opposite of what a 24-hour collector needs. They write to log files
        with their windows hidden, and these tabs follow those files.
        """
        notebook = ttk.Notebook(root)
        notebook.pack(fill="both", expand=True, padx=10, pady=6)

        status_tab = ttk.Frame(notebook)
        self.words.tab(notebook, status_tab, "상태")
        self._build_status(status_tab)

        session_tab = ttk.Frame(notebook)
        self.words.tab(notebook, session_tab, "세션")
        self._build_session(session_tab)

        find_tab = ttk.Frame(notebook)
        self.words.tab(notebook, find_tab, "찾기")
        self._build_find(find_tab)

        self.log_views: dict[str, scrolledtext.ScrolledText] = {}
        for name in self.tails:
            tab = ttk.Frame(notebook)
            notebook.add(tab, text=name)
            view = scrolledtext.ScrolledText(tab, wrap="none", height=20)
            view.pack(fill="both", expand=True)
            self.log_views[name] = view

        message_tab = ttk.Frame(notebook)
        self.words.tab(notebook, message_tab, "활동")
        self.log = scrolledtext.ScrolledText(message_tab, wrap="none", height=20)
        self.log.pack(fill="both", expand=True)

    def _build_session(self, root: tk.Misc) -> None:
        """A stretch of play, and a receipt for it.

        Capture does not start here — it is already running, and a Start that
        implied otherwise would misdescribe the machine. What this marks is a
        boundary, so "I opened six profiles" becomes a number, and Stop spends
        the ~30s pipeline delay on purpose instead of leaving it to be
        wondered about.
        """
        bar = ttk.Frame(root)
        bar.pack(fill="x", padx=10, pady=(8, 4))
        self.session_start = self.words.on(
            ttk.Button(bar, command=self._session_start), "세션 시작"
        )
        self.session_start.grid(row=0, column=0, padx=(0, 6))
        self.session_stop = self.words.on(
            ttk.Button(bar, command=self._session_stop), "끝내고 올리기"
        )
        self.session_stop.grid(row=0, column=1)
        self.session_stop.state(["disabled"])
        self.session_label = self.words.on(tk.Label(bar, anchor="w", fg=IDLE), "세션 없음")
        self.session_label.grid(row=0, column=2, padx=10, sticky="w")

        self.words.on(
            ttk.Label(root, justify="left"),
            "수집은 세션과 상관없이 돕니다. 세션은 열려 있는 동안 들어온 것을 세고,\n"
            "끝낼 때 캡처 파일을 마저 읽어 업로드까지 기다립니다.\n"
            "그래서 여기 나온 숫자는 대시보드에 실제로 올라간 것입니다.",
        ).pack(anchor="w", padx=10, pady=(0, 6))

        self.session_view = scrolledtext.ScrolledText(root, wrap="none", height=16)
        self.session_view.pack(fill="both", expand=True, padx=10, pady=(0, 8))

    def _session_start(self) -> None:
        started = session.start(self.journal_path)
        if started is None:
            self._append(t("오류: 저널이 없습니다: {path}", path=self.journal_path))
            return
        self.session = started
        self.session_start.state(["disabled"])
        self.session_stop.state(["!disabled"])
        self.session_view.delete("1.0", "end")
        self._append(t("세션을 시작했습니다"))

    def _session_stop(self) -> None:
        current = self.session
        if current is None:
            return
        self.session_stop.state(["disabled"])
        self._tell(self.session_label, IDLE, "마무리하는 중…")

        def work() -> str:
            try:
                report = session.finish(
                    current,
                    capture_dir=self.capture_dir,
                    collector_dir=Path(__file__).resolve().parents[3],
                    progress=lambda message: self.messages.put(message),
                )
            except Exception:
                # The session is still open: let it be stopped once more.
                self.calls.put(lambda: self.session_stop.state(["!disabled"]))
                raise
            lines = [
                t("세션 {n:.1f}분", n=current.elapsed / 60),
                t(
                    "  관측 {n:,}개, 명령 {commands}종",
                    n=report.observations,
                    commands=len(report.commands),
                ),
                t("  끝낼 때 읽은 캡처 파일 {n}개", n=report.files_ingested),
                t(
                    "  업로드: 대기 {pending:,} · 보냄 {sent:,}",
                    pending=report.outbox_pending,
                    sent=report.sent,
                ),
                "",
            ]
            lines += [f"  {command:34} {n:5}" for command, n in report.commands.items()]
            lines += [""] + [f"  ! {note}" for note in report.notes]
            receipt = "\n".join(lines)
            self.calls.put(lambda: self._session_done(report.delivered, receipt))
            return t("세션을 마쳤습니다")

        self._spawn(work)

    def _session_done(self, delivered: bool, receipt: str) -> None:
        self.session = None
        self.session_start.state(["!disabled"])
        if delivered:
            self._tell(self.session_label, GOOD, "모두 올라감")
        else:
            self._tell(self.session_label, BAD, "대기 중, 아직 클라우드에 없음")
        self.session_view.delete("1.0", "end")
        self.session_view.insert("end", receipt + "\n")

    def _refresh_session(self) -> None:
        """Live counts while a session is open.

        Cheap: one grouped count over rows newer than a rowid. It runs on the
        UI thread with the rest of the tick because a read-only SQLite query
        against a local file is not what would make this window stutter.
        """
        current = self.session
        if current is None:
            return
        rows = session.counts(current)
        total = sum(rows.values())
        self._tell(
            self.session_label,
            GOOD if total else IDLE,
            "세션 {n:.1f}분째 · 관측 {total:,}개",
            n=current.elapsed / 60,
            total=total,
        )
        self.session_view.delete("1.0", "end")
        if not rows:
            # Not an error. Between ring rotations nothing arrives however
            # long you look, which is the delay the Stop button exists to end.
            self.session_view.insert(
                "end", t("아직 들어온 것이 없습니다 (캡처 파일은 60초마다 닫힙니다)") + "\n"
            )
            return
        self.session_view.insert(
            "end", "\n".join(f"  {command:34} {n:5}" for command, n in rows.items()) + "\n"
        )

    def _build_find(self, root: tk.Misc) -> None:
        """Where was this player, in this capture file.

        Here rather than on the dashboard for two reasons that both matter. A
        raw PCAP carries the capturing account's uid and session signature, so
        an upload box would put a live credential in cloud storage. And a
        browser cannot decode a pcapng at all — the file would travel to the
        cloud and back to reach a decoder that is already on this machine.
        """
        bar = ttk.Frame(root)
        bar.pack(fill="x", padx=10, pady=(8, 4))
        self.words.on(ttk.Button(bar, command=self._find_pick), "캡처 파일 선택…").grid(
            row=0, column=0
        )
        self.find_file = self.words.on(tk.Label(bar, anchor="w", fg=IDLE), "선택한 파일 없음")
        self.find_file.grid(row=0, column=1, padx=10, sticky="w")

        entry_row = ttk.Frame(root)
        entry_row.pack(fill="x", padx=10, pady=(0, 4))
        self.words.on(ttk.Label(entry_row), "UID 또는 이름").grid(row=0, column=0)
        self.find_entry = ttk.Entry(entry_row, width=28)
        self.find_entry.grid(row=0, column=1, padx=6)
        self.find_entry.bind("<Return>", lambda _event: self._find_run())
        self.find_button = self.words.on(ttk.Button(entry_row, command=self._find_run), "찾기")
        self.find_button.grid(row=0, column=2)

        self.words.on(
            ttk.Label(root, justify="left"),
            "UID는 바뀌지 않는 16자리 숫자라 가장 확실합니다. 이름에는 이모지나 비슷하게\n"
            "생긴 글자가 섞여 붙여넣기가 잘 안 될 수 있습니다.\n"
            "여기서 찾은 것은 저널에 쓰지 않습니다.",
        ).pack(anchor="w", padx=10, pady=(0, 6))

        self.find_view = scrolledtext.ScrolledText(root, wrap="word", height=16)
        self.find_view.pack(fill="both", expand=True, padx=10, pady=(0, 8))
        self.find_path: Path | None = None

    def _find_pick(self) -> None:
        chosen = filedialog.askopenfilename(
            title=t("찾아볼 캡처 파일"),
            filetypes=[(t("캡처 파일"), "*.pcapng *.pcap"), (t("모든 파일"), "*.*")],
        )
        if not chosen:
            return
        self.find_path = Path(chosen)
        self._tell(self.find_file, GOOD, "{name}", name=self.find_path.name)

    def _find_run(self) -> None:
        needle = self.find_entry.get().strip()
        path = self.find_path
        if path is None:
            self._find_say(t("먼저 캡처 파일을 고르세요."))
            return
        if not needle:
            self._find_say(t("UID나 이름의 일부를 적으세요."))
            return
        self.find_button.state(["disabled"])
        self._find_say(t("{name} 읽는 중…", name=path.name))

        def work() -> str:
            try:
                scan = find.search(path, needle)
            except Exception:
                # _spawn prints the failure; the button must not stay dead.
                self.calls.put(lambda: self.find_button.state(["!disabled"]))
                raise
            self.calls.put(lambda: self._find_done(scan, needle))
            return t("{name}에서 찾기를 마쳤습니다", name=path.name)

        self._spawn(work)

    def _find_done(self, scan: find.Scan, needle: str) -> None:
        self.find_button.state(["!disabled"])
        covers = t("타일이 하나도 없음") if scan.covered is None else scan.covers
        lines = [t("이 캡처의 타일 {n}개, 범위: {covers}.", n=scan.tiles, covers=covers), ""]
        if scan.matches:
            for hit in scan.matches:
                level = f" - HQ {hit.hq_level}" if hit.hq_level is not None else ""
                lines.append(
                    t(
                        "  {name}  위치 {x}, {y}  서버 {server}",
                        name=hit.name or t("이름 없음"),
                        x=hit.x,
                        y=hit.y,
                        server=hit.server_id,
                    )
                    + level
                )
                lines.append(f"    uid {hit.game_uid}")
        else:
            # NOT FOUND IS TWO DIFFERENT ANSWERS and the box says which. A
            # capture that never passed over the ground cannot report who is
            # standing on it, and silence there reads as "they moved" when it
            # only means "we did not look".
            lines.append(t("  이 캡처에는 {needle!r}에 맞는 것이 없습니다.", needle=needle))
            lines.append("")
            lines.append(
                t(
                    "  이 캡처는 위에 적힌 범위만 읽었습니다. 찾는 기지가 그 밖에 있었다면\n"
                    "  있는지 없는지 알 수 없습니다. 그 땅을 지나가며 다시 캡처하세요."
                )
            )
        self._find_say("\n".join(lines))

    def _find_say(self, text: str) -> None:
        self.find_view.delete("1.0", "end")
        self.find_view.insert("end", text + "\n")

    def _build_status(self, root: tk.Misc) -> None:
        frame = self.words.on(ttk.LabelFrame(root), "상태")
        frame.pack(fill="x", padx=10, pady=6)
        self.status_labels: dict[str, tk.Label] = {}
        rows = [
            "BlueStacks",
            "Dark War",
            *state.TASKS,
            *ROWS,
        ]
        for index, name in enumerate(rows):
            self.words.on(ttk.Label(frame, width=18), ROWS.get(name, name)).grid(
                row=index, column=0, sticky="w", padx=6
            )
            value = tk.Label(frame, text=UNREAD, anchor="w", fg=IDLE)
            value.grid(row=index, column=1, sticky="w")
            self.status_labels[name] = value

    # --- actions --------------------------------------------------------

    def _spawn(self, work: object) -> None:
        """Run on a thread so a slow adb call cannot freeze the window —
        a console that hangs while you are trying to see why something
        hung is worse than none."""

        def run() -> None:
            try:
                self.messages.put(str(work()))  # type: ignore[operator]
            # Broad on purpose: this is the window you open when something
            # is already wrong, so it shows the failure rather than dying.
            except Exception as exc:
                self.messages.put(t("오류: {kind}: {why}", kind=type(exc).__name__, why=exc))

        threading.Thread(target=run, daemon=True).start()

    def _start_emulator(self) -> None:
        self._spawn(state.start_emulator)

    def _start_game(self) -> None:
        self._spawn(state.start_game)

    def _start_tasks(self) -> None:
        self._spawn(
            lambda: t("시작: {tasks}", tasks=", ".join(state.TASKS)) + f"  {state.start_tasks()}"
        )

    def _stop_tasks(self) -> None:
        self._spawn(
            lambda: t("중지: {tasks}", tasks=", ".join(state.TASKS)) + f"  {state.stop_tasks()}"
        )

    def _start_docker(self) -> None:
        self._spawn(state.start_docker)

    def _open_dashboard(self) -> None:
        self._spawn(state.open_dashboard)

    # --- prune ------------------------------------------------------------

    def _prune_journal(self) -> None:
        """Count first, then ask, then delete — the CLI's shape, with the
        counting on a thread so the window stays alive while a big journal
        is scanned. The 48 GB journal that motivated this took ten minutes
        just to count.
        """
        try:
            days = int(self.prune_days.get().strip())
        except ValueError:
            self._append(t("저널 정리: 남길 날수는 숫자로 적으세요"))
            return
        if days < 1:
            self._append(t("저널 정리: 적어도 하루는 남겨야 합니다"))
            return
        self.buttons["prune"].state(["disabled"])
        cutoff = datetime.now(tz=UTC) - timedelta(days=days)

        def count_work() -> str:
            try:
                # init_db so a journal predating an index gets it built here,
                # under a progress line, rather than as a silent stall later.
                self.messages.put(
                    t("저널 정리: 저널을 읽는 중 (처음에는 인덱스를 만드느라 오래 걸릴 수 있음)")
                )
                journal = Journal(self.journal_path)
                journal.init_db()
                try:
                    report = journal.prune(older_than=cutoff)
                finally:
                    journal.close()
            except Exception:
                # _spawn prints the failure; the button must not stay dead.
                self.calls.put(lambda: self.buttons["prune"].state(["!disabled"]))
                raise
            self.calls.put(lambda: self._prune_confirm(cutoff, days, report))
            return t(
                "저널 정리로 지울 것: 관측 {observations:,}개, 행 {rows:,}개,"
                " 보낸 업로드 {sent:,}개",
                observations=report.observations,
                rows=report.normalized_rows,
                sent=report.delivered_outbox,
            )

        self._spawn(count_work)

    def _prune_confirm(self, cutoff: datetime, days: int, report: PruneReport) -> None:
        held = (
            "\n\n"
            + t(
                "오래된 관측 {n:,}개는 남깁니다. 그 행이 아직 클라우드에 올라가지 않았습니다."
                " 숫자가 이상하면 먼저 업로드를 확인하세요.",
                n=report.held_back,
            )
            if report.held_back
            else ""
        )
        agreed = messagebox.askyesno(
            t(TITLE),
            t(
                "{days}일보다 오래된 캡처 기록을 모두 지울까요?\n\n"
                "  관측 {observations:,}개\n"
                "  정리된 행 {rows:,}개\n"
                "  이미 보낸 업로드 {sent:,}개\n\n"
                "공간을 정리하는 동안 수집이 멈추고, 끝나면 저절로 다시 시작합니다.",
                days=days,
                observations=report.observations,
                rows=report.normalized_rows,
                sent=report.delivered_outbox,
            )
            + held,
        )
        if not agreed:
            self.buttons["prune"].state(["!disabled"])
            self._append(t("저널 정리: 취소했습니다"))
            return

        def work() -> str:
            self.messages.put(state.stop_journal_writers())
            try:
                journal = Journal(self.journal_path)
                journal.init_db()
                try:
                    self.messages.put(t("저널 정리: 지우는 중"))
                    journal.prune(older_than=cutoff, confirm=True)
                    self.messages.put(t("저널 정리: 파일을 다시 쓰는 중 (여기가 오래 걸립니다)"))
                    journal.vacuum()
                finally:
                    journal.close()
            finally:
                # Both run even when the prune failed: a journal that kept
                # its history is a nuisance, a collector that silently
                # stopped collecting is an outage — and a dead button hides
                # the retry.
                self.messages.put(state.start_journal_writers())
                self.calls.put(lambda: self.buttons["prune"].state(["!disabled"]))
            size = self.journal_path.stat().st_size / 1024**3
            return t("저널 정리: 끝났습니다. 저널은 {size:.2f} GB입니다", size=size)

        self._spawn(work)

    # --- refresh --------------------------------------------------------

    def _tell(self, label: tk.Label, colour: str, text: str, **values: Any) -> None:
        self.words.on(label, text, **values).config(fg=colour)

    def _set(self, name: str, colour: str, text: str, **values: Any) -> None:
        label = self.status_labels.get(name)
        if label is not None:
            self._tell(label, colour, text, **values)

    def _tick(self) -> None:
        # What raises is reported by Tk; it must not end the refresh for good.
        try:
            self._look()
        finally:
            self.root.after(REFRESH_MS, self._tick)

    def _poll(self) -> None:
        try:
            while not self.calls.empty():
                self.calls.get()()
            while not self.messages.empty():
                self._append(self.messages.get())
        finally:
            self.root.after(POLL_MS, self._poll)

    def _look(self) -> None:
        """Read the machine, but only for somebody who is looking.

        This window stays open all day for the automation, and adb, schtasks
        and the journal need not be asked every three seconds behind it.
        """
        if not self.parent.winfo_viewable():
            return
        self._drain_logs()
        self._refresh_session()
        self._spawn_refresh()

    def _drain_logs(self) -> None:
        """Cheap enough to do on the UI thread: a seek and a short read per
        file, and nothing at all when a file has not grown."""
        for name, tail in self.tails.items():
            fresh = tail.read_new()
            if not fresh:
                continue
            view = self.log_views[name]
            # A first look reads the whole file, and only its end is kept.
            view.insert("end", "\n".join(fresh[-logs.MAX_LINES :]) + "\n")
            # Trim, or a day of health lines makes the widget the slowest
            # thing in the window.
            if int(view.index("end-1c").split(".")[0]) > logs.MAX_LINES:
                view.delete("1.0", f"end-{logs.MAX_LINES}l")
            view.see("end")

    def _spawn_refresh(self) -> None:
        # AT MOST ONE IN FLIGHT. Each tick used to start a fresh thread
        # unconditionally, so any refresh slower than the tick — a journal
        # query against a busy disk was enough — meant the next tick piled a
        # second one on, and each stacked refresh made the disk busier and
        # every refresh slower. The console did not just feel slow on a slow
        # machine; it was what was slowing the machine. A tick that finds the
        # last refresh still running now shows the previous answer for three
        # more seconds, which is what it was doing anyway, minus the pile-up.
        if self._refreshing is not None and self._refreshing.is_alive():
            return

        def work() -> None:
            emulator = state.emulator_running()
            game = state.game_state() if emulator else "stopped"
            tasks = state.all_task_states()
            journal = state.journal_state(self.journal_path)
            files = len(list(self.capture_dir.glob("*.pcapng"))) if self.capture_dir.exists() else 0
            self.calls.put(lambda: self._apply(emulator, game, tasks, journal, files))

        self._refreshing = threading.Thread(target=work, daemon=True)
        self._refreshing.start()

    def _apply(
        self,
        emulator: bool,
        game: str,
        tasks: list[state.TaskState],
        journal: state.JournalState,
        files: int,
    ) -> None:
        self._set("BlueStacks", GOOD if emulator else BAD, "실행 중" if emulator else "멈춤")
        # "unreachable" is not "stopped". The window said stopped for as long
        # as a moved adb port lasted, while the game was up and being captured;
        # naming the third state is the fix, showing it is the point.
        self._set(
            "Dark War",
            GOOD if game == "running" else BAD,
            {"running": "실행 중", "stopped": "멈춤"}.get(game, "BlueStacks에 연결할 수 없음"),
        )
        for task in tasks:
            status = TASK_STATUS.get(task.status, task.status)
            self._set(task.name, GOOD if task.healthy else BAD, status)

        # A button that does nothing is worse than a missing one: pressing
        # "start" on a running collector looks like it did something, and the
        # only way to find out otherwise is to read the status you already
        # had. Disable by what IS running, checked every refresh.
        running = sum(1 for task in tasks if task.healthy)
        self.buttons["collect"].state(["disabled"] if running == len(tasks) else ["!disabled"])
        self.buttons["stop"].state(["disabled"] if running == 0 else ["!disabled"])
        self.buttons["start"].state(["disabled"] if emulator else ["!disabled"])
        # Offer Start only when the game is genuinely stopped. Pressing it
        # against an endpoint that cannot be reached just fails.
        self.buttons["game"].state(
            ["!disabled"] if emulator and game == "stopped" else ["disabled"]
        )

        # Which .env was read, if any. Without it DW_SQLITE_PATH is unset and
        # the journal falls back to ./data/collector.db, so the window reports
        # "missing" while collection is running perfectly against a different
        # file. Naming the config file makes that five seconds of diagnosis
        # instead of an hour - it already cost one.
        if self.env_file is None:
            self._set("Config", BAD, ".env를 찾지 못함 - 경로는 기본값")
        else:
            self._set("Config", GOOD, "{path}", path=self.env_file)

        if not journal.exists:
            self._set("Journal", IDLE, "없음 ({path})", path=journal.path)
        else:
            self._set(
                "Journal",
                GOOD,
                "관측 {n:,}개 · 명령 {commands}종",
                n=journal.observations,
                commands=journal.commands,
            )
        age = journal.seconds_since_last
        if age is None:
            self._set("Last observation", IDLE, "아직 없음")
        else:
            # Five minutes is the ingest lag plus slack; below that, quiet
            # means the game is quiet rather than the collector being dead.
            colour = GOOD if age < 400 else BAD
            self._set("Last observation", colour, "{age}", age=state.age_label(age))
        self._set(
            "Outbox",
            BAD if journal.pending_outbox > 5000 else GOOD,
            "대기 {pending:,} · 보냄 {sent:,}",
            pending=journal.pending_outbox,
            sent=journal.sent_outbox,
        )
        self._set("Capture files", GOOD if files else IDLE, "{n}", n=files)

        # WORST CASE, not typical: this is the number somebody uses to decide
        # whether the dashboard has caught up with what they just did, and a
        # typical figure would have them refreshing too early.
        # `registered` from the states this refresh already fetched on its own
        # thread. Letting pipeline_timings() work it out would run schtasks three
        # more times per tick, on the UI thread — and schtasks is exactly what
        # hung while diagnosing a stopped collector.
        timings = state.pipeline_timings(registered=any(task.status != "Missing" for task in tasks))
        if not timings.known:
            self._set("Latency", IDLE, "알 수 없음 - 등록된 작업이 없음")
        else:
            self._set("Latency", GOOD, "길어야 약 {n}초", n=timings.worst_case)

    def _append(self, text: str) -> None:
        self.log.insert("end", text.rstrip() + "\n")
        self.log.see("end")
