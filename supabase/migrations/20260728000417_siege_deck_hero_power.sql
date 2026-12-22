-- 0417: siege_member_lineups - the arena deck's hero powers
--
-- The siege simulator can build a member's squads from their heroes ("From my
-- heroes", My best tab). It needs each hero's own power. The rally lineups in
-- this read have carried it since 0386 (`lineups[].heroes[].power`); the arena
-- defence deck (`garrison.heroes`) gave only the hero and its stars, although
-- arena_entry_heroes has had hero_power since 0025.
--
-- The deck is usually a member's five strongest heroes, and it is what a new
-- garrison is measured against. Without its powers the page leaves that deck
-- as it is and builds squads from the other heroes only, so it works before
-- this is applied, but on less than the whole roster.
--
-- Nothing else changes: 0390's body with one more key per deck hero. The same
-- columns, rows and order, and create or replace keeps the grants (anon none,
-- authenticated execute). hero_power is null where the entry did not carry one.
-- No new exposure: the function is security invoker and arena_entry_heroes is
-- read under the same policy as before.

create or replace function public.siege_member_lineups(p_since interval default interval '90 days')
returns table (
  player_id uuid,
  game_uid bigint,
  current_name text,
  city_pos int,
  city_seen_at timestamptz,
  join_pace real,
  join_legs int,
  month_card_until timestamptz,
  garrison jsonb,
  lineups jsonb,
  max_at_once int,
  four_at_once_at timestamptz,
  pass_until timestamptz,
  pass_seen_at timestamptz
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
    select r.player_id, r.game_uid
      from public.alliance_roster_latest r
      join alliance a on a.alliance_id = r.alliance_id
  ),
  marches as (
    select s.game_uid, s.march_uuid, s.is_leader, s.march_target, s.march_status, s.from_pos,
           s.to_pos, s.started_at, s.arrives_at, s.units, s.troop_factor,
           s.heroes, s.month_card_until, s.captured_at
      from public.alliance_march_snapshots s
      join members m on m.game_uid = s.game_uid
     where s.server_id = (select a.server_id from alliance a)
       and s.captured_at >= now() - p_since
  ),
  city as (
    -- An arrived joining march starts at the LEADER's city: never a home.
    select distinct on (mc.game_uid) mc.game_uid, mc.from_pos, mc.captured_at
      from marches mc
     where mc.from_pos is not null
       and (mc.is_leader or mc.march_status = 1)
     order by mc.game_uid, mc.captured_at desc
  ),
  legs as (
    select l.game_uid,
           extract(epoch from (l.arrives_at - l.started_at))
             / sqrt(l.dx * l.dx + l.dy * l.dy) as pace
      from (
        select mc.game_uid, mc.started_at, mc.arrives_at,
               ((mc.from_pos % 1000) - (mc.to_pos % 1000))::float8 as dx,
               ((mc.from_pos / 1000) - (mc.to_pos / 1000))::float8 as dy
          from marches mc
         where not mc.is_leader
           and mc.march_target = 6
           and mc.march_status = 1
           and mc.from_pos is not null
           and mc.to_pos is not null
           and mc.arrives_at > mc.started_at
      ) l
     where l.dx <> 0 or l.dy <> 0
  ),
  pace as (
    select g.game_uid,
           percentile_cont(0.5) within group (order by g.pace)::real as pace,
           count(*)::int as legs
      from legs g
     group by g.game_uid
  ),
  pass as (
    select distinct on (mc.game_uid) mc.game_uid, mc.month_card_until
      from marches mc
     order by mc.game_uid, mc.captured_at desc
  ),
  sets as (
    select distinct on (x.game_uid, x.hero_key)
           x.game_uid, x.heroes, x.units, x.troop_factor, x.captured_at
      from (
        select mc.*,
               (select string_agg(h ->> 'hero_id', '.' order by (h ->> 'hero_id')::int)
                  from jsonb_array_elements(mc.heroes) h) as hero_key
          from marches mc
         where jsonb_array_length(mc.heroes) >= 4
      ) x
     order by x.game_uid, x.hero_key, x.captured_at desc
  ),
  lineups as (
    select k.game_uid,
           jsonb_agg(
             jsonb_build_object(
               'heroes', k.heroes,
               'units', k.units,
               'troop_factor', k.troop_factor,
               'seen_at', k.captured_at
             )
             order by k.captured_at desc
           ) as lineups
      from (
        select st.*, row_number() over (partition by st.game_uid order by st.captured_at desc) as n
          from sets st
      ) k
     where k.n <= 8
     group by k.game_uid
  ),
  -- Marches out at once. A march (its own uuid) certainly existed from when
  -- it set out to the last capture that still listed it; spans that overlap
  -- were out together. A lower bound: a gathering march is never in a rally.
  spans as (
    select mc.game_uid, mc.march_uuid,
           min(mc.started_at) as set_out, max(mc.captured_at) as last_seen
      from marches mc
     where mc.started_at is not null
     group by mc.game_uid, mc.march_uuid
    having max(mc.captured_at) >= min(mc.started_at)
  ),
  edges as (
    select sp.game_uid, sp.set_out as at, 1 as step from spans sp
    union all
    select sp.game_uid, sp.last_seen, -1 from spans sp
  ),
  running as (
    -- At one instant a march setting out counts before one ending.
    select e.game_uid, e.at,
           sum(e.step) over (partition by e.game_uid order by e.at, e.step desc
                             rows between unbounded preceding and current row) as out_now
      from edges e
  ),
  together as (
    select r.game_uid, max(r.out_now)::int as max_at_once,
           max(r.at) filter (where r.out_now >= 4) as four_at_once_at
      from running r
     group by r.game_uid
  ),
  -- The last pass the game showed (it stopped in 2026-10): RLS shows it to
  -- officers (0092) and to nobody else, so a member reads null here.
  known_pass as (
    select mm.player_id, mm.expires_at, mm.observed_at
      from public.player_month_cards mm
      join members m on m.player_id = mm.player_id
  ),
  arena as (
    -- Per member, newest first, by arena_entries_player_captured_idx (0003):
    -- the walk stops at the first reading with a power.
    select m.player_id, e.snapshot_id, e.defense_power, e.captured_at
      from members m
      cross join lateral (
        select x.snapshot_id, x.defense_power, x.captured_at
          from public.arena_entries x
         where x.player_id = m.player_id
           and x.defense_power is not null
         order by x.captured_at desc
         limit 1
      ) e
  ),
  garrison as (
    select a.player_id,
           jsonb_build_object(
             'power', a.defense_power,
             'seen_at', a.captured_at,
             'heroes', coalesce(
               (select jsonb_agg(
                         jsonb_build_object(
                           'hero_id', h.hero_id, 'star', h.star, 'power', h.hero_power)
                         order by h.slot nulls last, h.hero_id)
                  from public.arena_entry_heroes h
                 where h.arena_entry_id = a.snapshot_id),
               '[]'::jsonb)
           ) as garrison
      from arena a
  )
  select m.player_id, m.game_uid, p.current_name,
         c.from_pos, c.captured_at,
         pc.pace, coalesce(pc.legs, 0),
         ps.month_card_until,
         g.garrison,
         coalesce(l.lineups, '[]'::jsonb),
         tg.max_at_once,
         tg.four_at_once_at,
         greatest(kp.expires_at, ps.month_card_until),
         kp.observed_at
    from members m
    join public.players p on p.player_id = m.player_id
    left join city c on c.game_uid = m.game_uid
    left join pace pc on pc.game_uid = m.game_uid
    left join pass ps on ps.game_uid = m.game_uid
    left join garrison g on g.player_id = m.player_id
    left join lineups l on l.game_uid = m.game_uid
    left join together tg on tg.game_uid = m.game_uid
    left join known_pass kp on kp.player_id = m.player_id
   order by p.current_name;
$$;

comment on function public.siege_member_lineups(interval) is
  'The siege simulator''s member read (0386, 0387, 0390, 0417): per current member of the '
  'alliance being viewed, their city and march pace, arena defence deck with each hero''s '
  'power, the distinct lineups they marched with, the most marches seen out at once and '
  'when four were, and the last monthly pass the game showed. One row per member.';
