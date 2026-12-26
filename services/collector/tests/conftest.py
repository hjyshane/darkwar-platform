from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import pytest

import dw_collector.normalize  # noqa: F401  (registers normalizers)
from dw_collector.models import Observation
from dw_collector.storage.journal import Journal
from dw_collector.ui_worker import instances, scan_requests

REPO_ROOT = Path(__file__).resolve().parents[3]
FIXTURES = REPO_ROOT / "protocol-fixtures"


# Every fixture read goes through utf-8 explicitly. `read_text()` uses the
# locale encoding, which is cp949 on a Korean Windows box — and the fixtures
# carry Vietnamese player names, so the default decodes them into an error
# rather than mojibake. CI is Linux/utf-8 and never sees it.
def load_observation(relative: str) -> Observation:
    path = FIXTURES / "decoded" / relative
    return Observation.model_validate(json.loads(path.read_text(encoding="utf-8")))


@pytest.fixture(autouse=True)
def _ask_no_real_database(monkeypatch: pytest.MonkeyPatch) -> None:
    """`auto` loads the machine's own .env, and asking says that we are listening."""
    monkeypatch.setattr(scan_requests, "open_client", lambda: None)


@pytest.fixture(autouse=True)
def _look_for_no_real_window(monkeypatch: pytest.MonkeyPatch) -> None:
    """Whether BlueStacks is open on this PC is nothing to a test."""
    monkeypatch.setattr(instances, "is_closed", lambda title: False)


@pytest.fixture
def journal(tmp_path: Path) -> Iterator[Journal]:
    j = Journal(tmp_path / "journal.db")
    j.init_db()
    yield j
    j.close()
