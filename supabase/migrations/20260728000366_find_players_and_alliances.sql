-- 0366: find_players_and_alliances - Ctrl K finds people, not only screens.
--
-- WHY. Every comparable tool opens on a name box (Kingshot Guide, ClashPerk,
-- Last War Companion), and this site, which holds the deepest history of any
-- of them, had no way to reach it but a ranking table. Ctrl K found screens
-- only, and the tour said it found alliances too. This is the lookup behind
-- it: a player by name, by a name they used to have, or by game UID; an
-- alliance by name or tag, current or past.
--
-- WHAT IT RETURNS. Two short lists, one row per player and one per alliance,
-- each capped (8 by default, never more than 20), so the row count is the
-- entity count and PostgREST's 1,000-row cap never comes into it. `rank`
-- orders each list: 0 an exact name, tag or UID; 1 the start of the current
-- name or tag; 2 anywhere in it; 3 only a past name or tag, which `matched`
-- then carries ("formerly …"). Ties go to the higher power.
--
-- A player's `code` is the tag of their LAST KNOWN alliance
-- (players.current_alliance_id, never cleared, CLAUDE.md). It is a hint for
-- telling two Miras apart, the same one the player page shows; nothing here
-- uses it to decide membership.
--
-- WHO MAY CALL IT, and why it is SECURITY INVOKER. It reads players,
-- player_names, alliances and alliance_names as the caller, so their
-- member_read policies (0065) decide: a member, officer or admin sees the
-- same rows a ranking table would show them; a viewer or a community account
-- gets an empty list rather than an error. It adds no access anywhere.
-- EXECUTE goes to authenticated only (57_anon_callable).
--
-- HOW SHORT A QUERY MAY BE. Alliances from two characters, because tags are
-- short. Players from three, or a UID: two letters match about a tenth of
-- every name, and on 200,000 players and as many past names that took 274 ms
-- against under 15 for six letters or a UID (measured locally on PostgreSQL
-- 17 before this was written) — too slow for a box that searches as you
-- type, to find what nobody types two letters to look for. Except outside
-- ASCII: a Korean or Chinese name is often two characters (김민 is a whole
-- name), and two of those characters match a handful of rows, not a tenth.
-- One character finds nothing. LIKE's `%`, `_` and `\` in the query are
-- matched literally.
--
-- INDEXES. Trigram GIN on players.current_name and player_names.name, the two
-- tables large enough to need them (every player swept on 566-588, and every
-- name each has had). A leading-wildcard ilike cannot use a btree (0141 says
-- the same for world_city_snapshots). The UID path uses players' existing
-- unique index. alliances and alliance_names are a few thousand rows, so they
-- are scanned. Building each index takes a SHARE lock on its table for a few
-- seconds: sync writes to players wait one pass, as with 0346.

create extension if not exists pg_trgm with schema extensions;

-- Unqualified opclass with the schema on the path, for 0141's reason: `with
-- schema` is ignored when the extension already exists elsewhere.
set local search_path = public, extensions;

create index if not exists players_current_name_trgm_idx
  on public.players
  using gin (current_name gin_trgm_ops);

create index if not exists player_names_name_trgm_idx
  on public.player_names
  using gin (name gin_trgm_ops);

reset search_path;

create function public.find_players_and_alliances(p_query text, p_limit integer default 8)
returns table (
  kind text,
  id uuid,
  server_id integer,
  name text,
  code text,
  matched text,
  power bigint,
  rank integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select
      needle,
      '%' || safe || '%' as anywhere,
      safe || '%' as starting,
      -- More bytes than characters: something outside ASCII (Hangul, CJK).
      case when char_length(needle) >= 3 or octet_length(needle) > char_length(needle)
           then '%' || safe || '%' end as player_anywhere,
      -- A UID is digits only, up to 19 of them (the sign-in accepts 19). The
      -- numeric test comes after the regex in its own arm, so a 19-digit
      -- number past bigint's top finds nobody instead of raising.
      case
        when needle !~ '^[0-9]{1,19}$' then null
        when needle::numeric <= 9223372036854775807 then needle::bigint
      end as uid
    from (
      select
        lower(btrim(p_query)) as needle,
        replace(replace(replace(lower(btrim(p_query)), '\', '\\'), '%', '\%'), '_', '\_') as safe
    ) typed
    where char_length(needle) >= 2
  ),
  player_hits as (
    -- The patterns as scalar subqueries, not a join to q: an InitPlan value
    -- is what lets the trigram index take a pattern known only at run time.
    select p.player_id, null::text as past
      from public.players p
     where p.current_name ilike (select player_anywhere from q)
        or p.game_uid = (select uid from q)
    union all
    select pn.player_id, pn.name
      from public.player_names pn
     where pn.name ilike (select player_anywhere from q)
  ),
  players_found as (
    select
      'player'::text as kind,
      p.player_id as id,
      p.server_id,
      p.current_name as name,
      a.current_code as code,
      case
        when p.current_name ilike q.anywhere or p.game_uid = q.uid then null
        else hits.past
      end as matched,
      p.power,
      case
        when p.game_uid = q.uid or lower(p.current_name) = q.needle then 0
        when p.current_name ilike q.starting then 1
        when p.current_name ilike q.anywhere then 2
        else 3
      end as rank
    from (
      select h.player_id, min(h.past) as past
        from player_hits h
       group by h.player_id
    ) hits
    join public.players p on p.player_id = hits.player_id
    left join public.alliances a on a.alliance_id = p.current_alliance_id
    cross join q
    order by rank, p.power desc nulls last, p.current_name
    limit least(greatest(coalesce(p_limit, 8), 1), 20)
  ),
  alliance_hits as (
    select a.alliance_id, null::text as past
      from public.alliances a
     where a.current_name ilike (select anywhere from q)
        or a.current_code ilike (select anywhere from q)
    union all
    -- A past row is shown as the game showed it: "[TAG] Name".
    select an.alliance_id,
           case when an.code is null then an.name else '[' || an.code || '] ' || an.name end
      from public.alliance_names an
     where an.name ilike (select anywhere from q)
        or an.code ilike (select anywhere from q)
  ),
  alliances_found as (
    select
      'alliance'::text as kind,
      a.alliance_id as id,
      a.server_id,
      a.current_name as name,
      a.current_code as code,
      case
        when a.current_name ilike q.anywhere or a.current_code ilike q.anywhere then null
        else hits.past
      end as matched,
      a.power,
      case
        when lower(a.current_code) = q.needle or lower(a.current_name) = q.needle then 0
        when a.current_code ilike q.starting or a.current_name ilike q.starting then 1
        when a.current_code ilike q.anywhere or a.current_name ilike q.anywhere then 2
        else 3
      end as rank
    from (
      select h.alliance_id, min(h.past) as past
        from alliance_hits h
       group by h.alliance_id
    ) hits
    join public.alliances a on a.alliance_id = hits.alliance_id
    cross join q
    order by rank, a.power desc nulls last, a.current_name
    limit least(greatest(coalesce(p_limit, 8), 1), 20)
  )
  select * from players_found
  union all
  select * from alliances_found
  order by kind desc, rank, power desc nulls last, name
$$;

comment on function public.find_players_and_alliances(text, integer) is
  'Ctrl K: players by current or past name or game UID, alliances by current or past name or tag. One row per entity, each list capped. Security invoker: the tables'' member_read policies decide what a caller sees.';

revoke execute on function public.find_players_and_alliances(text, integer) from public, anon;
grant execute on function public.find_players_and_alliances(text, integer) to authenticated;
