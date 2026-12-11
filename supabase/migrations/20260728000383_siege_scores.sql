-- 0383: siege_scores - the Zombie Siege personal board, captured.
--
-- Asked for on 2026-12-10, during a siege: keep each member's siege score
-- without anybody copying it off the screen, so the siege can be planned
-- (who reinforces whom) against what members actually scored.
--
-- The source is `rank.get` with board `type` 17, the siege's personal
-- ranking. Checked against the game on 2026-12-10: the iPhone account's own
-- row read 514,833 (rank 91) at 16:11 UTC and 962,379 (rank 23) at 16:23,
-- exactly the event screen's numbers. The board is the WHOLE server's
-- (402 players that day, every CBFW member among them), so players of other
-- alliances land here too; membership is decided at read time from the roster
-- (CLAUDE.md: never players.current_alliance_id).
--
-- The board is only captured when somebody opens it. Scores only grow inside a
-- siege, so the latest read of the day is the member's score so far; every
-- read is kept as a row. siege_score_reads keeps one row per read, so the page
-- can say when the board was last saved: the member rows dedupe on an
-- unchanged entry and cannot.
--
-- NOT here: the siege's alliance board (`rank.get` type 18), the waves, the
-- battles. Those rest on the battle stream, which is not promoted.

create table public.siege_scores (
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

  -- The server the player is on (the board's serverId, else the uid's).
  server_id int not null references public.servers (server_id),
  player_id uuid references public.players (player_id),
  game_uid bigint not null,
  -- The game day of the read (02:00 UTC turnover). A siege runs inside one.
  held_on date not null,
  rank int check (rank is null or rank > 0),
  score bigint not null check (score >= 0)
);

create index siege_scores_server_day_idx
  on public.siege_scores (server_id, held_on, game_uid, captured_at desc);
create index siege_scores_player_idx
  on public.siege_scores (player_id, captured_at desc);

comment on table public.siege_scores is
  'Zombie Siege personal board (rank.get type 17, 0383): one row per player '
  'per distinct read. The whole server''s board; scores only grow in a siege.';

alter table public.siege_scores enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.siege_scores from anon, authenticated;
grant select on public.siege_scores to authenticated;
grant all on public.siege_scores to service_role;

create policy member_read on public.siege_scores
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

create table public.siege_score_reads (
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

  held_on date not null,
  entries int not null check (entries >= 0),
  top_score bigint not null check (top_score >= 0)
);

create index siege_score_reads_day_idx
  on public.siege_score_reads (collected_from_server_id, held_on, captured_at desc);

comment on table public.siege_score_reads is
  'One row per time the Zombie Siege personal board was opened (0383), whether '
  'or not anybody''s score had changed. Says when, not who.';

alter table public.siege_score_reads enable row level security;
revoke all on public.siege_score_reads from anon, authenticated;
grant select on public.siege_score_reads to authenticated;
grant all on public.siege_score_reads to service_role;

create policy member_read on public.siege_score_reads
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- ---------------------------------------------------------------------------
-- The page's read: every current member of the alliance being viewed, with
-- their latest score on one siege day (the latest day any member scored, when
-- none is given) and when the board was last read that day. One row per
-- member — a member not on the board is a null score, not a missing row.

create function public.siege_member_scores(p_held_on date default null)
returns table (
  held_on date,
  player_id uuid,
  game_uid bigint,
  current_name text,
  member_rank int,
  score bigint,
  rank int,
  captured_at timestamptz,
  last_read_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  with alliance as (
    select a.alliance_id, a.server_id
      from public.alliances a
     where a.alliance_id = (select public.active_alliance())
  ),
  members as (
    select r.player_id, r.game_uid, r.member_rank
      from public.alliance_roster_latest r
      join alliance a on a.alliance_id = r.alliance_id
  ),
  day as (
    select coalesce(
      p_held_on,
      (select max(s.held_on)
         from public.siege_scores s
         join members m on m.game_uid = s.game_uid
        where s.server_id = (select a.server_id from alliance a))
    ) as held_on
  ),
  latest as (
    select distinct on (s.game_uid) s.game_uid, s.score, s.rank, s.captured_at
      from public.siege_scores s
      join members m on m.game_uid = s.game_uid
     where s.server_id = (select a.server_id from alliance a)
       and s.held_on = (select d.held_on from day d)
     order by s.game_uid, s.captured_at desc, s.score desc
  )
  select d.held_on, m.player_id, m.game_uid, p.current_name, m.member_rank::int,
         l.score, l.rank, l.captured_at,
         (select max(r.captured_at)
            from public.siege_score_reads r
           where r.held_on = d.held_on
             and r.collected_from_server_id = (select a.server_id from alliance a))
    from day d
    cross join members m
    join public.players p on p.player_id = m.player_id
    left join latest l on l.game_uid = m.game_uid
   where d.held_on is not null
   order by l.score desc nulls last, p.current_name;
$$;

comment on function public.siege_member_scores(date) is
  'Zombie Siege score per current member on one siege day (0383): the latest '
  'captured read, and when the board was last read. Scoped to the alliance '
  'being viewed. One row per member.';

revoke all on function public.siege_member_scores(date) from public, anon;
grant execute on function public.siege_member_scores(date) to authenticated;
