"""The language of the window: Korean, or English.

The Korean sentence in the code is the source, and english.py has the other one
for it. Kept in a file of its own and not in automation.json, which the runs
read and which a choice of words has no business in.
"""

from __future__ import annotations

import json
from pathlib import Path

from dw_collector.control.english import ENGLISH

#: The window's title. In either language it must not hold a word of
#: idle.DEFAULT_PROTECTED_TERMS, or this window in front would read as "the
#: emulator is in use" and hold every run back.
TITLE = "콜렉터 제어"

KOREAN_NAME, ENGLISH_NAME = "한국어", "English"
#: By code, the name each language has for itself.
LANGUAGES = {"ko": KOREAN_NAME, "en": ENGLISH_NAME}
FILE = "control.json"

_chosen = "ko"


def chosen() -> str:
    return _chosen


def use(language: str) -> None:
    """From here on, `t` answers in this language."""
    global _chosen
    _chosen = language if language in LANGUAGES else "ko"


def t(text: str, **values: object) -> str:
    """The sentence in the chosen language, with its `{names}` filled in.

    One without an English version is shown in Korean rather than not at all;
    test_control_lang.py fails for it.
    """
    said = ENGLISH.get(text, text) if _chosen == "en" else text
    return said.format(**values) if values else said


def load(folder: Path) -> None:
    """Use what was chosen last; Korean where nothing was, or it cannot be read."""
    try:
        node = json.loads((folder / FILE).read_text(encoding="utf-8"))
        use(str(node["language"]))
    except (OSError, ValueError, TypeError, KeyError):
        use("ko")


def save(folder: Path) -> bool:
    """False where it cannot be kept: the choice then holds for this window only."""
    try:
        (folder / FILE).write_text(json.dumps({"language": _chosen}), encoding="utf-8")
    except OSError:
        return False
    return True
