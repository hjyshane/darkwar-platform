-- 0371: gift_code_hidden - Delete takes a code off YOUR list, even while
-- another alliance still has claims on it.
--
-- WHY. Officers pressed Delete on invalid and retired codes and the codes
-- stayed on the list. 0253's delete_gift_code removes this alliance's claims
-- and then the code itself only when no alliance has a claim left - on
-- purpose, so one alliance cannot erase another's history (254 pins that).
-- But gift_code_progress lists every row of gift_codes, so a code kept alive
-- by someone else's claims came straight back, with this alliance's counts at
-- zero. Since 0360 every alliance with auto-claim on, or a single player
-- ticked, gets claims on every new code, so that is the usual case, not the
-- odd one.
--
-- WHAT.
--   * gift_code_hidden (alliance, code): what this alliance deleted.
--   * delete_gift_code: as 0253, then remembers the code as deleted for this
--     alliance when the row survives. Still never touches another alliance's
--     claims. Now refuses a call with no alliance on screen (as 0360's
--     setters do) instead of deleting nothing.
--   * gift_code_progress: leaves out codes this alliance deleted.
--   * gift_auto_enqueue: never queues a deleted code for that alliance again
--     (turning auto-claim on queues every live code, deleted ones included).
--   * add_gift_code: adding a deleted code again brings it back for this
--     alliance, and queues it for auto-claim as a new code would be.
--
-- A feed (0358 Discord, 0370 site) that finds a deleted code again adds
-- nothing - the row exists - so it stays deleted.
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

create table public.gift_code_hidden (
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade
    default public.active_alliance(),
  code_id uuid not null references public.gift_codes (code_id) on delete cascade,
  hidden_by uuid default auth.uid(),
  hidden_at timestamptz not null default now(),
  primary key (alliance_id, code_id)
);

alter table public.gift_code_hidden enable row level security;
revoke all on public.gift_code_hidden from anon, authenticated;
grant select on public.gift_code_hidden to authenticated;
grant all on public.gift_code_hidden to service_role;

-- gift_code_progress runs as the caller and reads this table: the same two
-- policies as gift_code_claims (0251), managers of the alliance on screen.
create policy manager_read on public.gift_code_hidden
  for select to authenticated
  using ((select public.has_permission('giftcodes.manage')));
create policy alliance_scope on public.gift_code_hidden as restrictive
  for select to authenticated
  using (alliance_id is not distinct from (select public.active_alliance()));

comment on table public.gift_code_hidden is
  'Codes an alliance deleted from its list while another alliance still had claims on '
  'them (0371). Written only by delete_gift_code; add_gift_code removes a row.';

-- ------------------------------------------------------------ delete_gift_code
create or replace function public.delete_gift_code(p_code_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_claims int;
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;

  with gone as (
    delete from public.gift_code_claims
     where code_id = p_code_id and alliance_id = v_alliance
    returning 1
  )
  select count(*)::int into v_claims from gone;

  -- A request already in the air for a deleted claim is dropped by the
  -- cascade; its answer then finds nothing to settle.
  delete from public.gift_codes g
   where g.code_id = p_code_id
     and not exists (select 1 from public.gift_code_claims c where c.code_id = p_code_id);

  -- Still there: another alliance's claims keep it. Off this alliance's list.
  insert into public.gift_code_hidden (alliance_id, code_id, hidden_by)
  select v_alliance, g.code_id, auth.uid()
    from public.gift_codes g
   where g.code_id = p_code_id
  on conflict (alliance_id, code_id) do nothing;

  return v_claims;
end;
$$;

-- ---------------------------------------------------------- gift_code_progress
-- 0255's body, with the deleted codes left out.
create or replace function public.gift_code_progress()
returns table (
  code_id uuid,
  code text,
  status text,
  source text,
  first_seen_at timestamptz,
  checked_at timestamptz,
  members int,
  queued int,
  running int,
  done int,
  already int,
  failed int,
  other int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with people as (
    select r.game_uid
      from public.alliance_roster_latest r
     where r.alliance_id = (select public.active_alliance())
    union
    select e.game_uid
      from public.gift_extra_players e
     where e.alliance_id = (select public.active_alliance())
  ),
  roster as (
    select count(*)::int as members
      from people p
     where not exists (
       select 1 from public.gift_claim_exclusions x
        where x.alliance_id = (select public.active_alliance()) and x.game_uid = p.game_uid)
  )
  select g.code_id, g.code, g.status, g.source, g.first_seen_at, g.checked_at,
         (select members from roster),
         count(*) filter (where c.status = 'queued')::int,
         count(*) filter (where c.status = 'running')::int,
         count(*) filter (where c.status = 'done')::int,
         count(*) filter (where c.status = 'already')::int,
         count(*) filter (where c.status = 'failed')::int,
         count(*) filter (where c.status in ('expired', 'invalid', 'cancelled'))::int
    from public.gift_codes g
    left join public.gift_code_claims c
           on c.code_id = g.code_id
          and c.alliance_id = (select public.active_alliance())
   where not exists (
     select 1 from public.gift_code_hidden h
      where h.alliance_id = (select public.active_alliance()) and h.code_id = g.code_id)
   group by g.code_id
   order by g.first_seen_at desc;
$$;

-- ------------------------------------------------------------ gift_auto_enqueue
-- 0360's body; the one change is the `not exists` on gift_code_hidden.
create or replace function internal.gift_auto_enqueue(
  p_code_id uuid default null, p_alliance_id uuid default null, p_game_uid bigint default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  with alliances as (
    -- Only alliances where anyone is claimed for automatically: the switch is
    -- on, or somebody is ticked.
    select a.alliance_id from public.gift_auto_claim a
     where a.enabled and (p_alliance_id is null or a.alliance_id = p_alliance_id)
    union
    select o.alliance_id from public.gift_auto_claim_players o
     where p_alliance_id is null or o.alliance_id = p_alliance_id
  ),
  people as (
    select al.alliance_id, r.game_uid
      from alliances al
      join public.alliance_roster_latest r on r.alliance_id = al.alliance_id
    union
    select al.alliance_id, e.game_uid
      from alliances al
      join public.gift_extra_players e on e.alliance_id = al.alliance_id
  ),
  targets as (
    select p.alliance_id, p.game_uid
      from people p
     where (p_game_uid is null or p.game_uid = p_game_uid)
       and exists (select 1 from public.gift_player_keys k
                    where k.alliance_id = p.alliance_id and k.game_uid = p.game_uid)
       and not exists (select 1 from public.gift_claim_exclusions x
                        where x.alliance_id = p.alliance_id and x.game_uid = p.game_uid)
       and (exists (select 1 from public.gift_auto_claim a
                     where a.alliance_id = p.alliance_id and a.enabled)
            or exists (select 1 from public.gift_auto_claim_players o
                        where o.alliance_id = p.alliance_id and o.game_uid = p.game_uid))
  ),
  usable as (
    select g.code_id from public.gift_codes g
     where g.status in ('unverified', 'working')
       and (p_code_id is null or g.code_id = p_code_id)
  ),
  queued as (
    -- One row per (code, player): a player in two such alliances is queued once.
    insert into public.gift_code_claims (code_id, alliance_id, game_uid)
    select distinct on (u.code_id, t.game_uid) u.code_id, t.alliance_id, t.game_uid
      from usable u cross join targets t
     where not exists (select 1 from public.gift_code_hidden h
                        where h.alliance_id = t.alliance_id and h.code_id = u.code_id)
     order by u.code_id, t.game_uid, t.alliance_id
    on conflict (code_id, game_uid) do update
      set status = 'queued', attempt_count = 0, next_attempt_at = now(),
          started_at = null, finished_at = null, last_error = null
      where public.gift_code_claims.status in ('failed', 'cancelled')
        and public.gift_code_claims.alliance_id = excluded.alliance_id
    returning 1
  )
  select count(*)::int into v_count from queued;
  return v_count;
end;
$$;

-- --------------------------------------------------------------- add_gift_code
-- 0251's body; adding a code this alliance deleted brings it back.
create or replace function public.add_gift_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := btrim(coalesce(p_code, ''));
  v_id uuid;
  v_alliance uuid := public.active_alliance();
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_code !~ '^[A-Za-z0-9]{3,32}$' then
    raise exception 'a gift code is 3 to 32 letters and digits' using errcode = '22023';
  end if;

  insert into public.gift_codes (code) values (v_code)
  on conflict (code) do nothing
  returning code_id into v_id;

  -- Already known: hand back the existing one rather than an error, so adding
  -- a code twice is not a mistake worth reporting.
  if v_id is null then
    select g.code_id into v_id from public.gift_codes g where g.code = v_code;

    -- Deleted here earlier: back on the list, and claimed for automatically
    -- like the new code it is to this alliance.
    delete from public.gift_code_hidden h
     where h.alliance_id = v_alliance and h.code_id = v_id;
    if found then
      perform internal.gift_auto_enqueue(v_id, v_alliance);
    end if;
  end if;
  return v_id;
end;
$$;
