"""The weekly backup is whole or it fails, and never costs an earlier one."""

from __future__ import annotations

import json
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from typer.testing import CliRunner

from dw_collector.cli import app
from dw_collector.storage.table_backup import BackupError, backup_tables, prune_backups

NOW = datetime(2026, 12, 27, 11, tzinfo=UTC)
#: As json_agg writes it: a line break between rows, and one escaped in a value.
GUIDES = '[{"id":1,"note":"가\\n나"}, \n {"id":2,"power":12345678901234567890.10}]'


def _client(tables: dict[str, str], status: int = 200) -> httpx.Client:
    def answer(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/rpc/backup_tables"):
            return httpx.Response(200, json=list(tables))
        return httpx.Response(status, text=tables[json.loads(request.content)["p_table"]])

    return httpx.Client(base_url="http://db", transport=httpx.MockTransport(answer))


def test_every_table_is_in_the_zip_as_it_was_sent(tmp_path: Path) -> None:
    report = backup_tables(_client({"guides": GUIDES, "empty": "[]"}), tmp_path, now=NOW)

    assert report.path.name == "backup-2026-12-27.zip"
    with zipfile.ZipFile(report.path) as saved:
        text = saved.read("guides.json").decode()
        assert json.loads(saved.read("manifest.json"))["tables"] == {"guides": 2, "empty": 0}
    assert text.count("\n") == 1
    assert "12345678901234567890.10" in text
    assert json.loads(text) == json.loads(GUIDES)


def test_only_the_newest_backups_stay(tmp_path: Path) -> None:
    for day in range(10, 20):
        (tmp_path / f"backup-2026-12-{day}.zip").write_bytes(b"old")
    (tmp_path / "journal-2026-12-10.db").write_bytes(b"not ours")

    backup_tables(_client({"guides": GUIDES}), tmp_path, now=NOW)
    assert len(list(tmp_path.iterdir())) == 12  # nothing goes before the new one is proved

    assert len(prune_backups(tmp_path, 3)) == 8
    assert sorted(p.name for p in tmp_path.iterdir()) == [
        "backup-2026-12-18.zip",
        "backup-2026-12-19.zip",
        "backup-2026-12-27.zip",
        "journal-2026-12-10.db",
    ]


@pytest.mark.parametrize(
    ("tables", "status"),
    [
        ({"guides": GUIDES}, 403),
        ({"guides": '{"message":"no"}'}, 200),
        ({"guides": "[{"}, 200),
        ({}, 200),
    ],
    ids=["refused", "not rows", "cut off", "no tables"],
)
def test_a_failure_leaves_the_earlier_backups(
    tmp_path: Path, tables: dict[str, str], status: int
) -> None:
    earlier = tmp_path / "backup-2026-12-20.zip"
    earlier.write_bytes(b"good")

    with pytest.raises((BackupError, httpx.HTTPError, ValueError)):
        backup_tables(_client(tables, status), tmp_path, now=NOW)
    assert [p.name for p in tmp_path.iterdir()] == [earlier.name]


def test_an_unplugged_drive_is_not_created(tmp_path: Path) -> None:
    args = ["backup-tables", "--target-dir", str(tmp_path / "gone")]
    result = CliRunner().invoke(app, [*args, "--url", "http://db", "--secret-key", "k"])
    assert result.exit_code == 1
    assert "FAILED" in result.output
    assert not (tmp_path / "gone").exists()
