"""The load of the PC, sampled while automation has the screen."""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from dw_collector.ui_worker import load
from dw_collector.ui_worker.load import Load

PRINTED = """
"(PDH-CSV 4.0)","\\\\PC\\Processor(_Total)\\% Processor Time","\\\\PC\\Memory","a","b","c"
"12/26/2026 08:42:43.374","17.064107","9184.000000","1.500000"," ","40.250000"
Exiting, please wait...
The command completed successfully.
"""


def test_the_engines_of_all_processes_add_up() -> None:
    assert load.parse(PRINTED, 7) == Load(7, 17.1, 9184, 41.8)


def test_a_pc_without_a_gpu_counter_still_says_the_rest() -> None:
    assert load.parse('"t","cpu","mem"\n"now","3.0","100.0"\n', 7) == Load(7, 3.0, 100, None)


@pytest.mark.parametrize("text", ["", "Error: No valid counters.", '"t","a","b"\n"now"," "," "\n'])
def test_what_cannot_be_read_is_no_sample(text: str) -> None:
    assert load.parse(text, 7) is None


def test_samples_come_back_in_order_also_from_the_full_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(load, "FULL_BYTES", 20)
    samples = [Load(at, 5.0, 900, None if at == 2 else 60.5) for at in (1, 2, 3)]
    for sample in samples:
        load.keep(tmp_path, sample)
    with (tmp_path / load.FILE).open("a") as file:
        file.write("half a li")
    assert load.since(tmp_path, 2) == samples[1:]
    assert (tmp_path / "load.old.csv").exists()


def test_a_black_screen_is_kept_with_what_came_before(tmp_path: Path) -> None:
    now = 10_000.0
    for sample in (
        Load(int(now - load.LOOK_BACK_SECONDS - 1), 100.0, 1, 100.0),
        Load(9_000, 80.0, 4000, 95.0),
        Load(9_500, 20.0, 3000, None),
    ):
        load.keep(tmp_path, sample)
    said = load.note_black_screen(tmp_path, "collector", "restarted", now)
    assert said == "before it: CPU up to 80%, memory down to 3000 MB free, GPU up to 95%"
    (line,) = (tmp_path / load.BLACK_SCREENS).read_text(encoding="utf-8").splitlines()
    assert json.loads(line) == {
        "noticed_at": 10_000,
        "window": "collector",
        "what": "restarted",
        "load": [[9_000, 80.0, 4000.0, 95.0], [9_500, 20.0, 3000.0, None]],
    }


def test_without_samples_it_says_so(tmp_path: Path) -> None:
    assert "no load was recorded" in load.note_black_screen(tmp_path, "collector", "restarted", 1.0)


def test_sampling_goes_on_while_the_screen_is_held_and_then_stops(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    taken: list[int] = []

    def measure() -> Load:
        taken.append(1)
        return Load(int(time.time()), 1.0, 2, 3.0)

    monkeypatch.setattr(load, "EVERY_SECONDS", 0.01)
    monkeypatch.setattr(load, "measure", measure)
    with load.sampled(tmp_path):
        deadline = time.monotonic() + 5.0
        while len(taken) < 3 and time.monotonic() < deadline:
            time.sleep(0.01)
    assert len(taken) >= 3
    time.sleep(0.1)
    after = len(taken)
    time.sleep(0.1)
    assert len(taken) == after
