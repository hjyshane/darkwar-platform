"""Everything the window says, it can say in both languages."""

from __future__ import annotations

import ast
import re
import string
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

import pytest

import dw_collector
from dw_collector.control import lang, model
from dw_collector.control.english import AUTOMATION, COLLECTION, ENGLISH, MODEL
from dw_collector.control.english_jobs import JOBS_IN_ENGLISH
from dw_collector.ui_worker import idle
from dw_collector.ui_worker.jobs import JOBS
from dw_collector.ui_worker.profiles import Profile, Rule

SOURCE = Path(dw_collector.__file__).parent
#: Every module whose sentences reach the window.
SPEAKS = (
    *(p for p in (SOURCE / "control").glob("*.py") if not p.name.startswith("english")),
    *(SOURCE / "console").glob("*.py"),
    SOURCE / "ui_worker" / "jobs.py",
    SOURCE / "ui_worker" / "account_scan.py",
)
HANGUL = re.compile("[가-힣]")


@pytest.fixture(autouse=True)
def _korean_again() -> Iterator[None]:
    yield
    lang.use("ko")


def _sentences(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    said = {
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    }
    docs = {
        ast.get_docstring(node, clean=False)
        for node in ast.walk(tree)
        if isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef)
    }
    return {text for text in said - docs if HANGUL.search(text)}


def _in_the_code() -> set[str]:
    found = set().union(*(_sentences(path) for path in SPEAKS))
    # The runs write these endings in English; Korean is the translation there.
    only_korean = set(model.SAID.values()) - {"멈춤"}
    return found - only_korean - {lang.KOREAN_NAME}


def test_every_sentence_has_an_english_one_and_none_is_left_over() -> None:
    assert _in_the_code() - ENGLISH.keys() == set()
    assert ENGLISH.keys() - _in_the_code() == set()


def test_no_sentence_is_translated_twice() -> None:
    parts = (JOBS_IN_ENGLISH, AUTOMATION, MODEL, COLLECTION)
    assert sum(len(part) for part in parts) == len(ENGLISH)


def test_the_english_is_english_and_takes_the_same_values() -> None:
    def names(text: str) -> list[str]:
        return sorted(name for _, name, _, _ in string.Formatter().parse(text) if name is not None)

    for korean, english in ENGLISH.items():
        assert not HANGUL.search(english), english
        assert names(korean) == names(english), korean


@pytest.mark.parametrize("language", ["ko", "en"])
def test_the_title_does_not_hold_the_runs_back(language: str) -> None:
    lang.use(language)
    title = lang.t(lang.TITLE)
    assert idle.protected_term(title, "pythonw.exe", idle.DEFAULT_PROTECTED_TERMS) is None


def test_the_choice_is_kept_and_a_broken_file_means_korean(tmp_path: Path) -> None:
    lang.use("en")
    assert lang.save(tmp_path)
    lang.use("ko")
    lang.load(tmp_path)
    assert lang.chosen() == "en"
    for wrong in ("", "[]", '{"language": "fr"}'):
        (tmp_path / lang.FILE).write_text(wrong, encoding="utf-8")
        lang.load(tmp_path)
        assert lang.chosen() == "ko"
    lang.use("en")
    lang.load(tmp_path / "gone")
    assert lang.chosen() == "ko"
    assert not lang.save(tmp_path / "gone")


def test_the_model_speaks_the_language_chosen() -> None:
    rally = JOBS["zombie_rally"]
    rule = Rule(on=True, options={"start_at": 60, "keep": 30})
    run = model.Run("mail_claim", datetime(2026, 12, 24), True, "nothing waiting")
    assert model.timetable(rally, rule, by_task=False) == "에너지가 60 차면 · 30 남김"
    assert run.ending == "완료 받을 것 없음"
    assert model.label_of("web:566") == "지도 스캔 566 (웹 요청)"
    lang.use("en")
    assert model.timetable(rally, rule, by_task=False) == "Once energy reaches 60 · keeps 30"
    assert run.ending == "Done nothing waiting"
    assert model.label_of("web:566") == "Map scan 566 (website)"
    assert model.cautions(model.Settings(), Profile("farm").window)[0].startswith("Unknown account")
    with pytest.raises(model.InputError, match="09:30, 21:10"):
        model.clocks("soon")


def test_the_notes_of_an_older_scan_are_said_in_english_too() -> None:
    assert model.noted("에너지 100 (100), 장비 재료 (1)") == "에너지 100 (100), 장비 재료 (1)"
    lang.use("en")
    assert model.noted("에너지 100 (100), 장비 재료 (1)") == "100 energy (100), Gear materials (1)"
    assert model.noted("못 읽음 (레이더를 열면 읽힘)") == "not read (open the radar and it will be)"
    assert model.noted("1, 3, 4") == "1, 3, 4"
