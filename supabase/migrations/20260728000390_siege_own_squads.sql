-- 0390: siege simulator - members' own siege squads, and the 4th march
--
-- Two things the simulator got wrong for a member, both from the game data
-- 0386 fills it with.
--
-- 1. THE SQUADS. 0386 reads lineups from rallies. Members change lineups
--    between a rally and a siege (the owner does), so a rally lineup is not
--    the siege one. siege_sim_own_squads lets each member put in their own
--    siege squads - garrison, how many may be out, and up to four squads -
--    and the page plans with those for them. Only for their own character
--    (user_players, 0193), only while it is on this alliance's roster, and
--    only for member/officer/admin; everyone in the alliance reads them, as
--    they read the simulator (0385). The simulator row itself stays
--    data.enter's: an entry here does not change what officers saved, it is
--    laid over it on the page, and deleting it goes back to that.
--
-- 2. THE 4TH MARCH. The monthly pass lets four squads out instead of three.
--    0386 took the pass from the rally pushes' monthCardEndTime, but since
--    2026-10-13 the game sends 0 for every player in every response: the
--    last real value anywhere (player_month_cards) was observed 2026-10-13
--    03:48 UTC, and the iPhone journal saw real ones only in its first ten
--    minutes (2026-10-08). The owner, who has the pass, reads 0. So the read
--    now says what the marches show instead:
--      max_at_once      the most marches seen out at once, a lower bound
--                       (rally marches only, inside p_since);
--      four_at_once_at  the newest moment four were out: four out means a
--                       pass at that moment;
--      pass_until       the last pass expiry the game showed: the later of
--                       the rally march's and player_month_cards' (that
--                       table is officer-read, 0092, so a member sees only
--                       what the marches carried - and the dashboard never
--                       saves this into the member-readable siege_sim_data);
--      pass_seen_at     when that was observed.
--    Over the iPhone journal since 2026-10: 34 of CBFW's 91 were seen with
--    four out, none with more. Of the five who sent four in the 2026-12-10
--    siege, the rallies show four for two; three never had four in rallies
--    at once - so fewer than four is NOT "no pass".
--
-- 3. THE UNIT. The 0386 parser read monthCardEndTime as milliseconds; it is
--    seconds (fields.month_card_expires_at, which the other parsers use), so
--    the few rows with a value hold a date in 1970. They are corrected here;
--    the parser is fixed in the same change. month_card_until stays a column
--    of the read (0386's tests read it) and pass_until takes the later of it
--    and player_month_cards.
--
-- The function's columns change, so it is dropped and created (grants with
-- it). Its body is 0387's but for the march uuid in `marches`, the CTEs
-- spans..known_pass and the four new columns.

create table public.siege_sim_own_squads (
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade,
  player_id uuid not null references public.players (player_id) on delete cascade,
  -- {gFull, gOut, maxOut, garrisonHeroes, squads: [{id, cp, heroes, home}]},
  -- the page's Member shape for one member (siegeSim/model.ts).
  entry jsonb not null check (jsonb_typeof(entry) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) default auth.uid(),
  primary key (alliance_id, player_id)
);

comment on table public.siege_sim_own_squads is
  'A member''s own siege squads for the simulator (0390): laid over what officers '
  'saved for that member. Alliance read; written only by the account the player '
  'is linked to (user_players), while the player is on this alliance''s roster.';

create trigger siege_sim_own_squads_set_updated_at
  before update on public.siege_sim_own_squads
  for each row execute function public.set_updated_at();

alter table public.siege_sim_own_squads enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.siege_sim_own_squads from anon, authenticated;
grant select, insert, update, delete on public.siege_sim_own_squads to authenticated;
grant all on public.siege_sim_own_squads to service_role;

create policy member_read on public.siege_sim_own_squads
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- Yours, a member's, and on this alliance's roster now.
create function public.siege_own_squads_writable(p_alliance uuid, p_player uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_app_role() in ('member', 'officer', 'admin')
     and exists (select 1 from public.user_players up
                  where up.player_id = p_player and up.user_id = (select auth.uid()))
     and exists (select 1 from public.alliance_roster_latest r
                  where r.alliance_id = p_alliance and r.player_id = p_player);
$$;

comment on function public.siege_own_squads_writable(uuid, uuid) is
  'Whether the signed-in account may write this player''s own siege squads (0390).';

revoke all on function public.siege_own_squads_writable(uuid, uuid) from public, anon;
grant execute on function public.siege_own_squads_writable(uuid, uuid) to authenticated;

create policy own_insert on public.siege_sim_own_squads
  for insert to authenticated
  with check ((select public.siege_own_squads_writable(alliance_id, player_id)));
create policy own_update on public.siege_sim_own_squads
  for update to authenticated
  using ((select public.siege_own_squads_writable(alliance_id, player_id)))
  with check ((select public.siege_own_squads_writable(alliance_id, player_id)));
create policy own_delete on public.siege_sim_own_squads
  for delete to authenticated
  using ((select public.siege_own_squads_writable(alliance_id, player_id)));
-- Only the alliance being viewed, for every command.
create policy alliance_scope on public.siege_sim_own_squads as restrictive
  for all to authenticated
  using (alliance_id = (select public.active_alliance()))
  with check (alliance_id = (select public.active_alliance()));

-- ---------------------------------------------------------------------------
-- The pass the 0386 parser stored in milliseconds' place (3, above).

update public.alliance_march_snapshots
   set month_card_until = case
         when to_timestamp(extract(epoch from month_card_until) * 1000)
              between timestamptz '2020-01-01' and timestamptz '2100-01-01'
         then to_timestamp(extract(epoch from month_card_until) * 1000)
       end
 where month_card_until < timestamptz '2000-01-01';

-- ---------------------------------------------------------------------------
-- The read, with the marches out at once and the known pass (2, above).

drop function public.siege_member_lineups(interval);

create function public.siege_member_lineups(p_since interval default interval '90 days')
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
                         jsonb_build_object('hero_id', h.hero_id, 'star', h.star)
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
  'The siege simulator''s member read (0386, 0387, 0390): per current member of the '
  'alliance being viewed, their city and march pace, arena defence deck, the distinct '
  'lineups they marched with, the most marches seen out at once and when four were, '
  'and the last monthly pass the game showed. One row per member.';

revoke all on function public.siege_member_lineups(interval) from public, anon;
grant execute on function public.siege_member_lineups(interval) to authenticated;
