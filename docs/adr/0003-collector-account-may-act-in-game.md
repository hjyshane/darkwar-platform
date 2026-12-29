# ADR-0003: The collector account may act in the game, starting with alliance help

- Status: accepted
- Date: 2026-11-11
- Amends ADR-0002: the "read-only commands only" condition (its point 2) is
  waived. The other conditions stand as defaults.

## Context

ADR-0002 let the collector account run unattended in the cloud and send
requests, but only lookups. The thing the owner wants most from a cloud account
that is always logged in is not a lookup: when an alliance member asks for help
(a heal, a build, a research), answer at once. A person who opens the game by
hand does this in seconds; a collector that waits for its next sweep does it
minutes late, which is most of the value lost.

Daily rewards and other chores the owner is happy to keep doing by hand, so
they are not part of this decision.

## Decision

**The collector account may perform in-game actions that change game state.**
What it may do is a committed allowlist of named actions, not a free-form
payload and not a setting. The list is expected to change: adding an action is
a reviewed change to the list and to the table below, with no new ADR needed.

| Action | Added | How it is done | Trigger |
|---|---|---|---|
| `alliance_help` | 2026-11-11 | Screen automation (`ui_worker` routine on the cloud emulator) | A help request is pending (`push.al.help.new`, or a periodic check) |
| `alliance_tech_donate` | 2026-11-11 | Screen automation; resource donation only, never the gem option | Every ~250 min, when attempts have refilled |
| `alliance_gift_claim` | 2026-11-11 | Screen automation; claim only, never delete | Once a day (rewards expire after 24 h) |
| `warehouse_gift_claim` | 2026-11-11 | Screen automation; only when the treasure-chest icon is on the warehouse | Whenever the chest is showing |
| `adventure_camp_claim` | 2026-11-11 | Screen automation; Claim only, never Combat | When the camp's chest shows (8 h cap) |
| `survivor_act_use` | 2026-11-11 | Screen automation; Total Mobilization, Resource Allocation, Double Efficiency, Survivor Celebration. Healing Potion since 2026-12-23, only within 2 h of a resident falling ill. These cost currency and Total Mobilization lowers survivor mood by 10; the owner accepted that. Survivor Celebration and Total Mobilization are never active together; nor, since 2026-12-23, are Resource Allocation and Total Mobilization. | When a card is off cooldown |
| `mail_claim` | 2026-12-23 | Screen automation; "Read & Claim All" on each mail tab, then opening what stays unread, never delete | Every 3 h |
| `red_dot_claim` | 2026-12-23 | Screen automation; opens what a red dot marks (Battle Rewards, season buildings and their 8-hourly influence chest, Premium Center and the free packs in it, Events, the ruby shop's "Daily Freebies", the Duel's chests) and presses only the free buttons named in `ui_worker/dots.py`. Never Go Unlock, Claim Again, a price or a building's bin. Heroes is ignored | Every 30 min; every 3 h while a dot stays |
| `chat_packet_open` | 2026-12-24 | Screen automation; presses the red envelope over the chat's line, then the icon with a number at the chat's top, and claims and opens each packet the alliance shared. Never an icon without a number (a packet may be sent there), never a word written | When the envelope shows, looked for every 2 min |
| `pet_skill_use` | 2026-12-23 | Screen automation; the four skills of the first row (items, troops), never a combat skill. The first is held back when using it would leave it resting on Monday | When a skill is off cooldown |
| `radar_events` | 2026-12-23 | Screen automation; does the radar's events (help an ally, rescue, sample, attack a zombie, gather, an adventure's fight), about 10 energy each, collects the finished ones and calls the dog that adds ten. Only the six buttons named in `ui_worker/radar.py` | After each refill, every 8 h, while energy lasts and before rallies get any. Monday and Wednesday finish them without collecting, for the duel day after, unless the store has no room for the next refill |
| `radio_station_recruit` (`radio_recruit`) | 2026-12-23 | Screen automation; only while the button says "Free", never one that shows a ticket | When the free recruit is ready |
| `energy_claim` | 2026-12-23 | Screen automation; the supply station's free 125 and a hero's free 100, never the ruby row | The first twice a day, the second once, when there is room for it |
| `vip_claim` | 2026-12-23 | Screen automation; the VIP page's daily chest. Never Activate or the chest that is sold | Once a day |
| `season_dailies` | 2026-12-23 | Screen automation, this season only: the Maple Isle Shrine's draw, the "Daily Freebies" chest on the Season Weekly Pass, the Oni King's donation chests, and the donation of every omamori the account has at the Capital. Never the pass itself | Every 2 h; 15 min after a donation |
| `treasure_scout` | 2026-12-23 | Screen automation, this season only: scouts a Large Treasure Spot (5 energy). One still under its lantern first gets a squad on the empty ground beside it, which is called home after. Never Teleport or Build, which stand in the same menu | Three a day, where the map scans found one within reach |
| `energy_bag_use` (part of `zombie_rally` and, since 2026-12-24, `radar_events`) | 2026-12-23 | Screen automation; bags of 10 the account already has, one press each. Never the row that sells them for rubies | Thursday's last 4 h, while the duel score is under the last chest. Since 2026-12-24 also when a rally or the radar is short of energy, up to the number a day the owner set for that job in the control program (none until it is set, 200 at most) |
| `zombie_rally` | 2026-12-23 | Screen automation; each squad at the level its entry names, one-minute gather. Closed on the kill day and during Frankie, the siege, Capital Clash, the season war and our city wars | While energy lasts that the radar does not need |
| `season_boss` | 2026-12-24 | Screen automation, this season only: attacks the season's boss (Oni Spider) with each squad that is home, 10 energy each, until the event's page counts four, and then takes the page's rewards. Never Get Energy. Closed when `zombie_rally` is | In the three hours after the daily reset, before the radar and rallies get energy |
| `wounded_heal` | 2026-12-24 | Screen automation; Heal and Alliance Help in the hospital's window, with resources. Never Finish Now or Complete, which cost rubies | When the hospital's icon is on the map |
| `auto_rally_join` | 2026-12-24 | Screen automation; Enable in the game's own auto-rally, which joins the alliance's rallies with the kinds ticked last. Not begun in the hours `zombie_rally` is closed. Never Off | Every 11 h; it lasts 12 |
| `shadow_calls_dispatch` | 2026-12-24 | Screen automation; sends missions of grade S and A, on Wednesday and Saturday only S, claims the finished and refreshes the others with Operation Orders. Never Plunder | While missions, heroes and orders last |
| `unit_training_chests` | 2026-12-24 | Screen automation; finishes each camp's training once with the speedups the account has, starts T10 again, the shooters once more if the third chest is still shut, and takes the three chests and the box beside them. Never Complete or Finish Now, which cost rubies | While Survival Preparedness is Unit Training, four hours in twenty |
| `camp_training` | 2026-12-24 | Screen automation; Train, with T10 and the number the window offers, for resources. Never Finish Now | When a camp has finished; looked at every 3 h |
| `research_claim` | 2026-12-27 | Screen automation; one press on the green check that a finished research has in the shelter's drawer. Never a tech, so nothing new is begun, and never Speed Up or Unlock | When research ends; looked at every 3 h |
| `daily_task_claim` | 2026-12-25 | Screen automation; Quick Claim on the clipboard's Daily Tasks, which takes the finished tasks and the chests their points reach. Never Go, never the other tabs' rewards | Every 3 h, and 35 min before the reset |
| `workshop_gear_claim` | 2026-12-25 | Screen automation; one press on the hero's face over the Modding Workshop, a free daily ability that gives gears. Nothing in the gears' "Get More" list is used | Once a day |
| `vehicle_free_upgrade` | 2026-12-25 | Screen automation; one press on the vehicle's button in the Modding Workshop, only while it says Free and is green. Never Upgrade, which stands in the same place and costs gears, nor the multiplier beside it | Once a day, after the gears |
| `game_restart` | 2026-12-23 | adb: stop and start the game | It is not running, after the daily reset, after maintenance |
| `emulator_restart` | 2026-12-26 | Closes and opens the BlueStacks window `auto` runs on, and no other: the process ended must carry that title and own the adb port the guard accepted, and one installed instance alone may have the title. In any doubt nothing is ended | Six screenshots in 25 s are all black, which is what a hang of the graphics driver leaves. At most every 30 min and four times a day; after that the heartbeat reports it. Not while somebody uses the emulator |

Since 2026-12-23 `alliance_tech_donate`, `alliance_gift_claim` and
`adventure_camp_claim` also run on the collector's BlueStacks instance
(`dw-ui-worker chore alliance|camp`), on a clock: every 4 h and every 8 h, the
slots of the macros they replace. There the proof of a step is the screen (the
donate button goes grey, the "Congrats!" window opens), not the response.
`chore trucks` is not an action on this list: it opens the Dark Syndicate loot
list and presses its refresh button, which only reads, and touches no truck.
Nor is `dw-ui-worker map-scan`: it taps the minimap to move the camera.
Nor are `chore centers` and `chore rankings`: they open the Alliance Centers'
places on the map and the duel, arena, member and siege boards, and press
nothing on them. Recall, Challenge and Reschedule are never pressed.

Since 2026-12-23 the owner also allows automation on the ACE account's window,
`Pagoda` (the BlueStacks instance first listed as `lostidas`). It runs
`map-scan` (scheduled for server 579) and nothing else: every other command and
every queued routine is refused there (`instances.SCAN_ONLY`), because this
account is also played by hand. A scan stops at once, and leaves the screen as it
is, when somebody uses the emulator. The actions in the
table above stay the collector account's.

Since 2026-12-23 the owner's list runs as `dw-ui-worker auto`, every two minutes
(`DarkWar-Auto`). What an account may run is its entry in
`ui_worker/accounts.py`; another account gets the same routines by getting an
entry, which is a reviewed change to that file. Pagoda's entry holds its squads
and no routine. On the kill day the run ends with a read of the maps of
580's and 579's duel opponents, and now and then of 580 and 579 (`duel_scan`),
which presses nothing in the game.

Since 2026-12-24 the owner chooses what runs in a program of their own
(`dw-control`), and may choose any BlueStacks window of the PC, not only the
collector's. This changes who may act, not what may be done:

- The list of actions stays code (`ui_worker/jobs.py`). The program switches
  them, gives them a timetable and starts them; it cannot add one.
- A window does nothing until the owner has ticked "allowed" for it, on that PC,
  and its routines wait until its account is scanned and the entry saved. The
  choice is a file beside the journal (`automation.json`), never in the
  repository. The queue from the cloud does not read it and reaches the windows in `instances.COLLECTOR_WINDOWS` only.
- **Since 2026-12-28 no window is refused, the main account's included.** The
  owner decided it, and that the main account is `wonderingduck`
  (`instances.MAIN_WINDOW`); the code had named `wonderedoffduck`. The program
  says what speaks against a window and asks; the owner answers. This lifts
  `FR-COL-010` for a window allowed there, game and BlueStacks restarts included.
  It stands everywhere else: the main window is off until it is ticked, and the
  queue from the cloud cannot name it.
- Pagoda keeps its map scan and does no more until it is allowed the same way.
- Two accounts of one server on one PC are warned of, and since 2026-12-28 no
  longer refused: most answers name only the server, so the state of one can be
  taken for the other's.
- A file that cannot be read stops everything. "Pause all" stops the buttons and
  the reserved runs too; the kill switch file works as before.

Emergency Project (also in Survivor's Act) is not on the list until the owner
asks for it.

The screens, coordinates and the responses that verify each step are in
`docs/runbooks/cloud-actions.md`.

Kept from ADR-0002 as defaults, because they protect the account and cost
nothing to keep. Each is a number or a switch in code that the owner can change:

1. **The collector account, and the windows the owner allowed in `dw-control`**
   (2026-12-24, above), bar the map scan on Pagoda. The adb target guard. The
   main account is acted on only where the owner allowed it there (2026-12-28).
2. **Named actions.** A trigger names an allowlist key; it never carries a
   payload.
3. **Human pace.** A random delay before acting, an hourly cap, backoff on
   failure, an automatic stop after consecutive unverified attempts.
4. **A step is verified, not assumed.** A tap counts only if the response it
   should produce arrives; otherwise the run stops (`ui_worker/runner.py`).
5. **Kill switch and pause.** A file stops all actions at once. While the owner
   is logged in by hand the collector is paused: no taps, no restarts.
6. **Observing stays the default.** `dw-capture` remains a passive sniffer.

## Consequences

- The risk is the account. Acting on a schedule a person would not keep can be
  rate-limited or banned. The collector account is the one thing the owner is
  willing to lose; pace and stop rules make that less likely, not impossible.
- A restart of the game client kicks whoever else holds the session. The
  watchdog must therefore not relaunch while the owner is playing; see the pause
  state in `docs/runbooks/cloud-unattended.md`.
- Reacting to a push needs a path that does not wait for the 60 s capture chunk.
  That path reads the same frames and only watches for the triggers on the list.
- The allowlist is code. A reviewer reading a pull request sees every action the
  account can take.
