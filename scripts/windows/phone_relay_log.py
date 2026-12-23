"""mitmproxy addon: log the game servers the phone connects to, and nothing else.

mitmdump's own info log cannot be kept in a file: at startup it prints the
phone's WireGuard private key, and afterwards every host the phone looks up.
The relay task silences it (`termlog_verbosity=warn`, `flow_detail=0`) and
loads this instead. The addresses are what the tunnel's AllowedIPs is narrowed
to (docs/runbooks/iphone-wifi-capture.md, step 5).
"""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from mitmproxy.proxy.server_hooks import ServerConnectionHookData

# The dumpcap filter's range (register-tasks.ps1): each server is 8100 + its id.
GAME_PORTS = range(8600, 8900)
SERVER_PORT_BASE = 8100


def running() -> None:
    _write("relay up")


def server_connected(data: ServerConnectionHookData) -> None:
    peer = data.server.peername
    if peer is None or peer[1] not in GAME_PORTS:
        return
    _write(f"game {peer[0]}:{peer[1]} server={peer[1] - SERVER_PORT_BASE}")


def _write(message: str) -> None:
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    print(f"{now} {message}", flush=True)
