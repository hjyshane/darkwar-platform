"""When the disk a collector writes to is nearly full.

Ingest prints it to its own log, which nobody reads until something is already
wrong; the heartbeat carries it to the database, which says it on Discord.
"""

from __future__ import annotations

import shutil
from pathlib import Path

LOW_BYTES = 20 * 1024**3


def low(folder: Path) -> dict[str, int] | None:
    """What the heartbeat says, or None while there is room or the disk cannot be read."""
    try:
        usage = shutil.disk_usage(folder)
    except OSError:
        return None
    if usage.free >= LOW_BYTES:
        return None
    return {"free_bytes": usage.free, "total_bytes": usage.total}
