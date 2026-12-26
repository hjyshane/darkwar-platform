"""How busy the PC is while automation has the screen, kept for a black screen.

On 2026-12-24, 25 and 26 the mini PC's graphics driver hung and the emulator's
picture stayed black for hours. Nothing had recorded the load, so whether it
played a part could not be told afterwards. A black screen is noticed minutes
after it began, by another process, so the samples go to a file.
"""

from __future__ import annotations

import csv
import json
import shutil
import subprocess
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import structlog

log = structlog.get_logger()

#: Processor and memory for the PC; the 3D engine by process, which add up.
COUNTERS = (
    r"\Processor(_Total)\% Processor Time",
    r"\Memory\Available MBytes",
    r"\GPU Engine(*engtype_3D)\Utilization Percentage",
)
FILE = "load.csv"
BLACK_SCREENS = "black-screens.jsonl"
#: The first sample waits too, so a run that finds nothing to do takes none.
EVERY_SECONDS = 15.0
#: About a week of samples; then the file starts anew beside the old one.
FULL_BYTES = 1_000_000
#: What is kept of the time before a black screen was noticed. `auto` leaves the
#: screen to the hourly scan for eleven minutes, so it can be that late.
LOOK_BACK_SECONDS = 25 * 60.0

_NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW


@dataclass(frozen=True)
class Load:
    at: int
    cpu_percent: float
    free_mb: float
    #: None where the PC has no such counter.
    gpu_percent: float | None


def parse(text: str, at: int) -> Load | None:
    """What `typeperf` printed, or None where it holds no numbers."""
    rows = [row for row in csv.reader(text.splitlines()) if len(row) >= 3]
    if len(rows) < 2:
        return None
    try:
        cpu, free = float(rows[1][1]), float(rows[1][2])
    except ValueError:
        return None
    gpu: list[float] = []
    for cell in rows[1][3:]:
        try:
            gpu.append(float(cell))
        except ValueError:
            continue  # a process that ended meanwhile
    return Load(at, round(cpu, 1), round(free), round(sum(gpu), 1) if gpu else None)


def measure() -> Load | None:
    """The load now, over about a second. None where it cannot be read."""
    if shutil.which("typeperf") is None:
        return None
    try:
        result = subprocess.run(
            ["typeperf", *COUNTERS, "-sc", "1"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=20.0,
            check=False,
            creationflags=_NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return parse(result.stdout, int(time.time()))


def keep(folder: Path, load: Load) -> None:
    path = folder / FILE
    try:
        if path.exists() and path.stat().st_size >= FULL_BYTES:
            path.replace(path.with_suffix(".old.csv"))
        with path.open("a", encoding="utf-8", newline="") as file:
            csv.writer(file).writerow(
                (
                    load.at,
                    load.cpu_percent,
                    load.free_mb,
                    "" if load.gpu_percent is None else load.gpu_percent,
                )
            )
    except OSError as exc:
        log.warning("load.not_kept", detail=str(exc))


def since(folder: Path, start: float) -> list[Load]:
    """The samples taken from `start` on, oldest first."""
    found: list[Load] = []
    for path in ((folder / FILE).with_suffix(".old.csv"), folder / FILE):
        try:
            rows = list(csv.reader(path.read_text(encoding="utf-8").splitlines()))
        except OSError:
            continue
        for row in rows:
            try:
                at, cpu, free, gpu = row
                load = Load(int(at), float(cpu), float(free), float(gpu) if gpu else None)
            except ValueError:
                continue  # a line two windows wrote at once
            if load.at >= start:
                found.append(load)
    return sorted(found, key=lambda load: load.at)


@contextmanager
def sampled(folder: Path) -> Iterator[None]:
    """Take a sample every EVERY_SECONDS for as long as this is open."""
    over = threading.Event()

    def run() -> None:
        while not over.wait(EVERY_SECONDS):
            load = measure()
            if load is not None:
                keep(folder, load)

    # A daemon, and not waited for: a sample must never hold up letting go of
    # the screen.
    threading.Thread(target=run, name="load", daemon=True).start()
    try:
        yield
    finally:
        over.set()


def note_black_screen(folder: Path, window: str, what: str, now: float) -> str:
    """Keep a black screen with the load before it; the same in a few words."""
    before = since(folder, now - LOOK_BACK_SECONDS)
    line = {
        "noticed_at": int(now),
        "window": window,
        "what": what,
        "load": [[s.at, s.cpu_percent, s.free_mb, s.gpu_percent] for s in before],
    }
    try:
        with (folder / BLACK_SCREENS).open("a", encoding="utf-8") as file:
            file.write(json.dumps(line) + "\n")
    except OSError as exc:
        log.warning("load.black_screen_not_kept", detail=str(exc))
    if not before:
        return "no load was recorded before it"
    gpu = [s.gpu_percent for s in before if s.gpu_percent is not None]
    return (
        f"before it: CPU up to {max(s.cpu_percent for s in before):.0f}%,"
        f" memory down to {min(s.free_mb for s in before):.0f} MB free,"
        f" GPU {f'up to {max(gpu):.0f}%' if gpu else 'not read'}"
    )
