"""The window as it opens, where there is a display to open it on."""

from __future__ import annotations

import gc
import re
import time
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from dw_collector.console import logs, session, state
from dw_collector.control import lang, model
from dw_collector.ui_worker import instances, profiles
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.jobs import JOBS

tk = pytest.importorskip("tkinter")
app_mod = pytest.importorskip("dw_collector.control.app")

HANGUL = re.compile("[가-힣]")
_WINDOWS: list[Any] = []


@pytest.fixture
def root() -> Iterator[Any]:
    try:
        window = tk.Tk()
    except tk.TclError as exc:
        pytest.skip(f"no display: {exc}")
    window.withdraw()
    # Tcl aborts the process when an interpreter is freed on another thread than
    # its own, and the collector runs on whichever thread it likes. The program
    # has one window until it ends; here there is one for every test.
    _WINDOWS.append(window)
    gc.disable()
    yield window
    window.destroy()
    gc.collect()
    gc.enable()
    lang.use("ko")


@pytest.fixture(autouse=True)
def asked(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> list[str]:
    """No BlueStacks, no Windows tasks, and a note of who asked for the machine."""
    calls: list[str] = []

    def tasks() -> list[state.TaskState]:
        calls.append("tasks")
        return [state.TaskState(name, "Missing") for name in state.TASKS]

    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "collector.db"))
    monkeypatch.setenv("DW_CAPTURE_DIR", str(tmp_path / "live"))
    monkeypatch.setattr(logs, "LOG_DIR", tmp_path / "logs")
    monkeypatch.setattr(logs, "LOG_FILES", {"Capture": tmp_path / "logs" / "capture.log"})
    monkeypatch.setattr(model, "has_task_named", lambda _: True)
    monkeypatch.setattr(model, "slots", dict)
    monkeypatch.setattr(instances, "installed", lambda: {"collector": "Pie64_3"})
    monkeypatch.setattr(instances, "running_titles", list)
    monkeypatch.setattr(state, "emulator_running", lambda: False)
    monkeypatch.setattr(state, "all_task_states", tasks)
    return calls


def _until(root: Any, done: Callable[[], bool]) -> None:
    limit = time.monotonic() + 10
    while not done():
        assert time.monotonic() < limit, "the window did not get there"
        root.update()
        time.sleep(0.02)


def _texts(widget: Any) -> Iterator[str]:
    """Everything written on the window, but for what is typed and the logs."""
    if "text" in widget.configure():
        yield str(widget["text"])
    if widget.winfo_class() == "TNotebook":
        yield from (str(widget.tab(tab, "text")) for tab in widget.tabs())
    if widget.winfo_class() == "Treeview":
        yield from (str(widget.heading(c, "text")) for c in widget["columns"])
        yield from (str(v) for row in widget.get_children() for v in widget.item(row, "values"))
    for child in widget.winfo_children():
        yield from _texts(child)


def test_both_languages_reach_every_corner_of_the_window(root: Any, tmp_path: Path) -> None:
    app = app_mod.App(root)
    _until(root, lambda: bool(app.automation.table.get_children()))
    app.automation.table.selection_set("zombie_rally")
    root.update()
    app.automation.options["keep"].set("35")
    korean = set(_texts(root))
    assert {"자동화", "수집", "좀비 랠리", "수집 시작", "남겨 둘 에너지"} <= korean

    app.language.set("English")
    app._speak()
    english = set(_texts(root))
    assert {"Automation", "Collection", "Zombie rally", "Start collection"} <= english
    assert [text for text in english if HANGUL.search(text)] == []
    assert root.title() == "Collector Control"
    # What was being typed is still there.
    assert app.automation.options["keep"].get() == "35"
    lang.use("ko")
    lang.load(tmp_path)
    assert lang.chosen() == "en"

    app.language.set("한국어")
    app._speak()
    assert set(_texts(root)) == korean
    app.close()


def test_the_english_of_every_job_is_shown(root: Any) -> None:
    lang.use("en")
    app = app_mod.App(root)
    _until(root, lambda: bool(app.automation.table.get_children()))
    for name in JOBS:
        app.automation.table.selection_set(name)
        root.update()
        assert [text for text in _texts(root) if HANGUL.search(text)] == []
    app.close()


def test_the_chosen_line_of_the_queue_is_taken_out(root: Any, tmp_path: Path) -> None:
    rule = profiles.Rule(on=True)
    account = Account("collector", "7", 580)
    window = profiles.Profile(
        "collector", allowed=True, account=account, rules={"mail_claim": rule}
    )
    profiles.save(tmp_path, profiles.Settings(profiles={"collector": window}))
    app = app_mod.App(root)
    tab = app.automation
    _until(root, lambda: tab.queue.tree.exists("mail_claim"))
    tab._drop()  # nothing is chosen
    assert tab.dropped.cget("text") == ""
    assert tab.queue.tree.item("mail_claim", "values")[0] == "차례 대기"
    tab.queue.tree.selection_set("mail_claim")
    tab._drop()
    assert tab.queue.tree.item("mail_claim", "values")[0] == "예정"
    assert "건너뜁니다" in tab.dropped.cget("text")
    app.close()


def test_the_machine_is_asked_only_while_somebody_looks(root: Any, asked: list[str]) -> None:
    app = app_mod.App(root)
    root.deiconify()
    root.update()
    app.collection._look()
    assert asked == []
    app.tabs.select(1)
    _until(root, lambda: asked != [])
    app.close()


def test_an_open_window_lets_the_runs_go_on(root: Any, tmp_path: Path) -> None:
    app = app_mod.App(root)
    assert profiles.program_open(tmp_path)
    app.close()
    assert not profiles.program_open(tmp_path)


def test_without_an_env_only_the_collection_opens(
    root: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.delenv("DW_SQLITE_PATH")
    monkeypatch.chdir(tmp_path)
    app = app_mod.App(root)
    assert app.automation is None
    assert app.tabs.index("current") == 1
    assert any("DW_SQLITE_PATH" in text for text in _texts(root))
    app.language.set("English")
    app._speak()
    app.close()


def test_a_run_is_named_in_the_language_now_chosen(
    root: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    class Ended:
        stdout = iter(["one line\n"])

        def wait(self) -> int:
            return 0

    monkeypatch.setattr(model, "start", lambda _: Ended())
    app = app_mod.App(root)
    panel = app.automation
    # Nothing is heard before the language changes: only root.update() polls.
    panel._start("farm:account", "계정 스캔", ["x"])
    app.language.set("English")
    app._speak()
    _until(root, lambda: not panel.running)
    said = panel.log.get("1.0", "end")
    assert "계정 스캔: 시작했습니다." in said
    assert "Scan account: one line" in said
    assert "Scan account: finished." in said
    app.close()


def test_one_error_does_not_stop_a_panel(root: Any) -> None:
    app = app_mod.App(root)
    reported: list[object] = []
    root.report_callback_exception = lambda *error: reported.append(error)

    def broken() -> None:
        raise ValueError("once")

    heard: list[int] = []
    app.collection.calls.put(broken)
    app.collection.calls.put(lambda: heard.append(1))
    _until(root, lambda: heard == [1])
    assert len(reported) == 1
    app.close()


def test_a_session_that_could_not_finish_can_be_stopped_again(
    root: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def broken(*_: object, **__: object) -> None:
        raise FileNotFoundError("uv")

    monkeypatch.setattr(session, "finish", broken)
    app = app_mod.App(root)
    panel = app.collection
    panel.session = session.Session(0, datetime.now(UTC), tmp_path / "collector.db")
    panel._session_stop()
    assert panel.session_stop.instate(["disabled"])
    _until(root, lambda: panel.session_stop.instate(["!disabled"]))
    app.close()


def test_the_main_account_can_be_allowed_and_is_asked_about(
    root: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from dw_collector.control import automation

    said: list[str] = []
    answers = [False, True]

    def ask(_title: str, text: str) -> bool:
        said.append(text)
        return answers.pop(0)

    monkeypatch.setattr(automation.messagebox, "askyesno", ask)
    app = app_mod.App(root)
    tab = app.automation
    tab.window.set("wonderingduck")
    tab._chosen()
    for expected in (False, True):
        tab.allowed.set(True)
        tab._allow()
        assert profiles.load(tmp_path).profile("wonderingduck").allowed is expected
    assert all("본계정" in text for text in said)


def _two_windows(tmp_path: Path) -> None:
    settings = profiles.Settings()
    for window, keep in (("collector", 35), ("farm", 20)):
        rule = profiles.Rule(on=True, every=keep * 2, options={"keep": keep})
        account = Account(window, "7", keep)
        made = profiles.Profile(window, account=account, rules={"zombie_rally": rule})
        settings = profiles.put(settings, made)
    profiles.save(tmp_path, settings)


def _choose(root: Any, tab: Any, window: str) -> None:
    tab.window.set(window)
    tab._chosen()
    root.update()


def test_another_window_shows_its_own_settings_of_the_same_job(root: Any, tmp_path: Path) -> None:
    _two_windows(tmp_path)
    app = app_mod.App(root)
    tab = app.automation
    _choose(root, tab, "collector")
    tab.table.selection_set("zombie_rally")
    root.update()
    assert (tab.options["keep"].get(), tab.every.get()) == ("35", "70")
    _choose(root, tab, "farm")
    assert tab.table.selection() == ("zombie_rally",)
    assert (tab.options["keep"].get(), tab.every.get()) == ("20", "40")
    tab.options["keep"].set("25")
    tab._save_job()
    saved = profiles.load(tmp_path)
    assert saved.profile("farm").rule("zombie_rally").options == {"keep": 25}
    assert saved.profile("collector").rule("zombie_rally").options == {"keep": 35}
    # A job the other window does not have leaves nothing of itself behind.
    _choose(root, tab, "collector")
    tab.table.selection_set("rankings")
    root.update()
    _choose(root, tab, "farm")
    assert tab.table.selection() == ()
    assert (tab.options, tab.every.get(), tab.kind.get()) == ({}, "", "auto")
    app.close()


def test_the_owner_chooses_whether_the_windows_share(
    root: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from dw_collector.control import automation

    answers = [False, True]
    monkeypatch.setattr(automation.messagebox, "askokcancel", lambda *_: answers.pop(0))
    _two_windows(tmp_path)
    app = app_mod.App(root)
    tab = app.automation
    _choose(root, tab, "farm")
    tab.table.selection_set("zombie_rally")
    root.update()
    for expected in (False, True):
        tab.shared.set(True)
        tab._share()
        assert (profiles.load(tmp_path).shared is not None) is expected
        assert tab.shared.get() is expected
    _choose(root, tab, "collector")
    assert tab.options["keep"].get() == "20"
    tab.shared.set(False)
    tab._share()
    assert tab.options["keep"].get() == "35"
    app.close()
