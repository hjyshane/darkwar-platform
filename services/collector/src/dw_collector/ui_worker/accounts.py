"""What automation may do for each account, one reviewed entry per window.

ADR-0003: the list of actions is code. An account that is not here, or a
routine not named in its entry, does not run - there is no flag that adds one.
Another account gets the same routines by getting an entry of its own; what
differs between accounts (squads, cooldowns, energy skill) is a field here and
not a branch in the routines.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta


@dataclass(frozen=True)
class Squad:
    """One squad and the zombie level it can beat."""

    number: int
    level: int


@dataclass(frozen=True)
class Account:
    #: The BlueStacks window title, as in instances.COLLECTOR_WINDOWS.
    window: str
    #: The game uid. Several accounts of server 580 reach the same journal, so
    #: the server cannot say whose a response is; this can.
    uid: str
    server: int
    #: Routine names that may run. Empty: none do.
    routines: frozenset[str] = frozenset()
    squads: tuple[Squad, ...] = ()
    #: Seconds for one energy. 273 without the skill that adds 10%.
    energy_seconds: float = 273.0
    #: How long the first pet skill rests, measured on this account.
    first_pet_rest: timedelta | None = None
    #: How many events the radar can store; it grows with the radar's level.
    radar_store: int = 40


COLLECTOR = Account(
    window="collector",
    uid="1190060554000580",
    server=580,
    routines=frozenset(
        {
            "alliance_help",
            "auto_rally_join",
            "camp_training",
            "chat_packet_open",
            "daily_task_claim",
            "duel_scan",
            "duel_score",
            "energy_claim",
            "mail_claim",
            "pet_skill_use",
            "radar_events",
            "radio_recruit",
            "red_dot_claim",
            "research_claim",
            "season_boss",
            "season_dailies",
            "shadow_calls_dispatch",
            "survivor_act_use",
            "treasure_scout",
            "unit_training_chests",
            "vehicle_free_upgrade",
            "vip_claim",
            "warehouse_gift_claim",
            "workshop_gear_claim",
            "wounded_heal",
            "zombie_rally",
        }
    ),
    squads=(Squad(1, 36), Squad(2, 20), Squad(3, 24)),
    # 26:13:07 were left at 2026-12-23 20:58:01Z on a skill last used 12-22
    # 21:11:03Z: 50 hours.
    first_pet_rest=timedelta(hours=50),
)

#: Levels as the owner gave them on 2026-12-23. Played by hand, so nothing is
#: switched on: that is the owner's decision and a change to ADR-0003.
PAGODA = Account(
    window="pagoda",
    uid="",  # to be filled in when a routine is switched on
    server=579,
    squads=(Squad(1, 48), Squad(2, 32), Squad(3, 26), Squad(4, 22)),
)

ACCOUNTS: dict[str, Account] = {a.window: a for a in (COLLECTOR, PAGODA)}
