"""Since when automation has not reached its game window, for the heartbeat.

`dw-ui-worker auto` is a new process every two minutes and keeps nothing; the
heartbeat is sent by dw-sync. Between them is one small file per window beside
the journal, there only while something is wrong.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

#: Runs step aside for the hourly scans, so a stop is still one stop after a gap
#: this long; past it nothing is trying any more and the file says nothing.
FORGET_AFTER = 90 * 60.0


def _file(folder: Path, window: str) -> Path:
    return folder / f"auto-{window}.stopped.json"


def _read(path: Path) -> dict[str, Any] | None:
    try:
        found = json.loads(path.read_text(encoding="utf-8"))
        return {"since": int(found["since"]), "at": int(found["at"]), "why": str(found["why"])}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def note(folder: Path, window: str, why: str, now: float | None = None) -> None:
    """A run stopped. Never raises: the run is reporting something worse."""
    current = time.time() if now is None else now
    path = _file(folder, window)
    before = _read(path)
    since = before["since"] if before and current - before["at"] < FORGET_AFTER else int(current)
    fresh = path.with_suffix(".new")
    try:
        fresh.write_text(
            json.dumps({"since": since, "at": int(current), "why": why[:200]}), encoding="utf-8"
        )
        fresh.replace(path)
    except OSError:
        return


def clear(folder: Path, window: str) -> None:
    try:
        _file(folder, window).unlink(missing_ok=True)
    except OSError:
        return


def stopped(folder: Path, now: float | None = None) -> dict[str, Any] | None:
    """What the heartbeat says, or None: since when, which windows, and why."""
    current = time.time() if now is None else now
    found = {
        path.name.removeprefix("auto-").removesuffix(".stopped.json"): state
        for path in sorted(folder.glob("auto-*.stopped.json"))
        if (state := _read(path)) is not None and current - state["at"] < FORGET_AFTER
    }
    if not found:
        return None
    first = min(found.values(), key=lambda state: int(state["since"]))
    return {"since": first["since"], "windows": ", ".join(found), "reason": first["why"]}
