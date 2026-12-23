"""Show this PC's phone-relay tunnel as a QR code for the WireGuard app.

    cd scripts\\windows
    uv run --no-project --with segno --with cryptography python show_phone_relay_qr.py

Run register-phone-relay-task.ps1 first: the relay makes the keys on its first
start. The QR holds the phone's private key, so it is drawn in a window and
never written to disk or printed. Close the window when the phone has it.

The tunnel carries only the game servers. Everything else on the phone keeps
working when this PC is off (docs/runbooks/iphone-wifi-capture.md, step 5).
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import socket
import sys
from pathlib import Path

RELAY_PORT = 51820
# What the phone connected to (game-ds-gcp-r1.omnilojoapps.com) and what
# BlueStacks connects to, as seen on 2026-12-22.
GAME_ADDRESSES = ("34.48.132.238", "75.2.106.185")
KEY_FILE = Path.home() / ".mitmproxy" / "wireguard.conf"


def lan_address() -> str:
    """The address this PC uses to reach the network. Sends nothing."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.connect((GAME_ADDRESSES[0], 9))
        return str(probe.getsockname()[0])


def tunnel_config(client_key: str, server_public_key: str, host: str) -> str:
    allowed = ", ".join(f"{address}/32" for address in GAME_ADDRESSES)
    return "\n".join(
        [
            "[Interface]",
            f"PrivateKey = {client_key}",
            "Address = 10.0.0.1/32",
            "",
            "[Peer]",
            f"PublicKey = {server_public_key}",
            f"AllowedIPs = {allowed}",
            f"Endpoint = {host}:{RELAY_PORT}",
            "",
        ]
    )


def public_key(private_key: str) -> str:
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

    key = X25519PrivateKey.from_private_bytes(base64.b64decode(private_key))
    return base64.b64encode(key.public_key().public_bytes_raw()).decode()


def show(config: str, title: str) -> None:
    import tkinter as tk

    import segno

    png = io.BytesIO()
    segno.make(config, error="m", micro=False).save(png, kind="png", scale=8, border=4)
    root = tk.Tk()
    root.title(title)
    image = tk.PhotoImage(data=base64.b64encode(png.getvalue()))
    tk.Label(root, image=image).pack()
    root.attributes("-topmost", True)
    root.mainloop()


def main() -> None:
    parser = argparse.ArgumentParser(description="Show the phone relay tunnel as a QR code.")
    parser.add_argument("--host", help="this PC's LAN address, if the detected one is wrong")
    host = parser.parse_args().host or lan_address()
    if not KEY_FILE.is_file():
        sys.exit(f"FAIL: no {KEY_FILE}. Run register-phone-relay-task.ps1 first.")
    keys = json.loads(KEY_FILE.read_text(encoding="utf-8"))
    print(f"Endpoint {host}:{RELAY_PORT} - scan the window, then close it.")
    show(
        tunnel_config(keys["client_key"], public_key(keys["server_key"]), host),
        f"WireGuard QR - {host}",
    )


if __name__ == "__main__":
    main()
