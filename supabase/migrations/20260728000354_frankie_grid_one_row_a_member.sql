-- 0354: Frankie's grid, one row per member.
--
-- Reported 2026-11-28: the 11-28 Frankie was not on the page. It was in the
-- database -- the board was read at 11-29 01:31 UTC, 42 members, 874G -- and
-- the page could not reach it.
--
-- boss_damage_by_event (0277, 0308) returns one row per member PER EVENT: the
-- roster of the day against every event on record. Sixteen event days by a
-- roster of 84 to 94 is some 1,400 rows, PostgREST answers with the first
-- 1,000, and the function orders by event_day, so what falls off is the NEWEST
-- event. It crossed 1,000 some time in November and every event since has been
-- pushing an older "newest" out of sight. A larger limit does nothing (the cap
-- is the server's); the rule here is that a screen counting people gets one row
-- per person (0144, 0147).
--
-- boss_damage_grid folds the same cells: one row per member who has a cell on
-- any event, the events as one object keyed by game day. A key is present
-- exactly when boss_damage_by_event had a cell (the member was in the alliance
-- that day, or has damage on it), and its damage is null where they did not
-- hit. Nothing about which cells exist changes -- this reads 0308's function.
-- Rows are everybody ever in a grid, 155 today.
--
-- boss_damage_by_event stays: member pages and tests read it for one range.
-- Security invoker, like the function it reads, so every rule of 0308 holds.

create function public.boss_damage_grid(p_from date default null, p_to date default null)
returns table (
  player_id uuid,
  game_uid bigint,
  current_name text,
  member_rank int,
  events jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.player_id, c.game_uid, c.current_name, c.member_rank,
         jsonb_object_agg(
           c.event_day::text,
           jsonb_build_object('damage', c.damage, 'rank', c.rank, 'source', c.source))
    from public.boss_damage_by_event(p_from, p_to) c
   group by c.player_id, c.game_uid, c.current_name, c.member_rank
   order by c.current_name, c.player_id;
$$;

comment on function public.boss_damage_grid(date, date) is
  'Frankie damage, one row per member (0354): events is an object keyed by '
  'game day, {damage, rank, source}, with a key for every event the member has '
  'a cell on in boss_damage_by_event and a null damage where they did not hit. '
  'Folded so the row count is the member count, under the 1,000-row cap.';

revoke all on function public.boss_damage_grid(date, date) from public, anon;
grant execute on function public.boss_damage_grid(date, date) to authenticated;
