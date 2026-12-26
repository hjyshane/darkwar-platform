# Ragnarok capture plan — design

2026-12-26. Status: approved by the owner on 2026-12-26 and built.

The owner wants a planner for the next season, with the AtlantisHUB Ragnarok map
as a reference (https://atlantisdws.com/ragnarok-map). Narrowed the same day:
"Our alliance first. Plan which sites CBFW takes, in what order, and who goes;
no 8-camp painting." A clickable mockup was built and the owner asked for the
design from it as it stands. The mockup is beside this file:
[2026-12-26-ragnarok-capture-plan-mockup.html](2026-12-26-ragnarok-capture-plan-mockup.html).
It is a throwaway: open it in a browser to see the behaviour, do not build on
its code. Its plan and names are made up.

Marks used below: **[owner]** the owner said it; **[client]** read from the game
client's tables or texts, build 1.250.675; **[inferred]** follows from the data
but nobody has seen it in the game; **[call]** our choice, easy to change.

## 1. Why

In Ragnarok an alliance grows only by capturing sites next to land its camp
already holds, at most three Outposts a day, all launched in one hour. Gates
between areas open on fixed days. So the order matters, a wrong step wastes a
day, and everybody has to know which step is theirs. The game shows the map but
holds no plan. This page does.

**Goals**

- An officer builds an ordered, day-by-day list of captures on the real map.
- The page says at once when a step cannot work, and why.
- Each step names who goes: whole groups, single members, or both.
- A member opens the page and sees only their own steps, with the time.

**Non-goals**

- Painting or scoring all eight camps. **[owner]**
- Suggesting a route, or judging whether a fight can be won.
- Mithril totals: the rates are not in our tables (§8).
- Enemy land, sites lost, results after the fact. The plan assumes each valid
  step succeeds; when one fails, an officer moves it to another day.
- Temples, and attacks on enemy sites. Neither can be planned in advance.
- Any capture, wire request or in-game action. ADR-0002 and ADR-0003 do not
  change.

**Failure even if it works:** a check that is wrong and stops an officer from
saving. The rules come from texts and tables nobody here has played. Every check
therefore **warns and never blocks** a save.

The spec's §14 season framework stays unbuilt. That waits on unconfirmed
protocol; this page needs none, only the client's own static tables.

## 2. What the game's data says

**Sites [client].** 459 sites on the 1,000-wide season map, plus 28 Merchant
Guilds (drawn as dots, nothing else).

| Kind | Count | Can be planned |
|---|---|---|
| Camp Outpost Lv.1 | 48 | yes |
| Outpost Lv.2 | 292 | yes |
| Fortress Lv.3 / 4 / 5 | 24 / 24 / 16 | yes |
| Judgment Altar | 4 | yes |
| Pass | 40 | no: a gate, never captured |
| Temple | 11 | no |

408 can be planned. Each lists its neighbours; the lists agree in both
directions. Without the passes the map falls into 17 areas: eight camp bases of
28 sites, eight middle areas of 16, and a centre of 56.

**Opening days [client].** The table counts from 0 and the game's texts from 1;
this document and the page count from 1.

- Fortress Lv.4: Day 3. Lv.5: Day 10. Altars: Day 39, a Thursday in week 6.
- Passes: Day 6, 8, 13, 16, 23 or 30. The Day 6 and Day 13 ones are camp passes,
  usable by one camp only.

**Rules [client].**

- The camp's first capture must be a Lv.1 Camp Outpost in its own base.
- After that, a target must be next to land held by **any alliance of our camp**.
- Everything is launched 12:00–13:00 server time (14:00–15:00 UTC): Outposts and
  Fortresses daily, Altars on Thursdays only.
- Outposts: at most 3 a day per alliance.
- Fortresses and Altars share a separate daily limit. **The number is unknown.**
- Tuesday and Thursday are Invasion Days, when enemy sites can be attacked.
- Same-camp land cannot be attacked. Captured land cannot be given up.
- A closed pass blocks the Outposts behind it.

**Links through passes [inferred].** The two sites a shared pass lists are
treated as next to each other once it opens. The game says passes are
no longer "territorial connectors", only "map passages", but without this no camp could ever leave its base.
Each camp pass lists one site only, so it gives no link here. A route through one
may be refused by mistake, another reason that checks only warn.

**Where it is in the client**, for the exporter:

- Sites are the `worldcity` rows with `seasonPlayType` 6 and `is_delete` not 1.
  `location` is x and y, `level` the level, `nearBy` the neighbour ids (absent on
  temples), `belong_eden_camp` the camp id 3–10 (0 for none).
- `eden_city_type`: 0 altar, 1 pass, 3 outpost, 4 fortress, 5 temple.
- `open_time[0][1]` is the opening day counted from 0; the page's day is that
  plus 1.
- Merchant Guilds are the `trade_post` rows of `group` 4; `xy` is the centre.
- The rule texts are strings 921801–921803, 921853, 921950 and 921951.

**Season [client, not confirmed for us].** Our next season starts 2027-04-05
02:00 UTC. That it will be Ragnarok is likely, not certain: some server groups
played Origin Lands first. Nothing in the client names our group yet.

**Camp.** Unknown until matchmaking. The mockup numbers camps 1–8 as the client's
ids 3–10 minus two **[inferred]**, so the picker must also show where each base
is.

## 3. Approaches

**A. Day-by-day capture list with a map (chosen).** Steps are data: a site, a
day, a position, people. That allows the checks and "My steps". It costs the
most to build.

**B. Weekly map with notes.** Mark our sites by week, as AtlantisHUB does, and
type who goes. Quicker, but no order inside a week, no checks, no "My steps",
which are the three things the owner asked for.

**C. Add it to the hive planner.** Same map and permission, but the hive is about
one person per tile at one moment. It has no days, order or neighbours.

The owner asked for a mockup of A, then for this document from it.

For storage, A copies the Trade Shop war plans (0393), which copied Black Gold
(0331). Saving, stale-save refusal, one live plan, delete and restore already
work there and officers know them.

## 4. The page

Filed under Tools, beside the Merchant builder, at `#/capture-plan`, titled
"Capture plan". **[call]** The owner filed the Merchant builder there on
2026-12-11.

The mockup is the reference for layout and behaviour:

```
Ragnarok capture plan     [plan ▾] [Live]   Our camp [1 ▾]  Undo  Save
21 outposts, 4 fortresses planned · 1 step to fix
‹ Week 1 ›   Mon 1 | Tue 2 | [Wed 3] | Thu 4 | Fri 5 | Sat 6 (1 to fix) | Sun 7
[Plan] [My steps] [Groups]
┌ map ─────────────────────────┐ ┌ Capture order ─ Copy Day 3 for chat ┐
│ We take it · Ally takes it · │ │ Day 3, Wed Apr 7     Outposts 3/3   │
│ Look          − + base all   │ │ 1 Outpost Lv.2 26:926            D  │
│                              │ │ 2 Outpost Lv.2 76:876            A  │
│   (sites, passes, day marks) │ │ 3 Fortress Lv.3 102:902        A B  │
│                              │ │ · Outpost Lv.2 176:926        Ally  │
└──────────────────────────────┘ └─────────────────────────────────────┘
```

**Plan (officers edit, members read)**

- Pick a day in the week strip. Nine weeks, Day 1 to Day 63, the length of the
  season now running. **[call]**
- Tap a site to add it to the selected day. Tap it again to remove it. Tapping a
  site planned for another day moves it to the selected day.
- "We take it" adds our step. "Ally takes it" marks land another alliance of our
  camp will hold from that day. It has no people and does not count to our limit;
  it exists only so that links come out right. "Look" shows a site and changes
  nothing.
- The map draws our sites in gold and allied ones in blue, each with its day
  number. Later days are faded. White outlines show what can be attacked on the
  selected day; passes are green when open and red when closed.
- Opening a step gives: groups A–D, add one member, move up or down, a day
  earlier or later, remove.
- "Copy Day N for chat" copies that day's steps as plain text.
- Undo steps back through unsaved edits.

**Groups**

- Four groups, A to D, fixed. **[call]** A member is in one group or none.
- Set once per plan. Moving somebody changes every step that names the group.
- Members are listed in a table with sortable columns and a filter, as every
  table here has. **[owner's standing rule]**

**My steps**

- The steps that name the reader or the reader's group, by day, with the launch
  hour in server time and in the reader's chosen time zone.
- "The reader" is every game character linked to the account (`user_players`).
  With more than one, each step says which character it is for. With none linked,
  the page says so and links to where that is done.
- Officers can view it as any member.
- This is the tab a member lands on. An officer lands on Plan. **[call]**

**What the mockup lacks and the real page needs [call]**

- **Save.** The mockup keeps edits in the browser. The page saves on a button,
  marks unsaved edits, and warns before leaving with them.
- **Several plans.** Create, copy, rename, make live, delete, restore. Because the
  camp is unknown, officers can prepare more than one draft.
- **Changing camp** on a plan keeps its steps and lets the checks flag them. The
  mockup swaps in a new sample, which would destroy real work.
- **Nothing live yet:** a member sees a plain sentence saying so.

On a phone the order is days, map, list. My steps and Groups hide the map.

## 5. The checks

A pure module with no React and no network. Given a camp, the steps and the site
data, it returns one result per step: fine, a warning, or a problem with its
reason. Days run in order, and steps within a day in list order. A step with a
problem does not count as held land, so what depends on it is flagged too.

Only **our** steps are checked. An allied mark is trusted: the site counts as held
from its day, whatever its neighbours. **[call]** We do not plan the ally's route,
so checking it would force officers to enter all of it. The mockup does check
allied marks; this is a deliberate difference. An allied mark on an earlier day
also satisfies "the camp's first capture".

| Check | Result |
|---|---|
| Site not open yet | problem: "Opens on Day N" |
| Altar on a day that is not a Thursday | problem |
| No route of passes leads our camp there | problem |
| The route's last pass is still closed | problem: "Pass closed until Day N" |
| Camp's first capture is not a Lv.1 Camp Outpost in our base | problem |
| Not next to camp land by then | problem |
| Next only to a site taken earlier the same day | warning: "Needs X taken first, same day" |
| More than 3 of our Outposts that day | problem on the extra ones |
| Fortresses and Altars that day | counted and shown, never judged |

The fortress limit is one named constant, empty for now. Setting it turns the
check on.

## 6. Data

**Site data** is committed as a file of plain numbers in the feature folder: id,
position, kind, level, opening day, camp, neighbours. This follows
`features/tradeShop/shops.ts`. The game's own files, art and AtlantisHUB's data
are never committed. A small exporter in the collector's `gamedata` package
writes the file, so a client update is a re-run and a reviewed diff. The file
names the client build it came from.

**Tables.** One migration, numbered from `origin/main` at push time.

- `capture_plans`: as `trade_war_plans`, without `level` or `note`, and with
  `season_id` (references `seasons`) and `camp` (1–8). One live plan per alliance,
  whatever its season, so the page always knows which one to open.
- `capture_plan_steps`: plan, position, `day` (1–63), `site_id`, `taken_by`
  (`us` or `ally`), and `groups` (any of A–D). A site appears once per plan. An
  ally step has no groups and no people.
- `capture_plan_step_people`: step and player, once each.
- `capture_plan_members`: plan, player, group. A player appears once per plan.

Dates are not stored. Day 1 is the start of the plan's season in `seasons`, so
correcting that date moves the plan. The collector fills an empty start from the
game's calendar (0245) but never overwrites one; if the game moves the date,
somebody edits it in Settings (`docs/runbooks/new-season.md`).

The officer picks the season when creating a plan and can change it later.
**[call]** The form offers the running season if it already has a capture plan,
otherwise the next one with a start date. With neither, it says to add the season
in Settings first; it never falls back silently to the running season. For April
that is `season_id` 5, the game's stage 4.

**Saving** is one function that replaces the plan's contents whole, as
`save_trade_war_plan` does. It refuses, in this order: no permission, another
alliance's plan, a deleted plan, a version that has moved on, badly shaped input,
and a player who is not on the roster now. It does not run the checks of §5, and
it does not know which site ids exist. A site id the page does not recognise is
listed as "no longer on the map" and can be removed.

A member who has left would make every save fail. As in Black Gold, the editor
drops them when it opens the plan and names who was dropped. Membership is read
from `alliance_roster_latest`.

**Who sees what [call]**

| | Live plan | Drafts and deleted | Change |
|---|---|---|---|
| Member | yes | no | no |
| Holder of `hive.plan` | yes | yes | yes |
| Community, signed out, other alliance | no | no | no |

`hive.plan` is reused, as Black Gold and the Merchant builder do. Our second
alliance keeps its own plans through the same alliance scope.

## 7. Testing

- **Site data:** 459 sites and the counts in §2; neighbours agree both ways; 17
  areas; every base has 28 sites, six of them Lv.1.
- **Checks:** one test for each row of §5; a lone allied mark supplying the link;
  a step that fails only because an earlier one did; all eight camps.
- **Exporter:** normal, missing-field, malformed and duplicate rows, on a
  hand-made fixture.
- **Database (pgTAP):** a member cannot write or read a draft; a community
  account and another alliance read nothing; a stale version is refused; a
  stranger is refused; making a second plan live takes the first one down; a deleted plan can
  be restored. Read as the real roles, not as the migration owner.
- **Page:** a member lands on My steps; an officer adds, moves, assigns, undoes
  and saves; a refused save keeps the draft. Looked at in the browser at 375 and
  1280 wide, light and dark.

## 8. Still unknown

None of these blocks building.

| Unknown | Until then | Settled by |
|---|---|---|
| Is Ragnarok our next season? | Built as if yes; useless this April if not | The client's season table naming our group |
| Our camp | Drafts per camp | Matchmaking, shortly before the start |
| Daily Fortress and Altar limit | Counted, not judged | The game's rules screen once the season opens |
| Do links pass through an open pass? | Assumed yes | The first pass, Day 6 or 8 |
| Do camp numbers match the game's? | Picker shows the base's place | The season map in the game |
| Weekly Mithril per site | Not shown | The season's site screens |

**The first is the real risk.** It is a full project resting on a likely guess.
The map, the checks and the site data are the parts only Ragnarok can use; the
saving, groups and My steps would carry over to another season.

## 9. Later, if wanted

- **Turn a plan to another camp.** The map is identical when turned half way
  round: all 459 sites and all links match, so a plan for Camp 1 fits Camp 5, 2
  fits 6, 3 fits 7 and 4 fits 8. A quarter turn matches 453 of 459; the
  differences are four Outposts and two temples in the centre. No turn takes an
  odd camp to an even one.
- Mithril totals, a done or failed mark per step, Discord reminders, route
  suggestions.

## 10. Left to the builder

File layout, component split, whether the map draws through `PannableMap` or its
own drawing (reuse is preferred), exact wording, and how to slice the work. The
suggested order is site data and checks first, since they need no migration,
then the database, the editor, and My steps last. Text goes through the
dashboard's translation catalogues like every other page.
