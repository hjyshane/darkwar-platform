# Siege and Merchant from typed numbers

Date: 2026-12-28. Design approved by the owner the same day.

## Why

The dashboard is opening to players of server 580 outside our alliances, through
the `community` role. The Siege simulator and the Merchant builder are built from
our roster, so an outsider would see nothing. Both get a half that works from what
the reader types. Everybody gets it, not only community accounts.

## Two halves

`features/personalPlans/OursOrTyped.tsx` puts a switch on both pages. Members open
on the alliance half, as before. A community account is given only the typed half:
the alliance half is never mounted for it, so none of its reads runs. While the
role is unknown neither is mounted.

## Siege calculator

- **Input.** Garrison power with every squad at home; optionally the number the
  game shows with squads out, the squads with who is away, and reinforcements.
- **Output.** The round it holds to, the exact extra power for the round aimed at,
  and a sortable table of the power needed in every round.
- **Held** = defense is at least the wave's full power, in that round and every
  round before it. The model's clear chance stands beside it as an estimate fitted
  to one siege (2026-12-10, difficulty 5).
- **With squads out** and no typed number, the garrison is estimated the way the
  simulator does it, and the page says so.

### Where the round numbers come from

The client table `aps_monster`, rows 201101 to 201825 (difficulty 1-8, round 1-25),
field `recommend_power`; zombies from `army`. The rows are the same in client builds
1645,22513 and 1.250.675.

| Difficulty | Status |
| --- | --- |
| 5 | Verified: all 25 powers match the ones read off the screen, within its rounding |
| 1-4, 6-8 | Same table and fields, not compared with a live screen |
| 9 and up | Unknown. The page says so and takes typed powers |

Nothing is extrapolated.

## Merchant builder

`typedPeople.ts` turns a typed person into the `Candidate` that `autoBuild` takes,
so teams, spots and coordinates come from the code the alliance plans use. A person
ticked "May lead" counts as an i5; everybody typed counts as coming. Names are
plain text, never matched to a player or an account. Up to 120 people, 12 teams.

## Saving: `public.personal_plans` (0465)

One table for both kinds, the way `planner_plans` works:

- Own rows only. Community, member, officer and admin accounts; a viewer and a
  signed-out visitor get nothing.
- Tagged by a trigger with the author's linked character when there is one.
- At most 50 plans per account and 64 kB per plan.
- Rows follow when accounts are merged (0404).
- The stored JSON is untrusted: `siegeFromJson` and `planFromJson` rebuild it within
  bounds, and drop seats that cannot be.
- Listed in My account under Plans, beside Planner plans. Either list still shows
  when the other fails to load.

A personal plan never writes to the alliance's siege data or merchant plans.

## Left for later

Opening the two routes to community accounts (`community: true` in
`lib/routeTable.ts` and the pinned list in its test) is one small commit after the
community access PR is merged, because that PR owns those lines.
