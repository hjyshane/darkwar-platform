"""Read-only, offline review of 580 CBFW observations for migration 0469.

Only --export creates a new local file. No credentials, network or live writes.
See recover_kill_day.ko.md. Python 3.10+.
"""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sqlite3

UTC = timezone.utc
DAY = timedelta(days=1)
RESET = timedelta(hours=2)
CITY = "world_city_snapshots"
ROSTER = "alliance_member_snapshots"


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError
    t = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if t.tzinfo is None:
        raise ValueError
    return t.astimezone(UTC)


def days(now):
    today = (now - RESET).date()
    saturday = today - (today.weekday() - 5) % 7 * DAY
    return [saturday - 7 * i * DAY for i in range(12)]


def journals(paths, dates):
    # Each game day spans two daily UTC archives. Include live.db as well:
    # unsynced rows may still be there after an archive run.
    files = set()
    for path in paths:
        if path.is_dir():
            paths_in_dir = [path / "live.db"] + [
                path / f"journal-{d + off * DAY}.db" for d in dates for off in (0, 1)
            ]
            files.update(p.resolve() for p in paths_in_dir if p.is_file())
        elif path.is_file():
            files.add(path.resolve())
        else:
            raise ValueError("Input file or directory not found")
    if not files:
        raise ValueError("No matching journals")
    return sorted(files)


def integer(value):
    return type(value) is int and 0 < value <= 9223372036854775807


def counters(raw):
    """Same three optional fields as internal.kill_day_counters, never the payload."""
    hp = [None, None, None]
    text = (raw.get("3") or [None])[0]
    if not isinstance(text, str) or len(text) > 16384 or not re.fullmatch("[a-fA-F0-9]+", text):
        return tuple(hp)
    try:
        data = bytes.fromhex(text)
        pos = 0

        def varint():
            nonlocal pos
            n = 0
            for shift in range(0, 64, 7):
                b = data[pos]
                pos += 1
                n |= (b & 127) << shift
                if b < 128:
                    return n if shift < 56 else -1
            raise ValueError

        while pos < len(data):
            tag = varint()
            if not 8 <= tag <= 2147483647:
                raise ValueError
            wire = tag & 7
            if wire == 0:
                value = varint()
                if tag in (80, 104, 192) and 0 < value <= 4294967295:
                    hp[(80, 104, 192).index(tag)] = value
            elif wire in (1, 5):
                pos += 8 if wire == 1 else 4
            elif wire == 2:
                size = varint()
                if size < 0:
                    raise ValueError
                pos += size
            else:
                raise ValueError
        if pos != len(data):
            raise ValueError
    except (IndexError, ValueError):
        return (None, None, None)
    return tuple(hp)


def read(files, table, dates, now, stats):
    for source in files:
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as db:
            db.execute("pragma query_only = on")
            db.execute("pragma trusted_schema = off")
            # Stream only the relevant normalized rows. created_at is sync/processing
            # time and is deliberately not used for day membership.
            rows = db.execute("select row_json from normalized_rows where target_table=?", (table,))
            for (blob,) in rows:
                try:
                    doc = json.loads(blob)
                    row = doc["row"]
                    when = timestamp(row["captured_at"])
                    day = (when - RESET).date()
                    if day not in dates or when > now:
                        continue
                    uid = row["game_uid"]
                    ref = doc.get("entity_refs", {}).get("alliance") or {}
                    if not integer(uid) or not isinstance(ref, dict):
                        raise ValueError
                    yield day, uid, when, row, ref
                except (KeyError, AttributeError, TypeError, ValueError, OverflowError):
                    stats["invalid_record"] += 1


def collect(files, dates, now, team):
    stats = Counter()
    roster = set()
    conflicts = set()
    for d, uid, _, row, ref in read(files if team else [], ROSTER, dates, now, stats):
        if (row.get("server_id") == 580 and ref.get("server_id") == 580
                and ref.get("external_id") == team):
            roster.add((d, uid))
        else:
            conflicts.add((d, uid))

    scans = {}
    ambiguous = set()
    for d, uid, when, row, ref in read(files, CITY, dates, now, stats):
        server = row.get("map_server_id")
        if (row.get("server_id") if server is None else server) != 580:
            continue
        member = (d, uid)
        ver = re.fullmatch(r"1\.(\d+)\.\d+", str(row.get("parser_version")))
        if not ver or int(ver[1]) < 4 or "shield_end_at" not in row:
            stats["no_shield_field"] += 1
            continue
        old = int(ver[1]) < 7
        if old:
            if member not in roster:
                stats["legacy_without_local_roster"] += 1
                continue
            if (ref or row.get("in_alliance") is not None or row.get("alliance_id")
                    or row.get("alliance_code")):
                conflicts.add(member)
                continue
        elif (row.get("in_alliance") is not True or ref.get("server_id") != 580
              or (team and ref.get("external_id") != team)
              or (not team and "CBFW" not in (row.get("alliance_code"), ref.get("code")))
              or any(code not in (None, "", "CBFW") for code in
                     (row.get("alliance_code"), ref.get("code")))):
            # An explicit team change or a teamless sighting prevents a
            # legacy sighting for that player-day from being reassigned.
            conflicts.add(member)
            continue
        try:
            end = row["shield_end_at"]
            shielded = end is not None and timestamp(end) > when
            raw = row.get("raw") or {}
            city = (raw.get("100") or [None])[0]
            values = (shielded, city if integer(city) else None, *counters(raw))
        except (KeyError, AttributeError, TypeError, ValueError, OverflowError):
            stats["invalid_tile"] += 1
            continue
        key = (d, uid, when)
        if key in scans and scans[key] != values:
            ambiguous.add(key)
        else:
            scans[key] = values

    result = {k: v for k, v in scans.items() if k[:2] not in conflicts and k not in ambiguous}
    stats["conflicting_team_or_server"] = len({k[:2] for k in scans} & conflicts)
    stats["conflicting_same_time"] = len(ambiguous)
    return result, stats


# COPY accepts only locally validated integers, UTC timestamps, booleans and
# nulls. The optional input identifier is validated separately as 32 hex digits.
SETUP = r"""\set ON_ERROR_STOP on
\if :{?apply}
\else
\set apply 0
\endif
begin;
set local search_path = pg_catalog, pg_temp;
set local timezone = 'UTC';
create temp table kd_stage (
  game_uid bigint not null check (game_uid > 0),
  seen_at timestamptz not null check (internal.is_kill_day(seen_at)),
  shielded boolean not null,
  city bigint check (city > 0),
  hp_time bigint check (hp_time between 1 and 4294967295),
  hp_value bigint check (hp_value between 1 and 4294967295),
  timer_end bigint check (timer_end between 1 and 4294967295),
  primary key(seen_at,game_uid)
) on commit drop;
copy kd_stage from stdin;
"""

VALIDATE = r"""\.
create temp table kd_team on commit drop as
  select alliance_id from public.alliances
   where server_id = 580 and current_code = 'CBFW' and is_own
     and external_id = '@team@';
do $check$
begin
  if (select count(*) from kd_team) <> 1 then raise exception 'Team mismatch'; end if;
  if (select count(*) from kd_stage) <> @count@ then raise exception 'Incomplete file'; end if;
end $check$;
create temp table kd_checked on commit drop as
with days as materialized (select * from internal.kill_day_windows()),
members as materialized (
  select d.starts, r.game_uid, t.alliance_id
    from days d
    join public.alliance_member_snapshots r
      on r.captured_at >= d.starts and r.captured_at < least(d.ends,now())
    cross join kd_team t
   group by d.starts, r.game_uid, t.alliance_id
  having bool_and((r.alliance_id = t.alliance_id and r.server_id = 580) is true)
),
conflicts as materialized (
  select distinct d.starts, w.game_uid
    from days d join public.world_city_snapshots w
      on w.captured_at >= d.starts and w.captured_at < d.ends
    cross join kd_team t
   where coalesce(w.map_server_id, w.server_id) = 580
     and (w.in_alliance is false or w.alliance_id <> t.alliance_id
          or (w.alliance_code is not null and w.alliance_code <> 'CBFW'))
)
select d.starts,m.alliance_id,s.*
  from kd_stage s join days d on s.seen_at >= d.starts and s.seen_at < d.ends
  join members m on m.starts = d.starts and m.game_uid = s.game_uid
  left join conflicts c on c.starts = d.starts and c.game_uid = s.game_uid
 where c.game_uid is null and s.seen_at <= now();
select count(*) as staged, (select count(*) from kd_checked) as eligible from kd_stage;
select c.starts::date as kill_day_utc, count(distinct c.game_uid) as members,
       count(*) as scans, count(*) filter (where k.game_uid is null) as to_add
  from kd_checked c left join internal.kill_day_scans k using (alliance_id, seen_at, game_uid)
 group by c.starts order by c.starts;
\if :apply
insert into internal.kill_day_scans
  (alliance_id,game_uid,seen_at,shielded,city,hp_time,hp_value,timer_end)
select alliance_id,game_uid,seen_at,shielded,city,hp_time,hp_value,timer_end
  from kd_checked
on conflict (alliance_id,seen_at,game_uid) do nothing;
commit;
\else
rollback;
\endif
"""


def export(path, team, scans):
    if not re.fullmatch("[0-9a-f]{32}", team or ""):
        raise ValueError("A 32-digit lowercase hex --alliance-id is required for export")
    if not scans:
        raise ValueError("No qualifying observations to export")
    # Never overwrite an existing file. On Windows use a private directory.
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600),
                   "w", encoding="ascii", newline="\n") as out:
        out.write(SETUP)
        for (_, uid, when), (up, *values) in sorted(scans.items()):
            fields = [str(uid), when.isoformat(), "t" if up else "f"]
            fields.extend(str(n) if n is not None else r"\N" for n in values)
            out.write("\t".join(fields) + "\n")
        out.write(VALIDATE.replace("@team@", team).replace("@count@", str(len(scans))))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path, nargs="+", help="SQLite journals or directories")
    parser.add_argument("--alliance-id", help="CBFW external_id in public.alliances, 32 hex digits")
    parser.add_argument("--export", type=Path, help="new private file for later psql review")
    args = parser.parse_args()
    if args.alliance_id and not re.fullmatch("[0-9a-f]{32}", args.alliance_id):
        parser.error("Expected a 32-digit lowercase hexadecimal alliance ID")
    if not args.alliance_id:
        if args.export:
            parser.error("--export requires --alliance-id")
        print("No alliance ID: counting explicitly tagged CBFW map rows only. Legacy rows skipped.")
    now = datetime.now(UTC)
    dates = days(now)
    try:
        files = journals(args.sources, dates)
        scans, stats = collect(files, dates, now, args.alliance_id)
        print(f"{len(files)} journal(s); candidate scans before database roster validation")
        print("UTC start   members  scans  unshielded_members  hp_samples  first_utc  last_utc")
        for day in dates:
            rows = [(uid, at, v) for (d, uid, at), v in scans.items() if d == day]
            times = sorted(t for _, t, _ in rows)
            print(day, len({u for u, _, _ in rows}), len(rows),
                  len({u for u, _, v in rows if not v[0]}),
                  sum(v[3] is not None for _, _, v in rows),
                  times[0].isoformat() if times else "-", times[-1].isoformat() if times else "-")
        print("Diagnostics:", dict(stats))
        if args.export:
            export(args.export, args.alliance_id, scans)
            print("Private psql file created. No database changes.")
    except (ValueError, OSError, sqlite3.Error) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
