-- 0360: auto-claim chosen per player.
--
-- 0358's auto-claim is one switch per alliance: on, every new code is queued for
-- everyone with a key. Officers also want it player by player (owner,
-- 2026-12-03): a new code goes to the players ticked "Auto" that have a key,
-- without turning it on for the whole alliance.
--
--   * gift_auto_claim_players: (alliance, player id) ticked for auto-claim.
--     A row means yes. It outlives the key: a player can be ticked before the
--     key is linked, and stays ticked when the key is replaced.
--   * gift_auto_enqueue: a player is queued when they have a key, are not left
--     out, AND either the alliance switch is on (everyone, as in 0358) or the
--     player is ticked.
--   * set_gift_auto_claim_player(uid, on): giftcodes.manage. Ticking queues the
--     codes live now for that player at once, as the alliance switch does.
--   * gift_member_status gains auto_claim.
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

create table public.gift_auto_claim_players (
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade
    default public.active_alliance(),
  game_uid bigint not null check (game_uid >= 1000000000),
  added_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (alliance_id, game_uid)
);

alter table public.gift_auto_claim_players enable row level security;
revoke all on public.gift_auto_claim_players from anon, authenticated;
grant select on public.gift_auto_claim_players to authenticated;
grant all on public.gift_auto_claim_players to service_role;

create policy manager_read on public.gift_auto_claim_players
  for select to authenticated
  using ((select public.has_permission('giftcodes.manage')));
create policy alliance_scope on public.gift_auto_claim_players as restrictive
  for select to authenticated
  using (alliance_id is not distinct from (select public.active_alliance()));

comment on table public.gift_auto_claim_players is
  'Players ticked for auto-claim (0360): new gift codes are queued for them, when they '
  'have a key, even with the alliance''s auto-claim switch off.';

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

create function public.set_gift_auto_claim_player(p_game_uid bigint, p_enabled boolean)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;
  if p_game_uid is null or p_game_uid < 1000000000 then
    raise exception 'a player ID is at least 10 digits' using errcode = '22023';
  end if;

  if coalesce(p_enabled, false) then
    insert into public.gift_auto_claim_players (alliance_id, game_uid, added_by)
    values (v_alliance, p_game_uid, auth.uid())
    on conflict (alliance_id, game_uid) do nothing;
    -- Ticking claims what is live now for that player (when they have a key).
    return internal.gift_auto_enqueue(null, v_alliance, p_game_uid);
  end if;

  delete from public.gift_auto_claim_players
   where alliance_id = v_alliance and game_uid = p_game_uid;
  return 0;
end;
$$;

drop function public.gift_member_status();
create function public.gift_member_status()
returns table (
  game_uid bigint,
  name text,
  excluded boolean,
  claims jsonb,
  extra boolean,
  has_key boolean,
  key_expired boolean,
  auto_claim boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.game_uid,
         p.name,
         exists (select 1 from public.gift_claim_exclusions x
                  where x.alliance_id = (select public.active_alliance())
                    and x.game_uid = p.game_uid),
         coalesce((select jsonb_object_agg(c.code_id::text, c.status)
                     from public.gift_code_claims c
                    where c.alliance_id = (select public.active_alliance())
                      and c.game_uid = p.game_uid),
                  '{}'::jsonb),
         p.extra,
         exists (select 1 from public.gift_player_keys k
                  where k.alliance_id = (select public.active_alliance())
                    and k.game_uid = p.game_uid),
         exists (select 1 from public.gift_player_keys k
                  where k.alliance_id = (select public.active_alliance())
                    and k.game_uid = p.game_uid
                    and k.expired_at is not null),
         exists (select 1 from public.gift_auto_claim_players o
                  where o.alliance_id = (select public.active_alliance())
                    and o.game_uid = p.game_uid)
    from (
      select r.game_uid, r.name, false as extra
        from public.alliance_roster_latest r
       where r.alliance_id = (select public.active_alliance())
      union all
      select e.game_uid, coalesce(e.label, 'UID ' || e.game_uid::text), true
        from public.gift_extra_players e
       where e.alliance_id = (select public.active_alliance())
         and not exists (
           select 1 from public.alliance_roster_latest r
            where r.alliance_id = e.alliance_id and r.game_uid = e.game_uid)
    ) p
   order by p.extra, p.name;
$$;

revoke execute on function internal.gift_auto_enqueue(uuid, uuid, bigint) from public, anon, authenticated;
revoke all on function public.set_gift_auto_claim_player(bigint, boolean) from public, anon, authenticated;
revoke all on function public.gift_member_status() from public, anon, authenticated;
grant execute on function public.set_gift_auto_claim_player(bigint, boolean) to authenticated, service_role;
grant execute on function public.gift_member_status() to authenticated, service_role;
