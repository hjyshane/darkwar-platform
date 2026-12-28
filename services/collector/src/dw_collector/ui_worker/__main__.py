"""dw-ui-worker: open the collector's screens so capture can record them.

Read-only screens, with one exception. This drives rosters and ranking tabs —
the things that make the server send data — and every step is verified by the
response it produces (see runner.py). The exception is `chore`, which does the
few actions ADR-0003 names and checks each on the screen instead (chores.py).

Requires `dw-capture` to already be running; without it nothing is
journalled, step one fails verification, and the routine stops.
"""

from __future__ import annotations

import os
import random
import sqlite3
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Any, Literal

import httpx
import typer

from dw_collector import automation_state
from dw_collector import normalize as _normalize  # noqa: F401  (registers normalizers)
from dw_collector.cloud.schedule import Schedule
from dw_collector.envfile import load_env_file
from dw_collector.storage.journal import Journal
from dw_collector.ui_worker import (
    emulator,
    game_client,
    instances,
    load,
    profiles,
    scan_requests,
    touch,
)
from dw_collector.ui_worker import gaps as gaps_mod
from dw_collector.ui_worker import probe as probe_mod
from dw_collector.ui_worker import sweep as sweep_mod
from dw_collector.ui_worker import zoom as zoom_mod
from dw_collector.ui_worker.account_state import AccountState
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.adb import AdbClient, AdbError, list_devices, wait_for_serial
from dw_collector.ui_worker.guard import AdbGuardError, AdbPolicy
from dw_collector.ui_worker.idle import IdlePolicy
from dw_collector.ui_worker.instances import (
    COLLECTOR_WINDOW,
    SCAN_ONLY_COMMANDS,
    installed,
    is_scan_only,
)
from dw_collector.ui_worker.jobs import JOBS, ROUTINE_JOBS, Job, has_task, offered
from dw_collector.ui_worker.jobs import missing as lacking
from dw_collector.ui_worker.profiles import Profile, Rule, Settings
from dw_collector.ui_worker.routine import Routine
from dw_collector.ui_worker.runner import RoutineRunner
from dw_collector.ui_worker.scan_requests import ScanRequest

app = typer.Typer(no_args_is_help=True)

_SERIAL = typer.Option("--serial", help="target serial; must equal DW_ADB_COLLECTOR_SERIAL")
# envvar, because BlueStacks ships its own adb as HD-Adb.exe and does not put
# it on PATH. .env.example has asked for DW_ADB_EXECUTABLE since the ADB work
# landed; without this the variable was accepted and ignored, and every
# scheduled invocation had to repeat --adb or fail on a missing binary.
_ADB = typer.Option("--adb", envvar="DW_ADB_EXECUTABLE", help="path to adb executable")
_NOW = typer.Option("--now", help="asked for now: whatever its switch and timetable say")


#: Which scanning window this invocation drives, when one was named.
#:
#: None means "as before": run/screenshot/devices take the serial from the
#: environment, and probe/sweep resolve the window titled "collector". Naming
#: one (`--instance lostidas`, or DW_UI_INSTANCE) resolves THAT window by
#: title for every command, and AdbPolicy.resolved refuses any title not in
#: instances.COLLECTOR_WINDOWS — so this can never be pointed at the main
#: account.
_instance: str | None = None


@app.callback()
def _bootstrap(
    ctx: typer.Context,
    instance: Annotated[
        str | None,
        typer.Option(
            "--instance",
            envvar="DW_UI_INSTANCE",
            help="scanning window to drive (collector, pagoda, lostidas); default: as configured",
        ),
    ] = None,
) -> None:
    global _instance
    load_env_file()
    _instance = instance.strip() if instance and instance.strip() else None
    if (
        _instance is not None
        and is_scan_only(_instance)
        and ctx.invoked_subcommand not in SCAN_ONLY_COMMANDS
        and not _settings().profile(_instance).allowed
    ):
        allowed = ", ".join(sorted(SCAN_ONLY_COMMANDS))
        typer.echo(f"{_instance!r} is played by hand; only {allowed} run there", err=True)
        raise typer.Exit(code=2)


def _settings() -> Settings:
    """What the control program was told. Unreadable means nothing runs."""
    try:
        return profiles.load(profiles.state_dir())
    except profiles.ProfileError as exc:
        typer.echo(f"STOPPED: {exc}", err=True)
        raise typer.Exit(code=2) from exc


def _entered() -> frozenset[str]:
    """The windows entered in the control program; see instances.automatable."""
    return frozenset(_settings().profiles)


def _window() -> str:
    return (_instance or COLLECTOR_WINDOW).strip().lower()


def _policy_for_serial_commands(adb: str) -> AdbPolicy:
    """run/screenshot/devices: the environment's serial, unless a window was named."""
    if _instance is None:
        return AdbPolicy.from_env()
    try:
        return AdbPolicy.resolved(adb, collector_title=_instance, also=_entered())
    except AdbGuardError as exc:
        typer.echo(str(exc), err=True)
        raise typer.Exit(code=2) from exc


@app.command()
def devices(adb: Annotated[str, _ADB] = "adb") -> None:
    """List serials adb can see, and say which one automation would accept.

    Printing the policy's verdict here is the point: it is how the operator
    finds the collector serial without guessing, and how a misconfigured
    denylist surfaces before a routine runs rather than during one.
    """
    policy = _policy_for_serial_commands(adb)
    found = list_devices(adb)
    typer.echo(f"adb sees {len(found)} device(s):")
    for serial in found:
        try:
            policy.check_target(serial)
            verdict = "ALLOWED (collector)"
        except AdbGuardError as exc:
            verdict = f"refused — {exc}"
        typer.echo(f"  {serial}  {verdict}")
    if not found:
        typer.echo("  (none — is BlueStacks running and adb connected?)")


@app.command()
def screenshot(
    out: Annotated[Path, typer.Option(help="where to write the PNG")],
    serial: Annotated[str | None, _SERIAL] = None,
    adb: Annotated[str, _ADB] = "adb",
) -> None:
    """Pull a screenshot so routine coordinates can be read off a real screen."""
    policy = _policy_for_serial_commands(adb)
    try:
        target = policy.check_target(serial or policy.collector_serial)
    except AdbGuardError as exc:
        typer.echo(str(exc), err=True)
        raise typer.Exit(code=2) from exc
    AdbClient(policy=policy, serial=target, executable=adb).screenshot(out)
    typer.echo(f"wrote {out}")


@app.command()
def run(
    routine: Annotated[Path, typer.Option(exists=True, dir_okay=False)],
    serial: Annotated[str | None, _SERIAL] = None,
    db: Annotated[Path | None, typer.Option("--db", help="SQLite path")] = None,
    adb: Annotated[str, _ADB] = "adb",
    dry_run: Annotated[bool, typer.Option(help="print the taps, touch nothing")] = False,
    wait_for_device_seconds: Annotated[
        float,
        typer.Option(help="wait this long for the serial to appear before starting"),
    ] = 0.0,
) -> None:
    """Walk a routine, stopping at the first step that cannot be verified."""
    if _instance is not None and wait_for_device_seconds > 0 and not dry_run:
        # A NAMED WINDOW IS FOUND BY LOOKING, so at a cold boot it is simply
        # not there yet — resolving once would refuse seconds after logon. Look
        # again until the wait runs out. Every attempt is the full guarded
        # resolution; nothing is cached across attempts or relaxed by waiting.
        typer.echo(f"waiting up to {wait_for_device_seconds:.0f}s for window {_instance!r}")
        deadline = time.monotonic() + wait_for_device_seconds
        while True:
            policy = _policy_for_serial_commands(adb)
            try:
                target = policy.check_target(serial or policy.collector_serial)
                break
            except AdbGuardError as exc:
                if time.monotonic() >= deadline:
                    typer.echo(f"window {_instance!r} never became reachable: {exc}", err=True)
                    raise typer.Exit(code=2) from exc
                time.sleep(10)
    else:
        policy = _policy_for_serial_commands(adb)
        try:
            target = policy.check_target(serial or policy.collector_serial)
        except AdbGuardError as exc:
            typer.echo(str(exc), err=True)
            raise typer.Exit(code=2) from exc

    # Zero by default: a routine run by hand should fail immediately when the
    # emulator is not there, rather than appearing to hang. The cold start is
    # the only caller that passes a value, because it runs seconds after a boot
    # and BlueStacks is genuinely still starting.
    if wait_for_device_seconds > 0 and not dry_run:
        typer.echo(f"waiting up to {wait_for_device_seconds:.0f}s for {target}")
        if not wait_for_serial(target, timeout_seconds=wait_for_device_seconds, executable=adb):
            typer.echo(f"{target} never appeared", err=True)
            raise typer.Exit(code=2)

    plan = Routine.load(routine)
    idle = IdlePolicy.from_env()
    path = db or Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db"))
    journal = Journal(path)
    journal.init_db()
    try:
        client = AdbClient(policy=policy, serial=target, executable=adb, dry_run=dry_run)
        report = RoutineRunner(client, journal, idle=idle).run(plan)
    finally:
        journal.close()

    gate = f" idle>={idle.minimum_idle_seconds:.0f}s" if idle else ""
    typer.echo(f"routine={report.routine} serial={target}{gate}{' (dry run)' if dry_run else ''}")
    for step in report.steps:
        detail = f" saw={step.observed}" if step.observed else ""
        missing = f" MISSING={step.missing}" if step.missing else ""
        typer.echo(f"  {step.status:<11} {step.name}{detail}{missing}")
    if report.aborted_at:
        typer.echo(f"\nABORTED at {report.aborted_at!r}: {report.abort_reason}", err=True)
        raise typer.Exit(code=1)
    typer.echo("\nall steps verified")


def _resolve(adb: str) -> tuple[AdbPolicy, str]:
    try:
        policy = AdbPolicy.resolved(
            adb, collector_title=_instance or COLLECTOR_WINDOW, also=_entered()
        )
        target = policy.check_target(policy.collector_serial)
    except AdbGuardError as exc:
        typer.echo(str(exc), err=True)
        raise typer.Exit(code=2) from exc
    return policy, target


#: Step-ins from a clamped-out map before the zoom is expected to be right.
#:
#: Measured, not chosen: every live run has reached viewLvl 1 on the third,
#: with the first two silent because viewLvl 2 returns no tiles. Sending all
#: three without checking between them is what lets the whole setup cost ONE
#: journal wait instead of three.
ZOOM_STEPS = 3


def _blind_zoom(
    *,
    adb: str,
    policy: AdbPolicy,
    target: str,
    client: AdbClient,
    screen: zoom_mod.Screen,
    centre: tuple[float, float],
    steps: int = ZOOM_STEPS,
    label: str = "",
) -> None:
    """Clamp out, then step in `steps` times WITHOUT looking in between.

    CLAMP, STEP IN, AND CHECK — but check once at the end rather than after
    every step. The checking is what costs: a look at the journal is 40-90
    seconds because capture writes it that far behind the wire, and the old
    walk paid that up to three times before the probe had even started.

    Sending the steps blind is safe because the sequence is not a guess.
    Clamping out is reachable without counting, and from there every live run
    has landed on viewLvl 1 at the third step, the first two being silent
    because viewLvl 2 returns no tiles at all. The single read afterwards
    still confirms it, and still refuses if it did not happen.

    A couple of swipes after each step keep the camera moving so the client
    keeps asking for tiles; without them a step that DID reach a usable zoom
    would emit nothing and read as a step that did not.
    """
    prefix = f"{label}: " if label else ""
    typer.echo(f"{prefix}{target}: clamping out, then {steps} steps in")
    for _ in range(4):
        zoom_mod.send(adb, policy, target, zoom_mod.out_script(screen, centre, 300))
        time.sleep(1.0)
    cx, cy = centre
    for _ in range(steps):
        zoom_mod.send(adb, policy, target, zoom_mod.pinch_script(screen, centre, 200, 260))
        time.sleep(2.0)
        # There and back, so a camera against an edge still moves one way.
        for dx in (300, -300):
            client.swipe(int(cx + dx / 2), int(cy), int(cx - dx / 2), int(cy), duration_ms=1200)
            time.sleep(1.0)


def _measure(
    *,
    adb: str,
    policy: AdbPolicy,
    target: str,
    journal: Journal,
    client: AdbClient,
    screen: zoom_mod.Screen,
    centre: tuple[float, float],
    pixels: int,
    set_zoom: bool,
    swipe_ms: int = 1200,
) -> probe_mod.Probe:
    """Set the zoom and measure both axes, for ONE journal wait.

    The old shape asked the journal after every zoom step and after each probe
    axis — five waits at 40-90 seconds each, four to nine minutes before a
    single sweeping swipe. The waits were the cost, not the gestures.

    They are also all reads of the SAME stream. So everything is sent first
    and read once at the end, split by wall clock: the zoom steps, then the
    horizontal probe, then the vertical one. `captured_at` is wire time, which
    is what those boundaries are in.

    A sweep is still not offered a way to skip this. Skipping is how the silent
    failures get back in: a route planned from last week's numbers, run on a
    map somebody left at viewLvl 2, would swipe the whole way, see nothing go
    wrong, and collect not one tile.
    """
    mark = journal.watermark()
    since = datetime.now(UTC)

    if set_zoom:
        _blind_zoom(
            adb=adb, policy=policy, target=target, client=client, screen=screen, centre=centre
        )

    # STEP AWAY FROM THE WALL BEFORE MEASURING. The probe swipes one way,
    # repeatedly, because it is measuring a SIGN and so cannot cancel itself
    # out. A camera against the edge of the world does not move, so those
    # swipes emit nothing and the probe reads it as "the map is not on
    # screen" — which is what happened once, with the camera at 987,184
    # because the previous sweep had left it in the corner.
    cx, cy = centre
    for dx, dy in [(-300, 0)] * probe_mod.PROBE_SWIPES + [(0, -300)] * probe_mod.PROBE_SWIPES:
        client.swipe(
            int(cx + dx / 2),
            int(cy + dy / 2),
            int(cx - dx / 2),
            int(cy - dy / 2),
            duration_ms=swipe_ms,
        )
        time.sleep(0.8)

    bounds: dict[str, tuple[datetime, datetime]] = {}
    for name, delta in (("horizontal", (pixels, 0)), ("vertical", (0, pixels))):
        opened = datetime.now(UTC)
        typer.echo(f"{name}: {probe_mod.PROBE_SWIPES} swipes of {pixels}px")
        for _ in range(probe_mod.PROBE_SWIPES):
            client.swipe(
                int(cx + delta[0] / 2),
                int(cy + delta[1] / 2),
                int(cx - delta[0] / 2),
                int(cy - delta[1] / 2),
                duration_ms=swipe_ms,
            )
            time.sleep(1.2)
        bounds[name] = (opened, datetime.now(UTC))

    typer.echo("waiting for the journal, once")
    stream = probe_mod.settled(journal, mark, since, want=2, timeout=300.0)
    if len(stream) < 2:
        typer.echo(
            f"only {len(stream)} pan(s) reached the journal; is dw-capture running"
            " and is the world map the screen that is open?",
            err=True,
        )
        raise typer.Exit(code=1)

    measured: dict[str, probe_mod.AxisEffect] = {}
    for name, (opened, closed) in bounds.items():
        window = [v for v in stream if opened <= v.at <= closed]
        if len(window) < 2:
            typer.echo(
                f"{name}: {len(window)} pan(s) in its window — not enough to measure from",
                err=True,
            )
            raise typer.Exit(code=1)
        measured[name] = probe_mod.effect_of(window[0], window[-1], pixels, probe_mod.PROBE_SWIPES)
        typer.echo(
            f"  {name}: {window[0].x},{window[0].y} -> {window[-1].x},{window[-1].y}"
            f"  viewLvl={window[-1].view_lvl}  pans={len(window)}"
        )

    last = stream[-1]
    return probe_mod.Probe(
        horizontal=measured["horizontal"],
        vertical=measured["vertical"],
        view_lvl=last.view_lvl if last.view_lvl is not None else -1,
        at_x=last.x,
        at_y=last.y,
    )


def _report(result: probe_mod.Probe) -> None:
    for name, effect in (("horizontal", result.horizontal), ("vertical", result.vertical)):
        typer.echo(
            f"  {name:<10} drives map {effect.axis}"
            f"  {effect.tiles_per_pixel:+.4f} tiles/px"
            f"  (cross {effect.cross_tiles_per_pixel:+.4f})"
        )
    typer.echo(f"  camera     {result.at_x},{result.at_y}  viewLvl {result.view_lvl}")


def _open_journal(db: Path | None) -> Journal:
    journal = Journal(db or Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db")))
    journal.init_db()
    return journal


@app.command()
def probe(
    adb: Annotated[str, _ADB] = "adb",
    db: Annotated[Path | None, typer.Option("--db")] = None,
    screen_width: Annotated[int, typer.Option()] = 1080,
    screen_height: Annotated[int, typer.Option()] = 1920,
    pixels: Annotated[int, typer.Option(help="drag length per probe swipe")] = 400,
    set_zoom: Annotated[bool, typer.Option(help="clamp out and step back in first")] = True,
) -> None:
    """Measure what a swipe does to the map, here and now.

    Prints what a sweep would plan from, and refuses out loud when the answer
    is not something a sweep can use. Run it on its own before trusting a
    sweep, and KEEP HANDS OFF THE EMULATOR while it runs: a probe taken while
    somebody else is panning is exactly the contaminated measurement this
    whole approach exists to stop relying on.

    Slow on purpose. Capture writes the journal some tens of seconds behind
    the wire, so each half waits that out rather than pretending otherwise.
    """
    policy, target = _resolve(adb)
    screen = zoom_mod.Screen(width=screen_width, height=screen_height)
    centre = (screen_width / 2, screen_height * 0.47)
    journal = _open_journal(db)
    try:
        result = _measure(
            adb=adb,
            policy=policy,
            target=target,
            journal=journal,
            client=AdbClient(policy=policy, serial=target, executable=adb),
            screen=screen,
            centre=centre,
            pixels=pixels,
            set_zoom=set_zoom,
        )
    finally:
        journal.close()

    typer.echo("")
    _report(result)
    try:
        result.check()
    except probe_mod.ProbeError as exc:
        typer.echo(f"\nNOT SWEEPABLE: {exc}", err=True)
        raise typer.Exit(code=1) from exc
    typer.echo("\nsweepable")


@app.command()
def sweep(
    adb: Annotated[str, _ADB] = "adb",
    db: Annotated[Path | None, typer.Option("--db")] = None,
    screen_width: Annotated[int, typer.Option()] = 1080,
    screen_height: Annotated[int, typer.Option()] = 1920,
    max_swipes: Annotated[
        int | None, typer.Option(help="stop after this many swipes; for a bounded trial")
    ] = None,
    settle_seconds: Annotated[float, typer.Option(help="pause after each swipe")] = 3.0,
    check_every: Annotated[int, typer.Option(help="re-check the map this often, in swipes")] = 25,
    wait_for_idle_seconds: Annotated[
        float, typer.Option(help="wait this long for the operator to stop using the machine")
    ] = 900.0,
    fill_gaps: Annotated[
        int | None,
        typer.Option(help="sweep only what this server's map is still missing, not the whole map"),
    ] = None,
    quiet_from_minute: Annotated[
        int,
        typer.Option(help="stop once the clock passes this minute of the hour, for the :58 macro"),
    ] = 55,
    swipe_ms: Annotated[
        int,
        typer.Option(
            help="how long each swipe takes; shorter is a fling and travels further per swipe"
        ),
    ] = 1200,
    region: Annotated[
        str | None,
        typer.Option(help="sweep only this box, as x0,x1,y0,y1 — e.g. 400,700,300,600"),
    ] = None,
) -> None:
    """Sweep the map the collector is currently on, then say what it covered.

    THE MAP IT IS CURRENTLY ON. The server is the game's to choose and moving
    between server maps is a separate UI flow that does not exist yet, so this
    covers one server per run and the operator picks which by putting the
    collector there.

    The route is planned from a probe taken at the start, never from stored
    numbers — probe.py records the two live runs that disagreed about which
    axis a swipe even moves.

    IT DOES NOT TRUST ITSELF TO KEEP WORKING. Every `check_every` swipes it
    asks the journal whether pans are still arriving and still at viewLvl 1,
    and stops when they are not. A sweep whose map got closed, or whose zoom
    drifted to the level that returns no tiles, would otherwise finish its
    whole route and report success over ground it never read.
    """
    policy, target = _resolve(adb)
    screen = zoom_mod.Screen(width=screen_width, height=screen_height)
    centre = (screen_width / 2, screen_height * 0.47)
    journal = _open_journal(db)
    client = AdbClient(policy=policy, serial=target, executable=adb)
    idle = IdlePolicy.from_env()
    started = journal.watermark()
    since = datetime.now(UTC)
    done = 0
    seen: list[probe_mod.Viewport] = []

    # WAIT FOR THE MACHINE, DO NOT REFUSE IT. The idle gate is there so a
    # half-hour sweep yields when the operator comes back — but checked before
    # the first swipe it can never pass, because the operator has just typed
    # the command that started it. The first real run measured both axes over
    # five minutes and then quit having swiped nothing: "idle 34s < 60s".
    #
    # Waiting also covers the probe, which drives the device just as hard and
    # was doing so while the machine was still in use.
    if idle is not None:
        deadline = time.monotonic() + wait_for_idle_seconds
        state = idle.contends()
        if not state.is_idle:
            typer.echo(
                f"waiting up to {wait_for_idle_seconds:.0f}s for the machine to go idle"
                f" ({state.reason})"
            )
        while not state.is_idle and time.monotonic() < deadline:
            time.sleep(5.0)
            state = idle.contends()
        if not state.is_idle:
            typer.echo(f"still in use after {wait_for_idle_seconds:.0f}s: {state.reason}", err=True)
            journal.close()
            raise typer.Exit(code=1)

    try:
        result = _measure(
            adb=adb,
            policy=policy,
            target=target,
            journal=journal,
            client=client,
            screen=screen,
            centre=centre,
            pixels=400,
            set_zoom=True,
            swipe_ms=swipe_ms,
        )
        typer.echo("")
        _report(result)
        try:
            result.check()
        except probe_mod.ProbeError as exc:
            typer.echo(f"\nNOT SWEEPABLE: {exc}", err=True)
            raise typer.Exit(code=1) from exc

        targets: list[tuple[tuple[int, int, int, int] | None, sweep_mod.SweepPlan]] = []
        box: tuple[int, int, int, int] | None = None
        if region is not None:
            # A WHOLE MAP DOES NOT FIT IN FIVE MINUTES and pretending otherwise
            # is how a partial sweep gets read as a complete one. 162 pans is
            # the floor for 1000x1000 at a 71x140 viewport, and that is with
            # perfect packing; the budget buys about two thirds of it. Naming a
            # box is how a five-minute answer becomes a complete one about the
            # ground that matters.
            try:
                x0, x1, y0, y1 = (int(part) for part in region.split(","))
            except ValueError as exc:
                typer.echo(f"--region wants x0,x1,y0,y1 — got {region!r}", err=True)
                raise typer.Exit(code=2) from exc
            box = (x0, x1, y0, y1)
            typer.echo(f"region: x {x0}..{x1}  y {y0}..{y1}")
        if fill_gaps:
            # A CELL IS COVERED BY ONE VIEWPORT, NOT BY A SWEEP. The coverage
            # view asks whether some pan's window contained the cell's centre,
            # and the window is 71 x 140 tiles — so filling a gap is arriving
            # somewhere once, within 35 tiles across and 70 down.
            #
            # This used to plan a padded box and sweep it, and three passes
            # showed how that goes: the box needs padding, the padding needs a
            # margin, the margin needs the landing point, and each correction
            # opened the next while the same cells stayed unread. The last one
            # ran 105 swipes over y 25..974 for two regions inside y 550..949
            # and gained one cell.
            #
            # AND IT LOOKS AT WHERE IT LANDED. Open-loop hops assumed each one
            # arrived and chained from the target rather than the position, so
            # a systematic error compounded: a run aimed at three cells landed
            # +111 tiles off in x on two of them while y was out by 0 and -5.
            # The horizontal measurement is still low by about a third, which
            # no amount of arithmetic here can know — but one look at the
            # journal can.
            missed = sorted(gaps_mod.missing_cells(journal.conn, fill_gaps))
            typer.echo(f"\n{len(missed)} cells never covered on {fill_gaps}")
            filled = 0
            for gx, gy in missed:
                point = (
                    gx * gaps_mod.CELL + gaps_mod.CELL // 2,
                    gy * gaps_mod.CELL + gaps_mod.CELL // 2,
                )
                at = (result.at_x, result.at_y)
                for attempt in range(1, 4):
                    if (
                        abs(at[0] - point[0]) <= sweep_mod.REACH_X
                        and abs(at[1] - point[1]) <= sweep_mod.REACH_Y
                    ):
                        typer.echo(f"  {point[0]},{point[1]}: reached (at {at[0]},{at[1]})")
                        filled += 1
                        break
                    hop = sweep_mod.approach(
                        at,
                        point,
                        result.horizontal.tiles_per_pixel,
                        result.vertical.tiles_per_pixel,
                        result.horizontal.axis,
                        screen_width=screen_width,
                        screen_height=screen_height,
                    )
                    typer.echo(
                        f"  {point[0]},{point[1]}: try {attempt} from {at[0]},{at[1]}"
                        f" — {len(hop)} swipes"
                    )
                    mark = journal.watermark()
                    hop_since = datetime.now(UTC)
                    for step in hop:
                        client.swipe(
                            step.from_x, step.from_y, step.to_x, step.to_y, duration_ms=swipe_ms
                        )
                        done += 1
                        time.sleep(settle_seconds)
                    arrived = probe_mod.settled(journal, mark, hop_since, want=1, timeout=150.0)
                    if not arrived:
                        typer.echo("    no pan came back; giving up on this cell", err=True)
                        break
                    at = (arrived[-1].x, arrived[-1].y)
            typer.echo(f"\nswipes={done} reached {filled}/{len(missed)} cells")
            typer.echo(
                "world_sweep_coverage has the verdict once sync catches up;"
                " reaching a cell's centre is what makes it covered."
            )
            journal.close()
            return
        else:
            targets.append(
                (
                    None,
                    sweep_mod.plan_from_probe(
                        result.horizontal.tiles_per_pixel,
                        result.vertical.tiles_per_pixel,
                        result.horizontal.axis,
                        # WHERE THE CAMERA ACTUALLY IS. The route marches one way
                        # along its rows and one way down them, so it only sweeps
                        # the map if it starts at the corner it marches away from;
                        # from the position the probe reported here once, the same
                        # 466 swipes would have covered 72 of 400 cells and spent
                        # the rest against an edge.
                        start=(result.at_x, result.at_y),
                        screen_width=screen_width,
                        screen_height=screen_height,
                        region=box,
                    ),
                )
            )

        plan = targets[0][1]
        every = [(region, step) for region, target in targets for step in target.swipes]
        route = every if max_swipes is None else every[:max_swipes]
        minutes = len(route) * (settle_seconds + 0.6) / 60
        typer.echo(
            f"\nplan: {len(targets)} route(s) from {result.at_x},{result.at_y},"
            f" first is {plan.homing} homing + {plan.rows} rows x {plan.per_row}"
            f" — {len(every)} swipes total ({len(route)} to run, about {minutes:.0f} min)"
        )

        pending = list(route)
        index = 0
        needs_rezoom = False
        while pending:
            box, step = pending.pop(0)
            index += 1
            if policy.kill_switch_engaged():
                typer.echo(f"\nkill switch engaged after {done} swipes", err=True)
                break
            # THE MACRO OWNS THE TOP OF THE HOUR. Something else drives this
            # emulator at :58, and a sweep runs long enough to still be going
            # when it arrives — the two would fight over one screen and both
            # would lose.
            #
            # It stands down and comes back rather than giving up. A sweep of
            # a whole server is half an hour against a 55-minute window, so
            # ending at the boundary would leave a run started at :40 with a
            # quarter of the map done and no way to finish it in one go.
            if datetime.now().minute >= quiet_from_minute:
                typer.echo(
                    f"\n  :{datetime.now().minute:02d} — standing down for the macro after"
                    f" {done} swipes; resuming after the hour"
                )
                while datetime.now().minute >= quiet_from_minute:
                    time.sleep(20.0)
                # The macro drove the emulator while this waited, so the zoom
                # and the camera are wherever it left them. Putting this swipe
                # back and forcing a reset runs the same recovery the drift
                # path uses — which is what makes waiting safe rather than
                # merely convenient.
                pending = [(box, step), *pending]
                index = check_every - 1
                needs_rezoom = True
                continue
            # A sweep runs for half an hour, long enough that the operator
            # comes back partway through. `contends` rather than `evaluate`:
            # the fight is over the emulator's window, not the machine, and
            # gating on the whole machine going quiet made the sweep
            # unrunnable — six minutes of probe, seven swipes, "idle 0s".
            if idle is not None:
                state = idle.contends()
                if not state.is_idle:
                    typer.echo(f"\nstopped after {done} swipes: {state.reason}")
                    break
            client.swipe(step.from_x, step.from_y, step.to_x, step.to_y, duration_ms=swipe_ms)
            done += 1
            time.sleep(settle_seconds)
            if index % check_every == 0:
                recent = probe_mod.parse_viewports(
                    journal.payloads_after(started, sweep_mod.MAP_COMMAND, since)
                )
                levels = {v.view_lvl for v in recent[-5:]}
                typer.echo(
                    f"  {index}/{len(route)}  pans so far {len(recent)}"
                    f"  viewLvl {sorted(x for x in levels if x is not None)}"
                )
                if needs_rezoom or (recent and probe_mod.SWEEP_VIEW_LEVEL not in levels):
                    # THE ZOOM DRIFTS. One run reached swipe 1,350 and found
                    # the map back at viewLvl 0. Stopping there was safe but
                    # threw away the rest of the route for a condition that
                    # can simply be corrected.
                    needs_rezoom = False
                    typer.echo("\n  resetting the zoom and re-planning this region")
                    # The zoom walk is not separable from the measurement any
                    # more: both are answered by one read of the same stream.
                    # Re-measuring here is not waste — the camera has moved and
                    # the zoom has changed, so the numbers are stale anyway.
                    try:
                        again = _measure(
                            adb=adb,
                            policy=policy,
                            target=target,
                            journal=journal,
                            client=client,
                            screen=screen,
                            centre=centre,
                            pixels=400,
                            set_zoom=True,
                            swipe_ms=swipe_ms,
                        )
                        again.check()
                    except (typer.Exit, probe_mod.ProbeError):
                        typer.echo(
                            f"\ncould not get back to a zoom that returns tiles;"
                            f" stopping after {done} swipes rather than sweeping blind",
                            err=True,
                        )
                        break
                    result = again
                    landed = probe_mod.Viewport(
                        at=datetime.now(UTC),
                        x=again.at_x,
                        y=again.at_y,
                        view_lvl=again.view_lvl,
                        objects=0,
                    )
                    # RE-PLAN, DO NOT JUST CONTINUE. Setting the zoom pans the
                    # camera — that is what pinch does here — so the rest of a
                    # route planned from the old position would sweep the
                    # wrong ground while reporting every swipe. The device has
                    # not changed, so the measured axes still hold; only the
                    # starting point has moved.
                    replanned = sweep_mod.plan_from_probe(
                        result.horizontal.tiles_per_pixel,
                        result.vertical.tiles_per_pixel,
                        result.horizontal.axis,
                        start=(landed.x, landed.y),
                        screen_width=screen_width,
                        screen_height=screen_height,
                        region=box,
                    )
                    remaining = [(r, st) for r, st in pending if r != box]
                    pending = [(box, st) for st in replanned.swipes] + remaining
                    typer.echo(
                        f"  re-planned from {landed.x},{landed.y}:"
                        f" {len(replanned.swipes)} swipes for this region,"
                        f" {len(remaining)} after it"
                    )

        seen = probe_mod.parse_viewports(
            journal.payloads_after(started, sweep_mod.MAP_COMMAND, since)
        )
    finally:
        journal.close()

    typer.echo(f"\nswipes={done} pans={len(seen)}")
    box = sweep_mod.covered([(v.x, v.y) for v in seen])
    if box is None:
        typer.echo("no pans at all — nothing was covered", err=True)
        raise typer.Exit(code=1)
    typer.echo(f"camera visited x {box[0]}..{box[1]}  y {box[2]}..{box[3]}")
    typer.echo(
        "\nwhat was actually covered is world_sweep_coverage, once sync catches up."
        " The box above is where the camera went, which is not the same claim."
    )


def _parse_servers(spec: str) -> list[int]:
    """ "566-588" or "580,581,590-592" -> the server ids, in order."""
    out: list[int] = []
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        low, _, high = part.partition("-")
        first, last = int(low), int(high or low)
        if last < first:
            msg = f"backwards range {part!r}"
            raise ValueError(msg)
        out.extend(range(first, last + 1))
    return list(dict.fromkeys(out))


#: Rows from the end in which the newest packet is looked for: files are read in
#: order, so it is among the last few, and a busy minute writes a few hundred.
CAUGHT_UP_ROWS = 1_000


def _journal_caught_up(journal: Journal, until: datetime, timeout: float) -> bool:
    """Wait until the journal holds packets captured at or after `until`.

    Capture writes the journal tens of seconds behind the wire (dumpcap closes
    a file every 15s and ingest reads it a little later), so checking where
    jumps landed straight after the last one would read their absence.

    Only the newest rows are asked: captured_at has no index, so a max over the
    table reads all of it. On the mini PC's 98 GB journal (2026-12-23) that took
    minutes, saw only what was there when it began, and called a journal that
    was half a minute behind "not caught up".
    """
    deadline = time.monotonic() + timeout
    while True:
        row = journal.conn.execute(
            "select max(captured_at) from (select captured_at from raw_observations"
            " order by rowid desc limit ?)",
            (CAUGHT_UP_ROWS,),
        ).fetchone()
        latest = row[0] if row else None
        if latest and datetime.fromisoformat(str(latest)) >= until:
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(5.0)


@app.command("goto-sweep")
def goto_sweep(
    servers: Annotated[
        str, typer.Option(help="which servers, e.g. 566-588 or 580,581")
    ] = "566-588",
    adb: Annotated[str, _ADB] = "adb",
    db: Annotated[Path | None, typer.Option("--db")] = None,
    max_jumps: Annotated[
        int | None, typer.Option(help="stop after this many jumps; for a bounded trial")
    ] = None,
    wait_for_idle_seconds: Annotated[
        float, typer.Option(help="wait this long for the operator to stop using the machine")
    ] = 900.0,
    quiet_from_minute: Annotated[
        int,
        typer.Option(help="stand down past this minute of the hour, for the :58 macro"),
    ] = 55,
    shots: Annotated[
        Path | None,
        typer.Option(help="where to save an unrecognised screen; default beside the journal"),
    ] = None,
    verify_seconds: Annotated[
        float, typer.Option(help="how long to wait for the journal to show where the jumps landed")
    ] = 240.0,
    unknown_screen_retries: Annotated[
        int, typer.Option(help="times to wait out a screen nothing here can close before stopping")
    ] = 3,
    unknown_screen_wait: Annotated[
        float, typer.Option(help="seconds to wait before looking at an unknown screen again")
    ] = 180.0,
) -> None:
    """Visit every server's map through the game's own position box.

    Each jump types a server, X and Y into the game's "World" window and
    presses Go, so every request is the client's own. Seventy jumps cover a
    server (goto.py), and where each one landed is read back from the journal
    afterwards: a jump counts when a viewLvl 1 viewport with tiles in it came
    back within reach of its target. Jumps that did not are tried once more.

    A popup is closed only with something known to close (goto_screen.py).
    A screen nothing here recognises is NOT tapped: the run waits
    `--unknown-screen-wait` and looks again, up to `--unknown-screen-retries`
    times in a row, because the game's own dialogs (reconnecting, loading)
    often clear by themselves. Then it stops, screenshots saved. It also
    yields to an operator at the emulator and stops on the kill switch.
    """
    from dw_collector.ui_worker import goto as goto_mod
    from dw_collector.ui_worker.goto_screen import GotoScreen, ScreenError

    try:
        wanted = _parse_servers(servers)
    except ValueError as exc:
        typer.echo(f"--servers: {exc}", err=True)
        raise typer.Exit(code=2) from exc
    if not wanted:
        typer.echo("--servers names no server", err=True)
        raise typer.Exit(code=2)

    policy, target = _resolve(adb)
    journal = _open_journal(db)
    client = AdbClient(policy=policy, serial=target, executable=adb)
    journal_path = Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db"))
    shot_dir = shots or journal_path.parent / "ui-shots"
    screen = GotoScreen(client, shots=shot_dir)
    idle = IdlePolicy.from_env()

    if idle is not None:
        deadline = time.monotonic() + wait_for_idle_seconds
        state = idle.contends()
        while not state.is_idle and time.monotonic() < deadline:
            time.sleep(5.0)
            state = idle.contends()
        if not state.is_idle:
            typer.echo(f"still in use after {wait_for_idle_seconds:.0f}s: {state.reason}", err=True)
            journal.close()
            raise typer.Exit(code=1)

    plan = goto_mod.plan(wanted)
    if max_jumps is not None:
        plan = plan[:max_jumps]
    typer.echo(
        f"{target}: {len(plan)} jumps over {len(wanted)} server(s),"
        f" {len(goto_mod.plan_server(0))} a server; a landing counts within"
        f" +-{goto_mod.TOLERANCE_X} x and +-{goto_mod.TOLERANCE_Y} y"
    )

    started = journal.watermark()
    since = datetime.now(UTC)
    refused: set[int] = set()
    aborted: str | None = None

    def run(targets: list[goto_mod.Target]) -> list[goto_mod.Target]:
        """Jump to each target; return the ones jumped to."""
        nonlocal aborted
        done: list[goto_mod.Target] = []
        current: int | None = None
        for index, spot in enumerate(targets, 1):
            if policy.kill_switch_engaged():
                aborted = "kill switch engaged"
                break
            if datetime.now().minute >= quiet_from_minute:
                typer.echo(f"  {datetime.now():%H:%M:%S} standing down for the macro")
                while datetime.now().minute >= quiet_from_minute:
                    time.sleep(20.0)
                # The macro drove the emulator meanwhile; the window's State
                # prefill is wherever it left the camera, so type it again.
                current = None
            if idle is not None and not idle.contends().is_idle:
                # YIELD, THEN COME BACK. A run is hours long and the operator
                # glancing at the emulator for a minute should not cost the
                # rest of it - but neither may the sweep fight them for the
                # screen. Whatever they did moved the camera, so the next jump
                # starts from ready() and types the server again.
                typer.echo(f"  {datetime.now():%H:%M:%S} pausing: {idle.contends().reason}")
                deadline = time.monotonic() + wait_for_idle_seconds
                state = idle.contends()
                while not state.is_idle and time.monotonic() < deadline:
                    time.sleep(10.0)
                    state = idle.contends()
                if not state.is_idle:
                    aborted = (
                        f"operator still active after {wait_for_idle_seconds:.0f}s - {state.reason}"
                    )
                    break
                typer.echo(f"  {datetime.now():%H:%M:%S} resuming")
                current = None
            if spot.server in refused:
                continue
            went: bool | None = None
            unknown = 0
            while went is None and aborted is None:
                try:
                    went = screen.jump(spot, current_server=current)
                except ScreenError as exc:
                    unknown += 1
                    if unknown > unknown_screen_retries:
                        aborted = str(exc)
                        break
                    typer.echo(
                        f"  {datetime.now():%H:%M:%S} unknown screen ({exc});"
                        f" looking again in {unknown_screen_wait:.0f}s"
                        f" [{unknown}/{unknown_screen_retries}]"
                    )
                    # Whatever popped up may have moved the camera or the
                    # window's State prefill; start this jump from scratch.
                    current = None
                    deadline = time.monotonic() + unknown_screen_wait
                    while time.monotonic() < deadline:
                        if policy.kill_switch_engaged():
                            aborted = "kill switch engaged"
                            break
                        time.sleep(5.0)
                except (AdbError, OSError) as exc:
                    aborted = f"adb: {exc}"
            if aborted is not None or went is None:
                break
            if not went:
                refused.add(spot.server)
                typer.echo(f"  {spot.server}: the client would not go there - skipping this server")
                current = None
                continue
            current = spot.server
            done.append(spot)
            if index % 10 == 0 or index == len(targets):
                typer.echo(
                    f"  {datetime.now():%H:%M:%S} {index}/{len(targets)}"
                    f"  at {spot.server} ({spot.x},{spot.y})"
                )
        return done

    def landings() -> list[goto_mod.Landing]:
        return goto_mod.parse_landings(journal.payloads_after(started, goto_mod.MAP_COMMAND, since))

    try:
        jumped = run(plan)
        if jumped and not _journal_caught_up(journal, datetime.now(UTC), verify_seconds):
            typer.echo(f"journal did not catch up within {verify_seconds:.0f}s", err=True)
        missed = goto_mod.unreached(jumped, landings())
        if missed and aborted is None:
            typer.echo(f"\n{len(missed)} jump(s) not confirmed; trying them once more")
            again = run(missed)
            if again:
                _journal_caught_up(journal, datetime.now(UTC), verify_seconds)
            missed = goto_mod.unreached(jumped, landings())
        seen = landings()
    finally:
        journal.close()

    typer.echo("")
    for server in wanted:
        mine = [t for t in jumped if t.server == server]
        if server in refused:
            typer.echo(f"  {server}: refused by the client (outside the cluster?)")
        elif not mine:
            typer.echo(f"  {server}: not reached")
        else:
            lost = [t for t in missed if t.server == server]
            note = "  wrong zoom" if goto_mod.wrong_zoom(seen, server) else ""
            typer.echo(f"  {server}: {len(mine) - len(lost)}/{len(mine)} landed{note}")
    if aborted:
        typer.echo(f"\nSTOPPED: {aborted}", err=True)
        raise typer.Exit(code=1)
    if missed:
        typer.echo(f"\n{len(missed)} jump(s) never confirmed", err=True)
        raise typer.Exit(code=1)
    typer.echo("\nevery jump landed")


#: camp and alliance take 12 to 45 s.
CHORE_BUDGET_SECONDS = 300.0
#: Trucks took up to 301 s before the rests between their batches, a minute in all.
CHORE_BUDGETS = {"trucks": 360.0}
#: Less than this before the scan macro is not worth starting in.
CHORE_MIN_SECONDS = 120.0
#: Capture writes the journal 25 to 35 s behind the game.
JOURNAL_PATIENCE_SECONDS = 90.0
#: The server the collector account lives on.
HOME_SERVER = 580
#: Two days of journal rows or so (400,000 were 22 h on 2026-12-23); the siege's
#: time comes with every login.
SIEGE_LOOKBACK_ROWS = 1_000_000
#: How long a chore waits for the one before it to let go of the screen. A map of
#: the kill day may hold it for DUEL_MAP_BUDGET and the way home, 250 s.
CHORE_LOCK_SECONDS = 300.0


@contextmanager
def _one_chore_at_a_time(path: Path, wait: float) -> Iterator[None]:
    """Hold the screen for this chore; raise sqlite3.OperationalError if it stays taken.

    An SQLite write lock, because it works on every host and the operating
    system drops it when the holder dies, so a killed run leaves nothing stale.
    """
    lock = sqlite3.connect(path, timeout=wait, isolation_level=None)
    try:
        lock.execute("BEGIN EXCLUSIVE")
        with load.sampled(path.parent):
            yield
    finally:
        lock.close()


def _screen_lock(state_dir: Path) -> Path:
    """The lock for the window this run drives: each window is a screen of its own."""
    window = _window()
    return state_dir / (
        "chores.lock.db" if window == COLLECTOR_WINDOW else f"chores-{window}.lock.db"
    )


def _closed(window: str) -> str | None:
    """Why nothing is to be done on a window that is closed, or None if it is not.

    Somebody closed BlueStacks: that is a rest, not a fault of what was to run.
    """
    return (
        f"BlueStacks window {window!r} is closed: resting" if instances.is_closed(window) else None
    )


def _open_for(name: str, now: bool) -> bool:
    """Whether the window is there for a scan. One asked for (`now`) ends as a
    failure without it, or it would pass for done."""
    why = _closed(_window())
    if why is None:
        return True
    typer.echo(f"{name}: {why}", err=now)
    if now:
        raise typer.Exit(code=2)
    return False


def _game_is_up(client: AdbClient) -> bool:
    """False too when the emulator does not answer: it may be closing."""
    try:
        return client.is_running(game_client.PACKAGE)
    except (AdbError, subprocess.TimeoutExpired):
        return False


def _can_be_seen(client: AdbClient) -> bool:
    """Whether the game runs and its picture is there. Without either, what a
    routine did not find on the screen is no fault of the routine."""
    try:
        return _game_is_up(client) and not emulator.looks_black(client)
    except (AdbError, subprocess.TimeoutExpired):
        return False


def _seconds_to_scan(now: datetime) -> float:
    """Time until the hourly BlueStacks scan macro needs the screen; 0 while it does.

    It starts at :03 and took up to 9 min 45 s (2026-12-22), so :02 to :13 is
    its own. A macro cannot be seen from here; the minutes are what keeps two
    hands off one screen.
    """
    if 2 <= now.minute < 13:
        return 0.0
    return float(((62 - now.minute) % 60) * 60 - now.second)


def _free_seconds(now: datetime) -> float:
    """The same for this window: only the collector's screen has that hourly scan,
    and only while its switch is on and it has no timetable of its own."""
    profile = _settings().profile(_window())
    rule = profile.rule("map-scan")
    if _window() != COLLECTOR_WINDOW or not rule.on or rule.own_timetable:
        return 3600.0
    return _seconds_to_scan(now)


def _switched_on(name: str, now: bool) -> bool:
    """Whether this scan may run. `now`: asked for by a person or by the runner,
    else it is a Windows task on its own clock, which the switch holds back."""
    settings, window = _settings(), _window()
    if (why := profiles.refusal(settings, window, JOBS[name])) is not None:
        typer.echo(f"{name}: {why}", err=True)
        if now:
            raise typer.Exit(code=2)
        return False
    rule = settings.profile(window).rule(name)
    if now:
        return True
    if (why := profiles.resting(settings, profiles.state_dir())) is not None:
        typer.echo(f"{name}: {why}")
        return False
    if rule.on and not rule.own_timetable:
        with closing(Schedule(profiles.state_dir() / f"auto-{window}.db")) as history:
            back = history.back_at(f"scan:{name}")
        if datetime.now() >= back:
            return True
        typer.echo(f"{name}: taken out of the queue until {back:%m-%d %H:%M}")
        return False
    typer.echo(f"{name}: {'has its own timetable' if rule.on else 'switched off'}")
    return False


class _StoppedError(typer.Exit):
    """Ends the command as a failure, and says why in the control program."""

    def __init__(self, why: str) -> None:
        super().__init__(code=1)
        self.why = why


class _Run:
    """One scan in the schedule file, for the control program to show."""

    def __init__(self, path: Path, name: str) -> None:
        self.path, self.name = path, name
        #: What came of it, in a few words.
        self.detail = ""

    def began(self) -> None:
        """To be called once the scan has the screen."""
        with closing(Schedule(self.path)) as history:
            history.started(self.name, time.time())

    def ended(self, *, ok: bool) -> None:
        with closing(Schedule(self.path)) as history:
            history.record(self.name, time.time(), ok=ok, detail=self.detail)


@contextmanager
def _recorded(name: str) -> Iterator[_Run]:
    """Keep how a scan ended, for the control program to show."""
    run, ok = _Run(profiles.state_dir() / f"auto-{_window()}.db", f"scan:{name}"), False
    try:
        yield run
        ok = True
    except _StoppedError as exc:
        run.detail = exc.why
        raise
    except typer.Exit:
        raise
    except Exception as exc:
        run.detail = str(exc)
        raise
    finally:
        run.ended(ok=ok)


@app.command()
def chore(
    name: Annotated[str, typer.Argument(help="alliance, camp, trucks, centers or rankings")],
    adb: Annotated[str, _ADB] = "adb",
    wait_for_idle_seconds: Annotated[
        float, typer.Option(help="wait this long for the operator to stop using the machine")
    ] = 120.0,
    shots: Annotated[
        Path | None,
        typer.Option(help="where to save an unrecognised screen; default beside the journal"),
    ] = None,
    jitter: Annotated[
        float, typer.Option(help="wait a random time up to this many seconds first")
    ] = 0.0,
    enable: Annotated[
        bool, typer.Option("--enable", help="switch steps back on that failures switched off")
    ] = False,
    now: Annotated[bool, _NOW] = False,
) -> None:
    """Do one in-game chore by looking at the screen before every tap.

    Replaces the BlueStacks macros of the same purpose; see chores.py. Take the
    macro off the BlueStacks schedule before scheduling this, or both will tap.

    A step that fails three runs in a row is switched off (ADR-0003) until
    somebody has looked at the saved screens and passes --enable. A game that is
    not running counts against no step, and a closed window is left alone.
    """
    from dw_collector.ui_worker.reads import COMMANDS

    if name not in COMMANDS:
        typer.echo(f"unknown chore {name!r}; one of: {', '.join(COMMANDS)}", err=True)
        raise typer.Exit(code=2)
    if JOBS[name].collector_only and _window() != COLLECTOR_WINDOW:
        typer.echo(f"{name} runs on the collector only, not {_instance!r} (ADR-0003)", err=True)
        raise typer.Exit(code=2)
    if not _switched_on(name, now) or not _open_for(name, now):
        return
    policy, target = _resolve(adb)
    client = AdbClient(policy=policy, serial=target, executable=adb)
    time.sleep(random.uniform(0.0, jitter))
    state_dir = Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db")).parent
    state_dir.mkdir(parents=True, exist_ok=True)
    try:
        with (
            _recorded(name) as run,
            _one_chore_at_a_time(_screen_lock(state_dir), CHORE_LOCK_SECONDS),
        ):
            run.began()
            _wait_for_idle(wait_for_idle_seconds)
            run.detail = _do_chore(client, name, state_dir, shots or state_dir / "ui-shots", enable)
    except sqlite3.OperationalError as exc:
        typer.echo(f"STOPPED: another chore has the screen, or the state files: {exc}", err=True)
        raise typer.Exit(code=1) from exc


#: Two servers take about 7 minutes.
MAP_SCAN_BUDGET_SECONDS = 540.0
FRESH_LOOKBACK_ROWS = 100_000


def _map_scan_budget(now: datetime) -> float:
    """Seconds the scan may take: a run from :03 stops at :12, however late it began.

    After that come the last look at the journal and the way home, and the
    truck chore wants the screen at :14.
    """
    if now.minute >= 12:
        return MAP_SCAN_BUDGET_SECONDS
    return min(MAP_SCAN_BUDGET_SECONDS, float((12 - now.minute) * 60 - now.second))


@app.command("map-scan")
def map_scan(
    servers: Annotated[
        str | None,
        typer.Option(help="which servers, e.g. 579,580; default: as in the control program"),
    ] = None,
    adb: Annotated[str, _ADB] = "adb",
    db: Annotated[Path | None, typer.Option("--db")] = None,
    wait_for_idle_seconds: Annotated[
        float, typer.Option(help="wait this long for the operator to leave the emulator")
    ] = 120.0,
    verify_seconds: Annotated[
        float, typer.Option(help="how long to wait for the journal to show what was read")
    ] = 90.0,
    jitter: Annotated[
        float, typer.Option(help="wait a random time up to this many seconds first")
    ] = 0.0,
    skip_fresh_minutes: Annotated[
        float, typer.Option(help="leave out a server read whole within this many minutes")
    ] = 0.0,
    now: Annotated[bool, _NOW] = False,
) -> None:
    """Read whole server maps by tapping the minimap; see map_scan.py.

    Replaces the BlueStacks macros 579_580_scan and 579580_scan. Take both off
    the BlueStacks schedule before scheduling this, or both will tap.

    Two windows share the work: `--instance pagoda map-scan --servers 579`, and
    the collector with --skip-fresh-minutes. When Pagoda is closed, in use or
    fails, 579 is not fresh and the collector reads it as before.

    What was read is judged from the journal, not from the taps. There is no
    switch-off after repeated failures, unlike `chore`: this only looks, and a
    stopped capture would otherwise turn it off for good.
    """
    if not _switched_on("map-scan", now) or not _open_for("map-scan", now):
        return
    if servers is None:
        profile = _settings().profile(_window())
        own = (profile.account.server,) if profile.account.server else ()
        wanted = list(profile.scan_servers or own)
    else:
        try:
            wanted = _parse_servers(servers)
        except ValueError as exc:
            typer.echo(f"--servers: {exc}", err=True)
            raise typer.Exit(code=2) from exc
    if not wanted:
        typer.echo("no server is named to scan", err=True)
        raise typer.Exit(code=2)
    policy, target = _resolve(adb)
    client = AdbClient(policy=policy, serial=target, executable=adb)
    time.sleep(random.uniform(0.0, jitter))
    state_dir = Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db")).parent
    journal = _open_journal(db)
    try:
        with (
            _recorded("map-scan") as run,
            _one_chore_at_a_time(_screen_lock(state_dir), CHORE_LOCK_SECONDS),
        ):
            run.began()
            fresh = _fresh_servers(journal, wanted, skip_fresh_minutes)
            for server in fresh:
                typer.echo(f"  --   {server}: read whole within {skip_fresh_minutes:.0f} min")
            wanted = [server for server in wanted if server not in fresh]
            if not wanted:
                run.detail = "read a short while ago"
                return
            with _scan_watch(wait_for_idle_seconds) as in_use:
                run.detail = _do_map_scan(
                    client, wanted, journal, state_dir / "ui-shots", verify_seconds, in_use
                )
    except sqlite3.OperationalError as exc:
        typer.echo(f"STOPPED: a chore has the screen, or the state files: {exc}", err=True)
        raise typer.Exit(code=1) from exc
    except (AdbGuardError, AdbError, OSError, subprocess.TimeoutExpired) as exc:
        typer.echo(f"STOPPED: {exc}", err=True)
        raise typer.Exit(code=1) from exc
    finally:
        journal.close()


def _fresh_servers(journal: Journal, servers: list[int], minutes: float) -> list[int]:
    """The servers whose every place was read in the last `minutes`, by any window."""
    from dw_collector.ui_worker import goto as goto_mod
    from dw_collector.ui_worker import map_scan as scan_mod

    if minutes <= 0:
        return []
    since = datetime.now(UTC) - timedelta(minutes=minutes)
    # 18,000 rows an hour on 2026-12-23; the floor only keeps the read short.
    mark = max(0, journal.watermark() - FRESH_LOOKBACK_ROWS)
    seen = goto_mod.parse_landings(journal.payloads_after(mark, goto_mod.MAP_COMMAND, since))
    return [s for s in servers if not scan_mod.unread(scan_mod.places(s), seen)]


def _do_map_scan(
    client: AdbClient,
    servers: list[int],
    journal: Journal,
    shots: Path,
    verify_seconds: float,
    in_use: Callable[[], str | None],
) -> str:
    from dw_collector.ui_worker import goto as goto_mod
    from dw_collector.ui_worker.chores import GRACE, ChoreScreen, InUseError, OutOfTimeError
    from dw_collector.ui_worker.goto_screen import ScreenError
    from dw_collector.ui_worker.map_scan import go_home, places, scan
    from dw_collector.ui_worker.map_scan import unread as unseen

    mark, since = journal.watermark(), datetime.now(UTC)
    behind = False

    def unread(targets: list[goto_mod.Target]) -> list[goto_mod.Target]:
        nonlocal behind
        behind = not _journal_caught_up(journal, datetime.now(UTC), verify_seconds)
        seen = goto_mod.parse_landings(journal.payloads_after(mark, goto_mod.MAP_COMMAND, since))
        return unseen(targets, seen)

    started = time.monotonic()
    screen = ChoreScreen(
        client, shots=shots, budget=_map_scan_budget(datetime.now()), in_use=in_use
    )
    home = False
    try:
        missing, problems = scan(screen, servers, unread)
    except InUseError as exc:
        # Not even the way home: the screen is the player's now.
        screen.hands_off = True
        typer.echo(f"STOPPED: {exc}", err=True)
        raise _StoppedError(str(exc)) from exc
    finally:
        # Also after an adb error: the next macro expects the own server's map.
        screen.grant(GRACE)
        try:
            if not screen.hands_off:
                go_home(screen)
                home = True
        except (
            InUseError,
            ScreenError,
            OutOfTimeError,
            AdbGuardError,
            AdbError,
            OSError,
            subprocess.TimeoutExpired,
        ) as exc:
            typer.echo(f"  FAIL return to the map: {exc}", err=True)

    read = []
    for server in servers:
        total = len(places(server))
        lost = sum(1 for spot in missing if spot.server == server)
        typer.echo(f"  {'FAIL' if lost else 'ok  '} {server}: {total - lost}/{total} places read")
        read.append(f"{server} {total - lost}/{total}")
    for problem in problems:
        typer.echo(f"  note {problem}")
    if behind:
        typer.echo("  the journal is behind: is capture running?", err=True)
    typer.echo(f"map-scan: {time.monotonic() - started:.0f}s")
    if missing or not home:
        why = [*read, *problems]
        if behind:
            why.append("the journal is behind")
        if not home:
            why.append("not back on the map")
        raise _StoppedError("; ".join(why))
    return ", ".join(read)


def _in_use() -> str | None:
    """Why the screen is the operator's right now, or None."""
    idle = IdlePolicy.from_env()
    if idle is None:
        return None
    state = idle.contends()
    return None if state.is_idle else state.reason


@contextmanager
def _scan_watch(patience: float) -> Iterator[Callable[[], str | None]]:
    """Why a scan has to leave the screen alone, for as long as this is open.

    Only somebody playing on this very window counts (touch.py); a scan just
    moves the camera, so whoever merely looks loses nothing. Where that window
    cannot be watched, the routines' wider rule is kept.
    """
    watch = touch.watch(_window())
    if watch is None:
        _wait_for_idle(patience)
        yield _in_use
        return
    with watch:
        watch.begin()
        yield watch.playing


def _left_alone(seconds: float) -> bool:
    """Whether the operator leaves the emulator within this long."""
    try:
        _wait_for_idle(seconds)
    except typer.Exit:
        return False
    return True


def _wait_for_idle(seconds: float) -> None:
    idle = IdlePolicy.from_env()
    if idle is not None:
        deadline = time.monotonic() + seconds
        while not (state := idle.contends()).is_idle:
            if time.monotonic() >= deadline:
                typer.echo(f"still in use: {state.reason}", err=True)
                raise _StoppedError(f"still in use: {state.reason}")
            time.sleep(5.0)


def _siege_due(journal: Journal) -> bool:
    """Whether ours ended today, by the newest siege time the game sent, and the
    day leaves time to read its board."""
    from dw_collector.ui_worker.reads import SIEGE_INFO, siege_readable

    row = journal.conn.execute(
        # The floor keeps this quick: nothing indexes the command.
        "select payload_json from raw_observations where rowid > ? and source_command = ?"
        " and collected_from_server_id = ? order by rowid desc limit 1",
        (journal.watermark() - SIEGE_LOOKBACK_ROWS, SIEGE_INFO, HOME_SERVER),
    ).fetchone()
    return siege_readable(row[0] if row else None, datetime.now(UTC))


def _unread(journal: Journal, done: list[str], mark: int, since: datetime) -> list[str]:
    """What the finished steps should have put in the journal and did not."""
    from dw_collector.ui_worker.reads import missing

    if not done:
        return []
    if not _journal_caught_up(journal, datetime.now(UTC), JOURNAL_PATIENCE_SECONDS):
        return ["the journal did not catch up: is capture running?"]

    def payloads(command: str) -> list[str]:
        return [text for _, text in journal.payloads_after(mark, command, since)]

    return [
        f"{step}: the screen opened, but nothing arrived: {gone}"
        for step in done
        for gone in missing(step, payloads)
    ]


def _do_chore(client: AdbClient, name: str, state_dir: Path, shots: Path, enable: bool) -> str:
    from dw_collector.ui_worker.chores import ChoreScreen, run_chore
    from dw_collector.ui_worker.reads import ARRIVALS, COMMANDS, with_siege_check

    free = _free_seconds(datetime.now())
    if free < CHORE_MIN_SECONDS:
        typer.echo("too close to the hourly scan macro (:03 to :13); not starting", err=True)
        raise _StoppedError("too close to the hourly map scan")

    screen = ChoreScreen(
        client, shots=shots, budget=min(CHORE_BUDGETS.get(name, CHORE_BUDGET_SECONDS), free)
    )
    steps = [step for step, _ in COMMANDS[name]]
    window = _window()
    history = Schedule(
        state_dir / ("chores.db" if window == COLLECTOR_WINDOW else f"chores-{window}.db")
    )
    journal = _open_journal(None) if any(step in ARRIVALS for step in steps) else None
    mark = journal.watermark() if journal else 0
    since = datetime.now(UTC)
    unread: list[str] = []
    started = time.monotonic()
    try:
        if enable:
            for step in steps:
                history.enable(step)
        if not _game_is_up(client):
            # Five steps were switched off on 2026-12-24 for looking at the
            # emulator's home screen. `auto` starts the game again.
            typer.echo("STOPPED: the game is not running", err=True)
            raise _StoppedError("the game is not running")
        off = frozenset(step for step in steps if history.is_disabled(step))
        skip = off
        if journal is not None and "siege_rank_read" in steps and not _siege_due(journal):
            skip = off | {"siege_rank_read"}
            typer.echo("  --   siege_rank_read: ours did not end today, by the last time received")
        todo = COMMANDS[name]
        if journal is not None:
            todo = with_siege_check(todo, lambda: _siege_due(journal))
        outcomes = run_chore(screen, todo, skip)
        counts = all(item.ok for item in outcomes) or _can_be_seen(client)
        if not counts:
            typer.echo("  note the game or its picture went away: no failure is counted")
        for item in outcomes:
            if item.ok:
                history.succeeded(item.name, time.time(), 0.0)
            elif (
                counts
                and item.name in steps
                and history.failed(item.name, time.time(), item.detail)
            ):
                typer.echo(f"  {item.name} failed 3 runs in a row: switched off", err=True)
        if journal is not None:
            unread = _unread(journal, [item.name for item in outcomes if item.ok], mark, since)
    except (AdbGuardError, AdbError, OSError, subprocess.TimeoutExpired) as exc:
        typer.echo(f"STOPPED: {exc}", err=True)
        raise typer.Exit(code=1) from exc
    finally:
        history.close()
        if journal is not None:
            journal.close()
    for step in sorted(off):
        typer.echo(f"  OFF  {step}: failed too often; look at the screens, then --enable")
    for item in outcomes:
        saved = f"  (screen: {item.shot})" if item.shot else ""
        typer.echo(f"  {'ok  ' if item.ok else 'FAIL'} {item.name}: {item.detail}{saved}")
    for note in unread:
        typer.echo(f"  FAIL {note}", err=True)
    typer.echo(f"{name}: {time.monotonic() - started:.0f}s")
    wrong = [f"{step} is switched off" for step in sorted(off)]
    wrong += [f"{item.name}: {item.detail}" for item in outcomes if not item.ok]
    if wrong or unread:
        raise _StoppedError("; ".join([*wrong, *unread]))
    return "; ".join(item.detail for item in outcomes)


#: This program again, for another window or a scan.
_SELF = (sys.executable, "-m", "dw_collector.ui_worker")
#: A scan that failed is tried again after this long.
SCAN_AGAIN_SECONDS = 600.0
#: One run of `auto`. Shorter than CHORE_LOCK_SECONDS, so a chore that starts
#: meanwhile waits for it instead of losing its slot.
AUTO_BUDGET_SECONDS = 150.0
#: On the kill day each run ends with a round over two maps, so runs started
#: every few minutes read them back to back. A map takes about 150 s.
DUEL_MAP_BUDGET = 210.0
#: A new map is begun within this long; the task is stopped at 15 minutes.
DUEL_SCAN_SECONDS = 420.0
#: How far back the account's newest login is looked for: about two days.
AUTO_LOOKBACK_ROWS = 400_000


@app.command()
def auto(
    adb: Annotated[str, _ADB] = "adb",
    only: Annotated[str | None, typer.Option(help="run only this routine, due or not")] = None,
    enable: Annotated[
        str | None, typer.Option(help="switch a routine back on that failures switched off")
    ] = None,
    jitter: Annotated[
        float, typer.Option(help="wait a random time up to this many seconds first")
    ] = 0.0,
    wait: Annotated[
        float, typer.Option(help="wait this long for another run to let go of the screen")
    ] = 5.0,
    without_tasks: Annotated[
        bool,
        typer.Option("--without-tasks", help="no Windows task starts the scans on this PC"),
    ] = False,
) -> None:
    """Do whatever the accounts' routines have due; see auto.py and profiles.py.

    Meant to be started every few minutes. When nothing is due it does not
    touch the emulator beyond asking whether the game is running. Without
    --instance it looks after every window that was allowed in the control
    program, each in a process of its own: they are separate screens.
    """
    from dw_collector.ui_worker.auto import DUEL_SCAN, ROUTINES
    from dw_collector.ui_worker.planner import is_kill_day

    settings = _settings()
    if _instance is None and only is None and enable is None:
        if (why := profiles.resting(settings, profiles.state_dir())) is not None:
            typer.echo(why)
            for known in {COLLECTOR_WINDOW, *settings.profiles}:
                automation_state.clear(profiles.state_dir(), known)
            return
        windows = profiles.windows_to_run(settings, installed())
        if windows != [COLLECTOR_WINDOW]:
            _every_window(windows, adb, jitter, without_tasks)
            return
    window = _window()
    profile = settings.profile(window)
    for name in (only, enable):
        if name is None:
            continue
        if name not in ROUTINES:
            typer.echo(f"{name!r} is not one of: {', '.join(ROUTINES)}", err=True)
            raise typer.Exit(code=2)
        if (why := profiles.refusal(settings, window, JOBS[name])) is not None:
            typer.echo(f"{name}: {why}", err=True)
            raise typer.Exit(code=2)
    if settings.paused or not profile.allowed:
        typer.echo(f"no routine is allowed on {window!r} (profiles.py, ADR-0003)", err=True)
        raise typer.Exit(code=2)
    if not profile.account.uid:
        typer.echo(f"window {window!r} has no account yet: scan it first", err=True)
        raise typer.Exit(code=2)
    if (why := profiles.shared_server(settings, window)) is not None:
        typer.echo(why, err=True)
        raise typer.Exit(code=2)
    account = profile.account
    state_dir = profiles.state_dir()
    if (why := _closed(window)) is not None:
        # Still said on Discord after a while (0439): it may have crashed.
        if AdbPolicy.from_env().kill_switch_engaged():
            automation_state.clear(state_dir, window)
        else:
            automation_state.note(state_dir, window, why)
            if only is None and _reopened(window, state_dir):
                return
        typer.echo(why, err=only is not None)
        if only is not None:
            raise typer.Exit(code=2)
        return
    # On the kill day this scans the maps itself, so the hourly scan's minutes
    # are not left to it.
    scanning = only is None and DUEL_SCAN in account.routines and is_kill_day(datetime.now(UTC))
    # Then its own round looks for requests between two maps. Otherwise they come
    # before the routines, which are left to the next run: the task is stopped at
    # 15 minutes.
    asked = only is None and not scanning and window == COLLECTOR_WINDOW
    if asked and profile.rule("map-scan").on and _requested_scans(adb, state_dir):
        return
    if not scanning and _free_seconds(datetime.now()) < CHORE_MIN_SECONDS:
        typer.echo("the hourly map scan has the screen; next time")
        if only is not None:
            raise typer.Exit(code=1)
        return
    time.sleep(random.uniform(0.0, jitter))
    policy, target = _resolve_noted(adb, window, state_dir)
    client = AdbClient(policy=policy, serial=target, executable=adb)
    try:
        with _one_chore_at_a_time(_screen_lock(state_dir), wait):
            # The scans go on beside somebody using the PC; the routines do not.
            left = _left_alone(20.0)
            if not left and only is not None:
                raise typer.Exit(code=1)
            state, ok = _do_auto(client, profile, state_dir, only, enable, scanning, left)
        automation_state.clear(state_dir, window)
        if state is not None and only is None:
            _due_scan(settings, window, adb, state_dir, tasks=not without_tasks)
        if scanning and state is not None:
            _duel_scan(client, account, state, state_dir, listening=profile.rule("map-scan").on)
    except sqlite3.OperationalError as exc:
        typer.echo(f"a chore has the screen, or the state files: {exc}")
        if only is not None:
            raise typer.Exit(code=1) from exc
        return
    except (AdbGuardError, AdbError, OSError, subprocess.TimeoutExpired) as exc:
        if only is None:
            automation_state.note(state_dir, window, str(exc))
        typer.echo(f"STOPPED: {exc}", err=True)
        raise typer.Exit(code=1) from exc
    if not ok:
        raise typer.Exit(code=1)


def _every_window(windows: list[str], adb: str, jitter: float, without_tasks: bool) -> None:
    """One `auto` for each window, side by side; the worst of their endings."""
    how = ["--adb", adb, "--jitter", str(jitter), *(["--without-tasks"] if without_tasks else [])]
    running = [subprocess.Popen([*_SELF, "--instance", window, "auto", *how]) for window in windows]
    if any([child.wait() for child in running]):
        raise typer.Exit(code=1)


def _resolve_noted(adb: str, window: str, state_dir: Path) -> tuple[AdbPolicy, str]:
    """`_resolve`, leaving word for the heartbeat when the window is not there."""
    try:
        return _resolve(adb)
    except typer.Exit as exc:
        # The kill switch is somebody's decision, not a fault to announce.
        if AdbPolicy.from_env().kill_switch_engaged():
            automation_state.clear(state_dir, window)
        else:
            automation_state.note(state_dir, window, str(exc.__cause__ or "no window"))
        raise


def _due_scan(settings: Settings, window: str, adb: str, state_dir: Path, *, tasks: bool) -> None:
    """Start the scan whose own timetable has come, if one has; one in a run."""
    profile = settings.profile(window)
    history = Schedule(state_dir / f"auto-{window}.db")
    try:
        found = next_scan(profile, history, datetime.now(), tasks=tasks)
        if found is None:
            return
        job, opened = found
        if profiles.refusal(settings, window, job) is not None:
            return
        typer.echo(f"  scan {job.name}: its time has come")
        ended = subprocess.run(
            [*_SELF, "--instance", window, *job.command, "--adb", adb, "--now"], check=False
        )
        now = time.time()
        if ended.returncode != 0:
            history.succeeded(f"scan:{job.name}", now, SCAN_AGAIN_SECONDS)
            return
        rule = profile.rule(job.name)
        history.succeeded(f"scan:{job.name}", now, 60.0 * (rule.every or job.every))
        if opened is not None:
            history.succeeded(f"_opened_scan:{job.name}", opened.timestamp(), 0.0)
    finally:
        history.close()


def next_scan(
    profile: Profile, history: Schedule, now: datetime, *, tasks: bool = True
) -> tuple[Job, datetime | None] | None:
    """The scan to run now, and the reserved time it is for.

    One a Windows task starts is left to it, but for a time reserved here or a
    timetable of its own. Without `tasks` on this PC it comes round by itself.
    """
    for job in offered(profile.window):
        if not job.is_scan:
            continue
        rule, name = profile.rule(job.name), f"scan:{job.name}"
        back = history.back_at(name)
        opened = rule.opened(now, back)
        if opened is not None and history.ready_at(f"_opened_{name}") < opened.timestamp():
            # After a failure the hour is not over: again, in a while.
            if history.ready_at(f"_tried_{name}") <= now.timestamp():
                history.succeeded(f"_tried_{name}", now.timestamp(), SCAN_AGAIN_SECONDS)
                return job, opened
            continue
        by_task = tasks and has_task(profile.window, job) and rule.every is None
        by_clock = bool(rule.at) or by_task
        if rule.on and not by_clock and now >= back and history.is_due(name, now.timestamp()):
            return job, None
    return None


def _reopened(window: str, state_dir: Path) -> bool:
    """Open a closed window again if it was a restart here that closed it."""
    try:
        # The restart may be under way: it holds the screen while the window is shut.
        with (
            _one_chore_at_a_time(_screen_lock(state_dir), 5.0),
            closing(Schedule(state_dir / f"auto-{window}.db")) as history,
        ):
            if not emulator.owed(history) or _closed(window) is None:
                return False
            try:
                emulator.reopen(window, history, time.time())
            except (AdbError, OSError) as exc:
                history.record("emulator_restart", time.time(), ok=False, detail=str(exc))
                typer.echo(f"STOPPED: {window!r} could not be opened again: {exc}", err=True)
                return False
            detail = "opened again: it had not come back"
            history.record("emulator_restart", time.time(), ok=True, detail=detail)
    except sqlite3.OperationalError as exc:
        typer.echo(f"a chore has the screen, or the state files: {exc}")
        return False
    typer.echo(f"  ok   the BlueStacks window {window!r} was {detail}")
    return True


def _brought_back(client: AdbClient, window: str, history: Schedule, state_dir: Path) -> bool:
    """Restart the emulator if its picture is black; whether it was.

    Raises BlackScreenError where it is black and has to stay so: the run then
    ends as one that never reached its window, which the heartbeat reports.
    """
    if not emulator.stays_black(client):
        emulator.settle(history)
        return False
    if (who := _in_use()) is not None:
        typer.echo(f"the screen of {window!r} is black, but {who}")
        return True
    now = time.time()
    why_not = emulator.why_not(history, now)
    what = "left as it is" if why_not else "restarted"
    before = load.note_black_screen(state_dir, window, what, now)
    if why_not is not None:
        msg = f"the screen of {window!r} is black, and {why_not}"
        raise emulator.BlackScreenError(msg)
    # Counted first: one that fails half way must not be tried without end.
    emulator.remember(history, now)
    try:
        emulator.restart(client, window, history)
    except Exception as exc:
        history.record("emulator_restart", time.time(), ok=False, detail=str(exc))
        raise
    detail = f"the screen was black; {before}"
    history.record("emulator_restart", time.time(), ok=True, detail=detail)
    typer.echo(f"  ok   restarted the BlueStacks window {window!r}: {detail}")
    return True


def _do_auto(
    client: AdbClient,
    profile: Profile,
    state_dir: Path,
    only: str | None,
    enable: str | None,
    scanning: bool,
    left_alone: bool = True,
) -> tuple[AccountState | None, bool]:
    """Run what is due: the account's state, or None if the screen is not ours
    to go on with, and whether every routine went well.

    Not `left_alone`, nothing is run: the state is what the scans need.
    """
    from dw_collector.ui_worker import account_state
    from dw_collector.ui_worker.auto import Turn, event_windows, lost_since, run_due
    from dw_collector.ui_worker.chores import GRACE, ChoreScreen, InUseError, OutOfTimeError
    from dw_collector.ui_worker.goto_screen import ScreenError

    account = profile.account
    # Several windows share one log.
    whose = "" if account.window == COLLECTOR_WINDOW else f"{account.window}: "
    history = Schedule(state_dir / f"auto-{account.window}.db")
    journal = _open_journal(None)
    try:
        if enable is not None:
            history.enable(enable)
        now = datetime.now(UTC)
        floor = max(0, journal.watermark() - AUTO_LOOKBACK_ROWS)
        kept = state_dir / f"auto-{account.window}-seen.db"
        if account_state.changed_hands(kept, account.uid, account.server):
            history.forget()
            typer.echo("  note another account than before: its state is read anew")
        state = account_state.follow(
            journal.conn, kept, account.uid, account.server, account.energy_seconds, floor
        )
        tried = history.ready_at("_restart")
        lost = lost_since(history, now.timestamp())
        why = game_client.why_restart(
            now,
            running=client.is_running(game_client.PACKAGE),
            login_at=state.login_at,
            stopped_at=game_client.last_server_stop(journal.conn, account.server, floor),
            tried_at=datetime.fromtimestamp(tried, tz=UTC) if tried else None,
            lost_since=datetime.fromtimestamp(lost, tz=UTC) if lost else None,
        )
        if not left_alone:
            emulator.settle(history)
            return (state if why is None else None), True
        if _brought_back(client, account.window, history, state_dir):
            return None, True
        if why is not None:
            game_client.restart(client)
            history.succeeded("_restart", now.timestamp(), 0.0)
            history.record("restart", time.time(), ok=True, detail=why)
            typer.echo(f"  ok   restarted the game: {why}")
            return None, True
        budget = AUTO_BUDGET_SECONDS
        if not scanning:
            budget = min(budget, _free_seconds(datetime.now()))
        screen = ChoreScreen(client, shots=state_dir / "ui-shots", budget=budget, in_use=_in_use)
        rules = {
            job.name: Rule() if lacking(job, account) else profile.rule(job.name)
            for job in ROUTINE_JOBS
        }
        turn = Turn(screen, account, state, now, event_windows(state), history, rules)
        try:
            outcomes = run_due(turn, history, time.time, only, lambda: _can_be_seen(client))
        except InUseError as exc:
            typer.echo(f"STOPPED: {exc}")
            return None, True
        finally:
            history.nothing_runs()
            if turn.state.energy is not None and turn.state.energy != state.energy:
                account_state.remember_energy(kept, turn.state.energy, datetime.now(UTC))
        for item in outcomes:
            typer.echo(f"  {'ok  ' if item.ok else 'FAIL'} {whose}{item.name}: {item.detail}")
        if outcomes:
            # The chores and the scan expect the map, also after a run cut short.
            screen.grant(GRACE)
            try:
                screen.rest()
            except (InUseError, ScreenError, OutOfTimeError) as exc:
                typer.echo(f"  note not back on the map: {exc}")
    finally:
        history.close()
        journal.close()
    return state, all(item.ok for item in outcomes)


def _scan_requests() -> list[ScanRequest]:
    """What members want scanned now; nothing when the database cannot be asked."""
    client = scan_requests.open_client()
    if client is None:
        return []
    try:
        with client:
            return scan_requests.take(client)
    except (httpx.HTTPError, ValueError) as exc:
        typer.echo(f"  note scan requests: {exc}")
        return []


def _wanted_map(history: Schedule, *, others: bool = True) -> ScanRequest | None:
    """The map somebody is waiting for, if there is one to scan now."""
    return scan_requests.next_request(
        _scan_requests(),
        lambda s: history.ready_at(f"_scan_began_{s}"),
        lambda s: history.ready_at(f"_scan_{s}"),
        time.time(),
        lambda s: history.ready_at(scan_requests.dropped_key(s)),
        others=others,
    )


def _request_failed(history: Schedule, request: ScanRequest) -> None:
    """Another server's map is tried twice; then the page says it could not be read.

    Our own opponents' come round again by themselves and are never given up.
    """
    if request.ours:
        return
    if history.ready_at(f"_scan_began_{request.server}") >= request.asked_at:
        return  # It was read whole; what failed was the way back to the base.
    once = scan_requests.failed_key(request.server)
    if history.ready_at(once) != request.asked_at:
        history.succeeded(once, request.asked_at, 0.0)
        return
    history.succeeded(scan_requests.dropped_key(request.server), request.asked_at, 0.0)
    typer.echo(f"  note {request.server}: could not be read twice, given up")
    client = scan_requests.open_client()
    if client is None:
        return
    try:
        with client:
            scan_requests.give_up(client, request)
    except httpx.HTTPError as exc:
        typer.echo(f"  note scan requests: {exc}")


def _requested_scans(adb: str, state_dir: Path) -> bool:
    """Read the maps members asked for, each once; whether any was read.

    The hourly scan's minutes are no matter: that scan waits for the lock like
    any other. When the screen is taken, the request is there on the next run.
    """
    history = Schedule(state_dir / f"auto-{COLLECTOR_WINDOW}.db")
    client: AdbClient | None = None
    done: set[int] = set()
    ends = time.monotonic() + DUEL_SCAN_SECONDS
    try:
        while time.monotonic() < ends:
            wanted = _wanted_map(history)
            if wanted is None or wanted.server in done:
                break
            server = wanted.server
            typer.echo(f"  scan {server}: asked for on the website")
            if client is None:
                policy, target = _resolve_noted(adb, COLLECTOR_WINDOW, state_dir)
                client = AdbClient(policy=policy, serial=target, executable=adb)
                if emulator.looks_black(client):
                    break  # nothing to read; what follows sees to the screen
            how = _duel_map(client, server, history, state_dir, asked=True)
            if how == "failed":
                _request_failed(history, wanted)
            if how != "read":
                break  # the routines come next, and with them a restart of the game
            done.add(server)
    except sqlite3.OperationalError as exc:
        typer.echo(f"  note the requested scan waits: {exc}")
    except (AdbGuardError, AdbError, OSError, subprocess.TimeoutExpired) as exc:
        typer.echo(f"  note the requested scan failed: {exc}", err=True)
    finally:
        history.close()
    return bool(done)


def _duel_scan(
    client: AdbClient,
    account: Account,
    state: AccountState,
    state_dir: Path,
    *,
    listening: bool,
) -> None:
    """Read maps back to back for some minutes, letting go of the screen after each.

    The other chores wait five minutes for the screen, and two maps in one hold
    are as long: every chore of a Saturday would give up.
    A map somebody asked for goes first, if we are `listening` for that; one of a
    server we do not face only while those of whom we face are fresh.
    """
    from dw_collector.ui_worker.auto import KILL_DAY_SERVERS, duel_opponents, next_duel_map
    from dw_collector.ui_worker.planner import is_kill_day

    opponents = duel_opponents(state, datetime.now(UTC))
    for server in KILL_DAY_SERVERS:
        if server not in opponents:
            typer.echo(
                f"  note duel_scan: nobody of {server} has logged in since Monday,"
                " so its opponent is not known"
            )
    history = Schedule(state_dir / f"auto-{account.window}.db")
    ends = time.monotonic() + DUEL_SCAN_SECONDS

    def last_read(server: int) -> float:
        return history.ready_at(f"_scan_{server}")

    try:
        while time.monotonic() < ends and is_kill_day(datetime.now(UTC)):
            others = scan_requests.ours_are_fresh(opponents.values(), last_read, time.time())
            wanted = _wanted_map(history, others=others) if listening else None
            if wanted is not None:
                server = wanted.server
            else:
                server = next_duel_map(opponents.values(), last_read, time.time())
                # The same map twice in a row would be one endless scan (0424).
                apart = last_read(server) + scan_requests.APART_SECONDS - time.time()
                time.sleep(min(max(apart, 0.0), scan_requests.APART_SECONDS))
            asked = wanted is not None
            how = _duel_map(client, server, history, state_dir, asked=asked)
            if how == "in use":
                return
            if how == "failed" and wanted is not None:
                _request_failed(history, wanted)
    finally:
        history.close()


def _duel_map(
    client: AdbClient, server: int, history: Schedule, state_dir: Path, *, asked: bool
) -> Literal["read", "failed", "in use"]:
    """One look at one map, in a hold of the screen of its own. "in use" is by a
    person; raises sqlite3.OperationalError when another run has it.

    `asked`: a member's request, which the log tells from the kill day's rounds.
    It does not wait to see in the journal what was missed: that was two minutes
    of a 403 s round (2026-12-23), and the next round reads the few missed
    places sooner than a second pass would.
    """
    from dw_collector.ui_worker.chores import GRACE, ChoreScreen, InUseError, OutOfTimeError
    from dw_collector.ui_worker.goto_screen import ScreenError
    from dw_collector.ui_worker.map_scan import go_home, scan

    problems: list[str] = []
    name, ended = f"{'web' if asked else 'map'}:{server}", "stopped"
    with (
        _one_chore_at_a_time(_screen_lock(state_dir), 5.0),
        _scan_watch(20.0) as in_use,
    ):
        started, began = time.monotonic(), time.time()
        history.started(name, began)
        screen = ChoreScreen(
            client, shots=state_dir / "ui-shots", budget=DUEL_MAP_BUDGET, in_use=in_use
        )
        try:
            _, problems = scan(screen, [server], lambda _: [])
            if not problems:
                history.succeeded(f"_scan_began_{server}", began, 0.0)
            screen.grant(GRACE)
            go_home(screen)
            ended = "; ".join(problems)
        except InUseError as exc:
            typer.echo(f"STOPPED: {exc}")
            ended = str(exc)
            return "in use"
        except (ScreenError, OutOfTimeError) as exc:
            problems = [*problems, str(exc)]
            ended = "; ".join(problems)
        finally:
            history.record(name, time.time(), ok=not ended, detail=ended)
            # Also after a failure, or one bad map would keep the other from its turn.
            history.succeeded(f"_scan_{server}", time.time(), 0.0)
    # A chore that waits asks for the lock ten times a second.
    time.sleep(1.0)
    for problem in problems:
        typer.echo(f"  note duel_scan: {problem}")
    typer.echo(
        f"  {'FAIL' if problems else 'ok  '} duel_scan: {server} in "
        f"{time.monotonic() - started:.0f}s"
    )
    return "failed" if problems else "read"


#: The game takes a minute or two to a login, and capture half a minute more.
LOGIN_PATIENCE_SECONDS = 300.0


@app.command("account-scan")
def account_scan(
    adb: Annotated[str, _ADB] = "adb",
    restart: Annotated[
        bool, typer.Option("--restart", help="log in anew even if the account is known")
    ] = False,
    wait: Annotated[
        float, typer.Option(help="wait this long for another run to let go of the screen")
    ] = CHORE_LOCK_SECONDS,
) -> None:
    """Read what the routines need to know of the account in this window.

    From its last login in the journal. A window whose account is not known yet
    gets its game restarted once: the login that follows says whose it is. What
    was read goes to a file beside the journal, for the owner to look over in
    the control program; nothing is switched on by it.
    """
    from dw_collector.ui_worker import account_scan as scan_mod

    settings, window = _settings(), _window()
    uid = settings.profile(window).account.uid
    state_dir = profiles.state_dir()
    journal = _open_journal(None)
    try:
        floor = max(0, journal.watermark() - AUTO_LOOKBACK_ROWS)
        login = scan_mod.newest_login(journal.conn, floor, uid) if uid and not restart else None
        if login is None:
            policy, target = _resolve(adb)
            client = AdbClient(policy=policy, serial=target, executable=adb)
            mark, since = journal.watermark(), datetime.now(UTC)
            with _one_chore_at_a_time(_screen_lock(state_dir), wait):
                _wait_for_idle(20.0)
                game_client.restart(client)
                typer.echo("restarted the game; waiting for its login")
                others = frozenset(
                    p.account.uid
                    for name in {COLLECTOR_WINDOW, *settings.profiles} - {window}
                    if (p := settings.profile(name)).account.uid
                )
                login = _login_after(journal, mark, since, uid, others)
        at, payload = login
        user = payload["user"]
        marks, radar = scan_mod.surroundings(
            journal.conn, floor, str(user["uid"]), int(user["serverId"])
        )
    except sqlite3.OperationalError as exc:
        typer.echo(f"STOPPED: another run has the screen, or the journal: {exc}", err=True)
        raise typer.Exit(code=1) from exc
    except (AdbGuardError, AdbError, OSError, subprocess.TimeoutExpired) as exc:
        typer.echo(f"STOPPED: {exc}", err=True)
        raise typer.Exit(code=1) from exc
    finally:
        journal.close()
    path = scan_mod.write(state_dir, scan_mod.read_login(window, payload, at, marks, radar))
    typer.echo(f"read the login of {at:%Y-%m-%d %H:%M} UTC into {path.name}")


def _login_after(
    journal: Journal, mark: int, since: datetime, uid: str, others: frozenset[str]
) -> tuple[datetime, dict[str, Any]]:
    """The login the restart brought. Two that it could be are none."""
    from dw_collector.ui_worker.account_scan import logins_since

    deadline = time.monotonic() + LOGIN_PATIENCE_SECONDS
    while time.monotonic() < deadline:
        time.sleep(5.0)
        found = logins_since(journal.conn, mark, since, others)
        if uid:
            found = {uid: found[uid]} if uid in found else {}
        if len(found) == 1:
            return next(iter(found.values()))
        if found:
            typer.echo("two accounts logged in at once: scan again in a while", err=True)
            raise typer.Exit(code=1)
    typer.echo("no login arrived: is capture running, and did the game open?", err=True)
    raise typer.Exit(code=1)


@app.command()
def coverage(
    server: Annotated[int, typer.Argument(help="which server's map to report on")],
    db: Annotated[Path | None, typer.Option("--db")] = None,
) -> None:
    """What of a server's map has been read, from the journal.

    FOR SWEEPING BY HAND, which is faster than this tool can swipe. A person
    dragging a mouse covers a screen a second; a scripted swipe is 1.2 seconds
    of drag plus a settle. The 162 pans a map needs are about three minutes by
    hand against twenty-five by automation.

    What hand-sweeping cannot do is tell you what you missed, and that is the
    whole failure this path exists to prevent — ground nobody read looks
    exactly like ground with nobody on it. Capture takes the panning either
    way, since dumpcap filters on the port for the whole adapter rather than
    on one emulator, so this reads the same journal the automation writes.

    Local, so it works before sync has caught up.
    """
    path = db or Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db"))
    journal = Journal(path)
    journal.init_db()
    try:
        missed = gaps_mod.missing_cells(journal.conn, server)
    finally:
        journal.close()

    total = gaps_mod.GRID * gaps_mod.GRID
    typer.echo(f"server {server}: {total - len(missed)}/{total} cells read")
    if not missed:
        typer.echo("nothing missing")
        return
    typer.echo("")
    for gy in range(gaps_mod.GRID - 1, -1, -1):
        row = "".join("." if (gx, gy) not in missed else "X" for gx in range(gaps_mod.GRID))
        typer.echo(f"  y{gy * gaps_mod.CELL:>4} {row}")
    typer.echo("")
    typer.echo(f"  X = never read. {len(gaps_mod.regions(missed))} patches:")
    for box in gaps_mod.regions(missed)[:8]:
        typer.echo(f"    x {box.x0}..{box.x1}  y {box.y0}..{box.y1}")


def main() -> None:
    app()


if __name__ == "__main__":
    main()
