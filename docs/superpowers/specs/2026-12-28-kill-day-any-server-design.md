# Kill day radar for any opponent server

Approved by the owner on 2026-12-28. Migration 0463. Builds on 0423 to 0428 and 0444.

## Goal

The site opens to players of 580 who are in neither CBFW nor ACE (role `community`). Their
Alliance Duel opponent can be any server of the group. They name it and ask for a scan;
from then until the kill day ends its bases, marks and shield alarms work as they do for
the servers 579 and 580 face. Members can do the same for a server that is not ours to face.

## Can the collector open any server's map?

Evidence, without moving a game screen:

- The journal of the account on 580 holds fully zoomed-out views (`viewLvl` 1) of every
  server from 567 to 588, 294 to 310 distinct places each, on 2026-12-15. 566 and 583 have
  been scanned whole many times on kill days.
- The "World" window jump that the scan uses is on record for 566 and 579 to 585.
- 565 was seen ten times, never zoomed out. No server outside 565 to 588 was seen from 580.

So the group is taken as reachable and 565 as likely but unproven. A live trial moves the
collector's screen and is left to the owner. A server that does not open ends as "could not
scan" after two tries, with no loop.

## Which servers

`internal.kill_day_servers()`: `servers.is_tracked`, not merged away, not 579 or 580. Today
565 to 588 without those two.

- It is the group whose servers duel each other, and the one shown to be reachable.
- An admin already keeps it in Settings (0347), so a new server needs no migration.
- 579 and 580 are left out because their map would show our own bases.

The number is checked in the database, never passed on as free text (ADR-0002, amended).

## Limits

All in `ask_kill_day_scan`, under one lock. A refusal is an answer with a reason and a time to
come back. It never raises, so what was recorded stays.

| | Our opponents, member | Another server, member | Community account |
|---|---|---|---|
| When | any day | kill day | kill day |
| After the last scan | 5 min | 15 min | 15 min |
| One account | no limit | 1 per 15 min | 1 per 30 min |
| Everybody together | no limit | 2 per hour | 4 per hour |

- One open request per server. Joining it costs nothing.
- The members' limit for other servers is ours to set. A scan holds the screen for two to
  three minutes. With both our opponents read every ten minutes there is room for about one
  more map in ten, six an hour: four for the community, two for members.
- Asking for a map that is fresh puts the server on the radar and costs no scan.
- A map given up is not tried again for an hour.

## Order

The database hands out our own opponents first, then the oldest. On the kill day the
collector also holds another server's map back while either of our opponents' was read more
than ten minutes ago. A request for another server stays open for an hour (ours: 20 minutes).

## Who sees what

- Community, member, officer, admin: the servers above, once asked for. Viewers and the
  signed-out: nothing.
- Community accounts are not told whom 579 and 580 face before the day begins. Their shield
  alarms end with the day, or one ringing later in the week would tell.
- Bases of alliances living on 579 or 580 are left out wherever they stand, as before. Every
  way to a base (list, mark, alarm, push) goes through `kill_day_sightings`.
- Marks, alarms and pushes are each person's own.

## Cost

The minute's tracking takes about 14 ms for a server of 2,700 bases on the development PC and
0.3 s with all 22 on the radar. The page asks for one server's status every 20 seconds, only
while it is open.

## The page

Members keep their tabs and get "Another server". A community account sees only the picker.
The choice is remembered on the device. Before the kill day the page says when it opens; each
refusal gives its reason and time.

The route is open to community accounts (`community: true` for `killDay`), and
`460_community_reads_test.sql` checks that they may call everything the page calls.

## Older halves

- Old page, new database: `request_kill_day_scan` answers as before.
- New page, old database: no "Another server", and the old function is asked.
- Old collector, new database: reads the list without the new column. It would read other
  servers in the order given and never report one as failed; the request lapses in an hour.
- New collector, old database: every request counts as ours.

## Not done here

Showing a community account whom its own alliance faces: the duel screen is read only by
accounts in CBFW and ACE.
