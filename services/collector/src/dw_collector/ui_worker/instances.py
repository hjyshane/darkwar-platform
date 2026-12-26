"""Which emulator is the collector, resolved rather than written down.

`DW_ADB_COLLECTOR_SERIAL` and `DW_ADB_DENYLIST_SERIALS` were both stale, and
in a way that quietly disarmed the guard: the collector serial named
`emulator-5584`, which no longer exists, and the denylist named four more
`emulator-55xx` serials while every live instance answers as
`127.0.0.1:PORT`. Nothing on that denylist matched anything real, so the one
protection standing between automation and the main account was matching on
strings that could never appear.

BLUESTACKS REASSIGNS ADB PORTS. The collector moved 5586 -> 5585 across a
single reboot. Any file naming a port is a file that will be wrong later, and
wrong silently, which is the worst property a safety check can have.

So the instances are resolved the way the console resolves them (see
`console/state.py`, same failure, same fix): find HD-Player by the window
TITLE the operator sees, take its PID, take the ports that PID listens on,
and accept only one that answers a shell command. Everything else running is
derived as the denylist — no port is typed anywhere.

WHAT THIS DOES NOT DO is relax the guard. Resolution that is ambiguous or
fails returns nothing, and `AdbPolicy` refuses on nothing. The rule is still
"named explicitly, not denied, kill switch off"; this only changes where the
name comes from.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import time
from collections.abc import Collection
from dataclasses import dataclass
from pathlib import Path

#: The window title BlueStacks puts on the collector's instance. Unlike a
#: port, this is chosen by the operator and does not move.
COLLECTOR_WINDOW = "collector"

#: EVERY window automation may drive, and the alliance it scans for.
#:
#: Two own alliances (the multi-alliance plan, 0192) means two scanning
#: accounts, each logged in on its own BlueStacks instance. A title reaches
#: the guard as an argument now, and an argument can be anything — including
#: the main account's window. This list is what stops that: a title not on it
#: is refused before any instance is even looked up. Adding a scanner is an
#: edit here, in review, never a flag somebody types.
COLLECTOR_WINDOWS: dict[str, str] = {
    COLLECTOR_WINDOW: "CBFW",
    "lostidas": "ACE",
    # The same BlueStacks instance as lostidas (Pie64_2), under the title it has
    # on the main PC since. Allowed by the owner on 2026-12-23 (ADR-0003).
    "pagoda": "ACE",
}


#: Windows that may only be looked through: accounts that are played by hand.
#: Moving the map camera is all automation does there (ADR-0003).
SCAN_ONLY = frozenset({"pagoda"})
#: The `dw-ui-worker` commands such a window accepts.
SCAN_ONLY_COMMANDS = frozenset({"devices", "screenshot", "map-scan", "account-scan"})

#: The main account's window. It cannot be entered in the control program
#: either: ADR-0003 and FR-COL-010 keep automation off it.
NEVER = ("wonderedoffduck",)


def is_main(title: str) -> bool:
    return any(name in title.strip().lower() for name in NEVER)


def is_scan_only(title: str) -> bool:
    return title.strip().lower() in SCAN_ONLY


def automatable(title: str, also: Collection[str] = ()) -> str:
    """The allowlisted window title for `title`, or ValueError.

    `also` are the windows the owner entered in the control program on this PC
    (profiles.py). Only the commands run on this PC pass them; the queue from
    the cloud does not, so a row there still reaches the listed windows alone.

    Normalised the way `_named` compares, so "LostIdas " and
    "lostidas" name the same window.
    """
    key = title.strip().lower()
    if not key or is_main(key) or (key not in COLLECTOR_WINDOWS and key not in also):
        allowed = ", ".join(sorted(COLLECTOR_WINDOWS))
        msg = f"window {title!r} is not a scanning instance (allowed: {allowed})"
        raise ValueError(msg)
    return key


#: Ports an emulator's adb may live on. Wide, because the point is not to
#: guess which one — it is to ask each candidate and believe the answer.
ADB_PORTS = range(5555, 5700)

_NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW


def _run(argv: list[str], timeout: float = 20.0) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        argv,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
        creationflags=_NO_WINDOW,
    )


@dataclass(frozen=True)
class Instance:
    """One running emulator, named by its window and proven by a handshake."""

    title: str
    pid: int
    endpoint: str


def players() -> list[tuple[int, str]]:
    """(pid, window title) for every running HD-Player."""
    if shutil.which("tasklist") is None:  # pragma: no cover - Windows only
        return []
    result = _run(["tasklist", "/fi", "IMAGENAME eq HD-Player.exe", "/v", "/fo", "csv"])
    return _parse_players(result.stdout)


def _parse_players(csv: str) -> list[tuple[int, str]]:
    found: list[tuple[int, str]] = []
    for line in csv.splitlines():
        parts = [p.strip('" ') for p in line.split('","')]
        if len(parts) < 2 or not parts[1].isdigit():
            continue
        # "Image Name","PID",...,"Window Title" — the title is last.
        found.append((int(parts[1]), parts[-1].strip('"')))
    return found


def running_titles() -> list[str]:
    """The windows open now, as the operator sees them."""
    return [title for _, title in players()]


#: What `tasklist` calls a window without a title: one that is starting, or hidden.
_UNTITLED = "n/a"


def is_closed(title: str) -> bool:
    """Whether the window `title` names is surely not open.

    False where that cannot be told: no `tasklist`, no answer from it, or a
    player without a title, which may be this one starting.
    """
    if shutil.which("tasklist") is None:
        return False
    try:
        result = _run(["tasklist", "/fi", "IMAGENAME eq HD-Player.exe", "/v", "/fo", "csv"])
    except subprocess.TimeoutExpired:
        return False
    if result.returncode != 0 or not result.stdout.strip():
        return False
    titles = {name.strip().lower() for _, name in _parse_players(result.stdout)}
    return title.strip().lower() not in titles and not titles & {_UNTITLED, ""}


def player_pid(title: str) -> int | None:
    """The process of the window `title` names, or None unless there is just one."""
    windows = [Instance(title=name, pid=pid, endpoint="") for pid, name in players()]
    mine = _named(windows, title)
    return mine[0].pid if len(mine) == 1 else None


def player_runs(pid: int) -> bool:
    """Whether this very HD-Player is still there. True where that cannot be told:
    whoever asks is about to start it again."""
    ours = ["/fi", "IMAGENAME eq HD-Player.exe", "/fi", f"PID eq {pid}"]
    try:
        result = _run(["tasklist", *ours, "/fo", "csv", "/nh"])
    except (OSError, subprocess.TimeoutExpired):
        return True
    if result.returncode != 0 or not result.stdout.strip():
        return True
    return f'"{pid}"' in result.stdout


#: Where BlueStacks 5 keeps its instances and the names they were given.
CONF = Path(r"C:\ProgramData\BlueStacks_nxt\bluestacks.conf")


def installed(conf: Path = CONF) -> dict[str, str]:
    """The window titles of this PC's instances, open or not, and what BlueStacks
    calls each. Empty where that cannot be read."""
    return {title: name for name, title in _installed(conf)}


def installed_as(window: str, conf: Path | None = None) -> list[str]:
    """What BlueStacks calls every instance with this very title. Two may share
    one, which `installed` cannot show."""
    key = window.strip().lower()
    return [name for name, title in _installed(conf or CONF) if title.lower() == key]


def _installed(conf: Path) -> list[tuple[str, str]]:
    try:
        text = conf.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    found = re.findall(r'^bst\.instance\.(\w+)\.display_name="(.*)"\s*$', text, re.MULTILINE)
    return [(name, title.strip()) for name, title in found if title.strip()]


def listening_ports(pid: int) -> list[int]:
    if shutil.which("netstat") is None:  # pragma: no cover - Windows only
        return []
    result = _run(["netstat", "-ano", "-p", "TCP"])
    ports: list[int] = []
    for line in result.stdout.splitlines():
        fields = line.split()
        if len(fields) < 5 or fields[-1] != str(pid) or "LISTENING" not in fields:
            continue
        _, _, port = fields[1].rpartition(":")
        if port.isdigit() and int(port) in ADB_PORTS:
            ports.append(int(port))
    return sorted(ports)


def _answers(adb: str, endpoint: str) -> bool:
    """Whether adb can actually talk to this endpoint.

    `adb connect` reports "connected" to a port that then says the device is
    offline forever, so connecting proves nothing. Only a completed shell
    command does.

    An emulator can hang for a while and then answer: on 2026-12-23 at 16:03 one
    15 s hang ended a map scan before it began, and at 21:03 one that took the
    connection and gave no shell did. So a port that is adb's is asked again.
    """
    for wait in (0.0, 3.0):
        time.sleep(wait)
        try:
            met = _run([adb, "connect", endpoint], timeout=15.0)
            probe = _run([adb, "-s", endpoint, "shell", "echo", "ok"], timeout=15.0)
        except subprocess.TimeoutExpired:
            continue
        if probe.returncode == 0 and "ok" in probe.stdout:
            return True
        if "connected to" not in met.stdout:
            return False  # some other port of the emulator's
    return False


def resolve(adb: str, *, collector_title: str = COLLECTOR_WINDOW) -> list[Instance]:
    """Every running emulator this machine can reach, in no order."""
    found: list[Instance] = []
    for pid, title in players():
        for port in listening_ports(pid):
            endpoint = f"127.0.0.1:{port}"
            if _answers(adb, endpoint):
                found.append(Instance(title=title, pid=pid, endpoint=endpoint))
                break
    return found


def _named(instances: list[Instance], title: str) -> list[Instance]:
    """The windows called just `title`, ignoring case and outer spaces.

    NEVER A PART OF A TITLE. "farm" and "farm 2" may both be the owner's, and
    when "farm" is closed, or its adb does not answer, "farm 2" is a different
    account. The allowlist compares whole titles (`automatable`), and so does this.
    """
    return [i for i in instances if i.title.strip().lower() == title.strip().lower()]


def collector_and_others(
    instances: list[Instance], *, collector_title: str = COLLECTOR_WINDOW
) -> tuple[str | None, frozenset[str]]:
    """The collector's endpoint and every other instance's, for the denylist.

    AMBIGUITY IS A REFUSAL. Two windows matching the collector title returns
    no collector at all rather than picking one — this is the module whose
    entire job is to keep automation off the main account, and "probably that
    one" is how legacy/v0.4.1 ended up driving it.

    Everything not the collector is denied, so the denylist needs no file and
    cannot go stale: a new instance is on it the moment it is running.
    """
    mine = _named(instances, collector_title)
    others = frozenset(i.endpoint for i in instances if i not in mine)
    if len(mine) != 1:
        return None, others
    return mine[0].endpoint, others


def describe(instances: list[Instance], *, collector_title: str = COLLECTOR_WINDOW) -> list[str]:
    """One line per instance, for a human deciding whether to trust this."""
    lines: list[str] = []
    mine = _named(instances, collector_title)
    for item in sorted(instances, key=lambda i: i.endpoint):
        role = "COLLECTOR" if item in mine else "denied"
        lines.append(f"  {item.endpoint:20} pid {item.pid:<7} {role:10} {item.title!r}")
    return lines


def looks_like_a_port(serial: str) -> bool:
    """Whether a configured serial uses the notation live instances use.

    The old configuration named `emulator-5584` while everything real answers
    as `127.0.0.1:5585`. Both are valid adb serials, so nothing errored — the
    denylist simply never matched, and a guard that matches nothing protects
    nothing.
    """
    return re.fullmatch(r"127\.0\.0\.1:\d+", serial.strip()) is not None
