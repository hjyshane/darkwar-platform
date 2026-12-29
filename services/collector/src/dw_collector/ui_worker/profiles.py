"""What the owner chose in the control program, for each BlueStacks window.

One file beside the journal, outside the repository: it names accounts by uid.
It chooses among the jobs in jobs.py and fills in what an account differs in; it
cannot name an action that is not there (ADR-0003). The collector's reviewed
entry in accounts.py is what holds where the file says nothing, so a PC without
the file does what it did before there was a program.

Only the program writes it. A run only reads it, and keeps what it did in its
own schedule, so the two never write over each other.
"""

from __future__ import annotations

import json
import os
import sqlite3
import tempfile
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from dw_collector.ui_worker.accounts import ACCOUNTS, COLLECTOR, Account, Squad
from dw_collector.ui_worker.instances import is_scan_only
from dw_collector.ui_worker.jobs import JOBS, ROUTINE_JOBS, Job, has_task, missing

FILE = "automation.json"
#: Held by the control program for as long as it is open.
OPEN_LOCK = "control.lock.db"
#: A job with a clock time is begun then, and tried again for this long.
OPEN_FOR = timedelta(minutes=60)
MIN_EVERY = 2


class ProfileError(ValueError):
    """The file cannot be read. Nothing runs on a guess of what it said."""


@dataclass(frozen=True)
class Rule:
    """When one job may run. With neither `every` nor `at` it decides itself."""

    on: bool = False
    #: Minutes from one good run to the next.
    every: int | None = None
    #: Clock times of this PC, "HH:MM".
    at: tuple[str, ...] = ()
    #: One-time runs, also of a job that is off. This PC's time.
    once: tuple[datetime, ...] = ()
    #: The job's own numbers that were set, by the option's key (jobs.py).
    options: Mapping[str, int] = field(default_factory=dict)

    @property
    def own_timetable(self) -> bool:
        return self.every is not None or bool(self.at)

    def opened(self, now: datetime, back: datetime = datetime.min) -> datetime | None:
        """The newest reserved time that `now` still belongs to.

        `back`: the owner took the job out of the queue until then. A one-time run
        is a wish of its own, and is taken out by itself.
        """
        times = [t for t in self.once if t <= now < t + OPEN_FOR]
        if self.on:
            for text in self.at:
                hour, minute = (int(part) for part in text.split(":"))
                today = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
                times += [
                    t for t in (today, today - timedelta(days=1)) if back <= t <= now < t + OPEN_FOR
                ]
        return max(times, default=None)

    def may_run(self, now: datetime, back: datetime = datetime.min) -> bool:
        return self.opened(now, back) is not None or (self.on and not self.at and now >= back)


@dataclass(frozen=True)
class Profile:
    window: str
    #: Until the owner says so here, nothing runs in the window.
    allowed: bool = False
    account: Account = field(default_factory=lambda: Account("", "", 0))
    #: By job name; a job that is not here is off.
    rules: Mapping[str, Rule] = field(default_factory=dict)
    #: The servers `map-scan` reads; empty for the account's own.
    scan_servers: tuple[int, ...] = ()

    def rule(self, name: str) -> Rule:
        return self.rules.get(name, Rule())


@dataclass(frozen=True)
class Settings:
    #: Everything stands still, in every window.
    paused: bool = False
    #: The Windows tasks also work while the control program is closed.
    background: bool = True
    profiles: Mapping[str, Profile] = field(default_factory=dict)
    #: The jobs' rules every window goes by, or None where each has its own.
    shared: Mapping[str, Rule] | None = None

    def own(self, window: str) -> Profile:
        """What was set for this window alone, or what the code says of it."""
        key = window.strip().lower()
        return self.profiles.get(key) or by_code(key)

    def profile(self, window: str) -> Profile:
        """What the window goes by: its own, under the shared rules if there are.

        A one-time run stays the window's, and so does a job only it can do.
        """
        own = self.own(window)
        if self.shared is None:
            return own
        shared = {name: replace(r, once=own.rule(name).once) for name, r in self.shared.items()}
        return _with_rules(own, {**own.rules, **shared})


def _with_rules(profile: Profile, rules: Mapping[str, Rule]) -> Profile:
    on = frozenset(j.name for j in ROUTINE_JOBS if rules.get(j.name, Rule()).on)
    return replace(profile, rules=rules, account=replace(profile.account, routines=on))


def by_code(window: str) -> Profile:
    """The reviewed entry in accounts.py; an unknown window may do nothing."""
    account = ACCOUNTS.get(window)
    if account is None:
        return Profile(window, account=Account(window, "", 0))
    rules = {name: Rule(on=True) for name in account.routines}
    # What a Windows task starts was on before there was a switch for it.
    rules |= {job.name: Rule(on=True) for job in JOBS.values() if has_task(window, job)}
    return Profile(
        window,
        allowed=bool(account.routines),
        account=account,
        rules=rules,
        scan_servers=(579, 580) if window == COLLECTOR.window else (),
    )


# -- the file ------------------------------------------------------------------


def option(name: str, rule: Rule | None, key: str) -> int:
    """What the owner set for a job, or the option's default."""
    given = rule.options if rule is not None else {}
    return given.get(key, next(o.default for o in JOBS[name].options if o.key == key))


def _rule(name: str, node: Mapping[str, Any]) -> Rule:
    every = node.get("every")
    at = tuple(sorted({_clock(text) for text in node.get("at") or ()}))
    given = node.get("options") or {}
    return Rule(
        on=bool(node.get("on")),
        every=None if every is None else max(MIN_EVERY, int(every)),
        at=at,
        once=tuple(sorted(datetime.fromisoformat(text) for text in node.get("once") or ())),
        options={
            o.key: min(o.high, max(o.low, int(given[o.key])))
            for o in JOBS[name].options
            if o.key in given
        },
    )


def _rules(node: Mapping[str, Any]) -> dict[str, Rule]:
    return {name: _rule(name, rule) for name, rule in node.items() if name in JOBS}


def _rules_out(rules: Mapping[str, Rule]) -> dict[str, Any]:
    return {name: _rule_out(rule) for name, rule in sorted(rules.items())}


def _clock(text: str) -> str:
    return datetime.strptime(text.strip(), "%H:%M").strftime("%H:%M")


def _rule_out(rule: Rule) -> dict[str, Any]:
    out: dict[str, Any] = {"on": rule.on}
    if rule.every is not None:
        out["every"] = rule.every
    if rule.at:
        out["at"] = list(rule.at)
    if rule.once:
        out["once"] = [t.isoformat(timespec="minutes") for t in rule.once]
    if rule.options:
        out["options"] = dict(sorted(rule.options.items()))
    return out


def _profile(window: str, node: Mapping[str, Any]) -> Profile:
    base = by_code(window)
    given = node.get("account") or {}
    account = base.account
    rest = given.get("first_pet_rest_hours")
    if given:
        account = replace(
            account,
            uid=str(given.get("uid", account.uid)),
            server=int(given.get("server", account.server)),
            squads=tuple(Squad(int(n), int(level)) for n, level in given["squads"])
            if "squads" in given
            else account.squads,
            energy_seconds=float(given.get("energy_seconds", account.energy_seconds)),
            # Null is the owner's "do not use it"; only a missing one is the code's.
            first_pet_rest=account.first_pet_rest
            if "first_pet_rest_hours" not in given
            else None
            if rest is None
            else timedelta(hours=float(rest)),
            radar_store=int(given.get("radar_store", account.radar_store)),
        )
    # A routine reviewed into the code since the file was written is still on.
    rules = {**base.rules, **_rules(node.get("jobs") or {})}
    servers = node.get("scan_servers")
    made = Profile(
        window,
        allowed=bool(node.get("allowed", base.allowed)),
        account=account,
        scan_servers=base.scan_servers if servers is None else tuple(int(s) for s in servers),
    )
    return _with_rules(made, rules)


def _profile_out(profile: Profile) -> dict[str, Any]:
    account = profile.account
    given: dict[str, Any] = {
        "uid": account.uid,
        "server": account.server,
        "squads": [[s.number, s.level] for s in account.squads],
        "energy_seconds": account.energy_seconds,
        "radar_store": account.radar_store,
        "first_pet_rest_hours": None
        if account.first_pet_rest is None
        else account.first_pet_rest.total_seconds() / 3600,
    }
    return {
        "allowed": profile.allowed,
        "account": given,
        "scan_servers": list(profile.scan_servers),
        "jobs": _rules_out(profile.rules),
    }


def state_dir() -> Path:
    """Beside the journal, where a run keeps its schedule and its locks."""
    return Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db")).parent


def load(folder: Path) -> Settings:
    path = folder / FILE
    try:
        node = json.loads(path.read_text(encoding="utf-8"))
        shared = node.get("shared")
        return Settings(
            paused=bool(node.get("paused")),
            background=bool(node.get("background", True)),
            profiles={
                window.lower(): _profile(window.lower(), entry)
                for window, entry in (node.get("windows") or {}).items()
            },
            shared=None if shared is None else _rules(shared),
        )
    except FileNotFoundError:
        return Settings()
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        msg = f"{path} cannot be read: {exc}"
        raise ProfileError(msg) from exc


def save(folder: Path, settings: Settings) -> None:
    """Whole or not at all: a run may be reading it."""
    node = {
        "paused": settings.paused,
        "background": settings.background,
        "windows": {name: _profile_out(p) for name, p in sorted(settings.profiles.items())},
    }
    if settings.shared is not None:
        node["shared"] = _rules_out(settings.shared)
    folder.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(dir=folder, prefix=FILE, suffix=".new")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            json.dump(node, out, ensure_ascii=False, indent=1)
        Path(name).replace(folder / FILE)
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise


class ProgramOpen:
    """The mark of an open control program: a lock its end always takes away.

    An SQLite lock for the reason the screen's is one: the operating system
    drops it when the holder dies, so a killed program leaves nothing stale.
    """

    def __init__(self, folder: Path) -> None:
        self.path = folder / OPEN_LOCK
        self.lock: sqlite3.Connection | None = None

    def hold(self) -> bool:
        """Take it, or keep it. False while a second program has it, or a run
        is just looking: ask again."""
        if self.lock is not None:
            return True
        lock = None
        try:
            lock = sqlite3.connect(self.path, timeout=0.0, isolation_level=None)
            lock.execute("BEGIN EXCLUSIVE")
        except sqlite3.Error:
            if lock is not None:
                lock.close()
            return False
        self.lock = lock
        return True

    def release(self) -> None:
        if self.lock is not None:
            self.lock.close()
            self.lock = None


def program_open(folder: Path) -> bool:
    """Whether a control program is open."""
    return held(folder / OPEN_LOCK)


def held(path: Path) -> bool:
    """Whether somebody has this lock. Looking is shared, so two that look at
    once do not take each other for the holder."""
    if not path.exists():
        return False
    try:
        conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=0.0)
        try:
            conn.execute("select count(*) from sqlite_master").fetchone()
        finally:
            conn.close()
    except sqlite3.OperationalError:
        return True
    return False


def resting(settings: Settings, folder: Path) -> str | None:
    """Why a run that a Windows task started has nothing to do, or None."""
    if settings.paused:
        return "everything is paused in the control program"
    if not settings.background and not program_open(folder):
        return "the control program is closed, and runs only while it is open"
    return None


def put(settings: Settings, profile: Profile) -> Settings:
    """Keep the window's entry. While the rules are shared its own stay as they
    were (`set_rule` changes the shared ones)."""
    own = profile.rules if settings.shared is None else settings.own(profile.window).rules
    return _put_own(settings, _with_rules(profile, own))


def _put_own(settings: Settings, profile: Profile) -> Settings:
    return replace(settings, profiles={**settings.profiles, profile.window: profile})


def set_rule(settings: Settings, window: str, name: str, rule: Rule) -> Settings:
    own = settings.own(window)
    if settings.shared is not None and not JOBS[name].collector_only:
        shared = {**settings.shared, name: replace(rule, once=())}
        settings = replace(settings, shared=shared)
        if rule.once == own.rule(name).once:
            return settings
        rule = replace(own.rule(name), once=rule.once)
    return _put_own(settings, _with_rules(own, {**own.rules, name: rule}))


def share(settings: Settings, window: str) -> Settings:
    """Every window goes by this one's rules from now on. Their own are kept."""
    of = settings.profile(window)
    names = [name for name, job in JOBS.items() if not job.collector_only]
    return replace(settings, shared={name: replace(of.rule(name), once=()) for name in names})


def unshare(settings: Settings) -> Settings:
    """Each window goes by its own rules again, as they were."""
    return replace(settings, shared=None)


def prune(settings: Settings, now: datetime) -> Settings:
    """Without the one-time runs whose hour is over."""

    def left(times: Iterable[datetime]) -> tuple[datetime, ...]:
        return tuple(t for t in times if now < t + OPEN_FOR)

    return replace(
        settings,
        profiles={
            window: replace(p, rules={n: replace(r, once=left(r.once)) for n, r in p.rules.items()})
            for window, p in settings.profiles.items()
        },
    )


def refusal(settings: Settings, window: str, job: Job) -> str | None:
    """Why the job may not be run in this window even when asked for, or None."""
    profile = settings.profile(window)
    if settings.paused:
        return "everything is paused in the control program"
    # The map scan of a window played by hand was there before, by itself.
    scan_only = is_scan_only(window) and has_task(window, job) and profile.rule(job.name).on
    if not profile.allowed and not scan_only:
        return f"automation is not allowed in window {window!r}; allow it in the control program"
    if not job.is_scan and not profile.account.uid:
        return f"window {window!r} has no account yet: scan it in the control program"
    if lacks := missing(job, profile.account):
        return f"{job.name} needs {', '.join(lacks)} in the account's entry"
    return None


def same_server(settings: Settings, window: str, installed: Iterable[str] = ()) -> list[str]:
    """The other allowed windows with an account of this one's server.

    Most of what the game sends does not say whose it is, only which server's, so
    the state of one can be taken for the other's: energy, what was claimed. The
    owner is told and decides; until 2026-12-28 it was refused.
    """
    server = settings.profile(window).account.server
    if not server:
        return []
    others = windows_to_run(replace(settings, paused=False), installed)
    return [w for w in others if w != window and settings.profile(w).account.server == server]


def windows_to_run(settings: Settings, installed: Iterable[str] = ()) -> list[str]:
    """Every window with something allowed, the collector first.

    The collector is there without being entered, but not on another PC, whose
    BlueStacks (`installed`) has no such window.
    """
    if settings.paused:
        return []
    here = {title.strip().lower() for title in installed}
    names = set(settings.profiles)
    if not here or COLLECTOR.window in here:
        names.add(COLLECTOR.window)
    running = [w for w in names if settings.profile(w).allowed]
    return sorted(running, key=lambda w: (w != COLLECTOR.window, w))
