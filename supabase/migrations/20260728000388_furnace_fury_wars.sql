-- 0388: furnace_fury_wars - the Furnace Fury battles, from the game's own
-- history screen.
--
-- Furnace Fury is the Soul Stone war: two alliances of the season group
-- attack each other's alliance centres for an hour and the winner takes
-- season points. 0212 captured who fought, but only from the member board of
-- the day, and only on a day somebody opened it; nothing recorded WHEN a
-- battle ran, against whom, or how it ended. The alliance's battle history
-- screen has all of that (asked for on 2026-12-11).
--
-- Two commands, one entry shape (normalize/furnace_fury_wars.py 1.0.0):
-- `domain.al.his`, the viewing alliance's own battles this season, and
-- `domain.al.war.result`, the season group's recent battles, every alliance's.
-- Each battle is one row PER SIDE, so an alliance's battles are a plain filter
-- and `server_id` is that alliance's own server (CLAUDE.md). A battle read
-- from both screens keys each side the same way and is not stored twice.
--
-- Checked against the game on 2026-12-11: CBFW's 12-08 battle started 04:00
-- UTC, was decided at 04:34:12 by the opponent's third centre (a knockout),
-- and lists 50 CBFW fighters; the day's member board, read at 04:34:48, held
-- exactly those 50 members with the same scores. Battles start at 04:00,
-- 13:00 or 22:00 UTC (the group's 12-08 results). Times are epoch
-- milliseconds on the wire.
--
-- THE HISTORY SCREEN'S MEMBER BOARDS (`domain.al.war.member.score.his`) go to
-- the existing furnace_fury_scores, not here: same shape as the day's board,
-- dated by the BATTLE's game day (its request names the battle; the response
-- does not — request_log.with_request pairs them), keyed in the day board's
-- namespace. So a past battle nobody opened on the day reaches every reader
-- of that table (attendance, event verdicts) without a change to any of them.
--
-- NOT here: `createtc` and `occupy` (kept in raw — what they count is not
-- settled), the battle's live state (`al.fight.act.info`, not promoted), and
-- the time-slot judgment this makes possible (which slot each alliance fights
-- in, set by `domain.al.set.avoid.time`) — a later change.

create table public.furnace_fury_wars (
  snapshot_id uuid primary key,
  observation_id uuid not null,
  source_command text not null,
  parser_version text not null,
  idempotency_key text not null unique,
  captured_at timestamptz not null,
  collector_id uuid not null references public.collectors (collector_id),
  collected_from_server_id int not null references public.servers (server_id),
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),

  -- This side's alliance and its own server.
  server_id int not null references public.servers (server_id),
  alliance_id uuid references public.alliances (alliance_id),
  alliance_external_id text not null,
  -- The other side. Its server may be outside the tracked group, so no key.
  opponent_external_id text not null,
  opponent_server_id int,
  -- The game day the battle started on (02:00 UTC turnover), for joining
  -- furnace_fury_scores.held_on.
  held_on date not null,
  ready_at timestamptz not null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  -- When it was decided: the knockout, or a few seconds after ended_at.
  decided_at timestamptz,
  knockout boolean not null,
  attacker boolean,
  won boolean,
  fighters int check (fighters is null or fighters >= 0),
  -- alScore: the alliance's score in the battle as the game reports it. NOT
  -- the sum of its member board (12-08: 94,250,663 against 814,992,540).
  war_score bigint,
  centres_destroyed int check (centres_destroyed is null or centres_destroyed >= 0),
  -- placeAssemble: season points this side took (0 for the loser).
  season_points bigint,
  -- allianceSeasonScore and changeRank as the battle left them.
  season_score bigint,
  rank_change int,
  constraint furnace_fury_wars_times check (ready_at <= started_at and started_at <= ended_at)
);

create index furnace_fury_wars_server_idx
  on public.furnace_fury_wars (server_id, started_at desc);
create index furnace_fury_wars_alliance_idx
  on public.furnace_fury_wars (alliance_external_id, started_at desc, captured_at desc);

comment on table public.furnace_fury_wars is
  'Furnace Fury (Soul Stone war) battles from the history screens '
  '(domain.al.his, domain.al.war.result; 0388): one row per side per battle '
  'per distinct read. Times are UTC.';

alter table public.furnace_fury_wars enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.furnace_fury_wars from anon, authenticated;
grant select on public.furnace_fury_wars to authenticated;
grant all on public.furnace_fury_wars to service_role;

create policy member_read on public.furnace_fury_wars
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- ---------------------------------------------------------------------------
-- The read: the battles of the alliance being viewed, newest first, one row
-- per battle with the opponent beside it and how many of the alliance's
-- members are on a captured board for that day. The latest read of a side
-- wins (decided_at differs by a few ms between the two screens).

create function public.furnace_fury_war_history()
returns table (
  started_at timestamptz,
  held_on date,
  ended_at timestamptz,
  decided_at timestamptz,
  knockout boolean,
  attacker boolean,
  won boolean,
  fighters int,
  war_score bigint,
  centres_destroyed int,
  season_points bigint,
  season_score bigint,
  rank_change int,
  opponent_external_id text,
  opponent_name text,
  opponent_code text,
  opponent_server_id int,
  opponent_fighters int,
  opponent_war_score bigint,
  opponent_centres_destroyed int,
  opponent_season_points bigint,
  board_members int,
  captured_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  with alliance as (
    select a.external_id
      from public.alliances a
     where a.alliance_id = (select public.active_alliance())
  ),
  ours as (
    select distinct on (w.started_at) w.*
      from public.furnace_fury_wars w
     where w.alliance_external_id = (select a.external_id from alliance a)
     order by w.started_at, w.captured_at desc
  )
  select o.started_at, o.held_on, o.ended_at, o.decided_at, o.knockout, o.attacker,
         o.won, o.fighters, o.war_score, o.centres_destroyed, o.season_points,
         o.season_score, o.rank_change,
         o.opponent_external_id, opp_alliance.current_name, opp_alliance.current_code,
         coalesce(opp.server_id, o.opponent_server_id),
         opp.fighters, opp.war_score, opp.centres_destroyed, opp.season_points,
         (select count(distinct s.game_uid)::int
            from public.furnace_fury_scores s
           where s.alliance_external_id = o.alliance_external_id
             and s.held_on = o.held_on),
         o.captured_at
    from ours o
    left join lateral (
      select w.*
        from public.furnace_fury_wars w
       where w.alliance_external_id = o.opponent_external_id
         and w.started_at = o.started_at
       order by w.captured_at desc
       limit 1
    ) opp on true
    left join public.alliances opp_alliance on opp_alliance.alliance_id = opp.alliance_id
   order by o.started_at desc;
$$;

comment on function public.furnace_fury_war_history() is
  'Furnace Fury battles of the alliance being viewed (0388), newest first: '
  'times, result, both sides'' fighters and points, and how many members are '
  'on a captured board for that day. One row per battle.';

revoke all on function public.furnace_fury_war_history() from public, anon;
grant execute on function public.furnace_fury_war_history() to authenticated;
