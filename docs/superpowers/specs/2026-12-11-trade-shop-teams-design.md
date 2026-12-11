# Trade Shop war teams — design

2026-12-11. Owner: "the trade shop war (상회전) runs Mon/Wed/Fri at 12:00 server
time for about an hour; I want the members usually online from 11:40 for an
hour, and teams built from them in advance — 580's shops (level 1 Monday, 2
Wednesday, 3 Friday) and an expedition to 570's. Each team led by one i5." The
one-off list was built the same day from production (`log/2026-12.md`); this is
the tool that does it again every week.

## 1. The owner's answers (2026-12-11)

| Question | Answer |
|---|---|
| i5 | Headquarters level 55 (the roster's `hq_level`). |
| Strength | Squad 1 power, the arena number — not total power. |
| Who goes where | The strongest go to the expedition server: it is contested harder, 580 is shared with other alliances. |
| Targets | Each server has 5 level-1, 4 level-2, 3 level-3 shops. Aim: 580 3–4 / 2–3 / 2, 570 2–3 / 1–2 / 1. |
| "Can't come" | Members mark it themselves; officers can mark it for them too. |
| Positions | The 8-base sealing ring inside the shop's territory **and** bases around the outside so the other side cannot teleport close. The leader takes a ring slot too. |
| Who sees it | Members see the live plan: their team, their coordinate. Online habits and the tiering stay officers'. |

## 2. The game, as the Merchant tester already models it (owner, 2026-11-20)

A Trade Shop is a 5×5 footprint with a 17×17 territory; a base is 3×3; bases
never overlap each other or a footprint. Eight bases at fixed offsets seal the
territory (`placement.ts` `TRADE_SHOP_RING`, pinned by a test). Nothing here is
read from capture: the war has no ranking and the shops are on several servers
(log 12-10), so the plan is typed in, not observed.

**The outer ring is new and is an inference, not a rule the owner gave.** A 3×3
base needs three free tiles each way, so a line of bases with two-tile gaps is a
wall. Sixteen bases centred at Chebyshev distance 10 from the shop, five tiles
apart (corners included), leave no 3×3 spot anywhere closer than that ring: the
nearest base the other side can land is centred 13 tiles out. A test pins this.
Partial outer rings are the normal case (Monday's seven teams would need 168
people for 24 each), so the outer slots are ordered to spread round the shop:
the four side midpoints, then the four corners, then the eight between.

## 3. Data (0393)

Copied from Black Gold plans (0331) rather than invented: `hive.plan` to edit,
a save names its version and is refused (PT409) when the plan moved on, deleted
plans restorable, one live plan per level, the alliance scope as a restrictive
policy plus `guard_alliance_row`.

- `trade_war_plans` — alliance, `level` 1–3, name, note, live, version, stamps.
- `trade_war_teams` — per plan: ordinal, `server_id`, label, shop `x`/`y`
  (null until known).
- `trade_war_assignments` — one row per person per plan: team, `is_leader`,
  `dx`/`dy` from the shop's centre (both null = standing by, no spot). Offsets,
  not slot names, so a hand-placed base later needs no migration; the slot
  generator lives in the dashboard, as Black Gold's battlefield does.
- `trade_war_absences` — (alliance, player, war date). Written only by
  `set_trade_war_absence`: the account linked to the player (`user_players`) or
  a planner, and the player on the roster now. Read by planners and by the
  player's own account.
- `trade_war_candidates(p_days)` — officers only, definer (as 0389: it reads
  `offline_since`). One row per current member: HQ level, the newest arena
  defence power and its date, and the UTC dates the member was seen in the
  window 13:40–15:00 UTC (server 11:40–13:00) — online at a roster sweep, a
  logout in the window, joining a rally, or a teleport.

Members read live plans only; planners read every plan they may restore.

## 4. Who is "usually online" — `tradeShop.ts`

The window is sampled unevenly: most days no sweep falls in it. A date counts as
**covered** when at least 40% of the members were seen in the window that day
(on 2026-11-09…12-11 that picked out the seven days that had a full roster sweep
or rally traffic in it, 44–71 members each; every other date had 32 or fewer).
For each member, over covered dates:

- ◎ almost always: seen on ≥ 70% of covered dates, and on ≥ 60% of covered
  Mon/Wed/Fri dates (when there are any).
- ○ often: ≥ 55%, or ≥ 40% with at least one covered war day.
- △ sometimes: ≥ 25%, or two or more uncovered dates in the window.
- × rarely.
- new: joined after the first covered date and seen on fewer than 8 dates at all.

It is a floor: a session between sweeps leaves no mark.

## 5. Auto-build

For one level and one war date, members marked absent that date are left out.

1. Leaders: i5 members tiered ◎, by arena power. Expedition teams (any server
   other than the alliance's) take the strongest; home teams take the weakest
   of the rest, so a strong i5 left over joins an expedition team as a member.
   Short of ◎ i5, ○ i5 fill in.
2. Members: ◎ and ○ by arena power. The strongest fill the expedition teams'
   share of places (teams are the same size), the rest go home; within a
   server, each next member joins the team with the fewest people, then the
   lowest total.
3. Spots: in each team the leader and then members by arena power take the
   inner ring, then the outer ring in its order; the rest stand by.

Everything after that is the planner's hand: move a member, change a spot,
change the leader.

## 6. Not in this change

Drag-placing bases on the map (the offsets allow it later), Discord pings for
the plan, the attendance afterwards (the war is not captured). The window is a
parameter of the read (minutes of the UTC day, default 13:40–15:00), but the
page does not offer another one yet.
