"""dw-control, and dw-console, which is the same window: the owner's one program
for the automation and the collection.

Tkinter because it ships with Python: a tool one opens when something is wrong
must not need an install of its own. It is run from the checkout and never
frozen into an exe, because it starts its runs with `sys.executable -m`.
"""

from __future__ import annotations

import ctypes

from dw_collector.control.app import run
from dw_collector.control.model import COLLECTOR_DIR
from dw_collector.envfile import load_env_file


def _sharp() -> None:
    """Draw at the display's own resolution instead of being blown up."""
    windll = getattr(ctypes, "windll", None)
    if windll is not None:
        windll.user32.SetProcessDPIAware()


def main() -> None:
    _sharp()
    # A shortcut can lose its working directory; the checkout knows where it is.
    run(load_env_file() or load_env_file(start=COLLECTOR_DIR))


if __name__ == "__main__":
    main()
