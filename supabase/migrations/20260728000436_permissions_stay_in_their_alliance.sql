-- 0436: permissions stay inside their alliance, one visitor cannot use up the
-- game sign-in limit for everybody, and the heartbeat history is pruned.
--
-- 1. has_permission() answers for the alliance on screen (0200), but three
--    definer functions then acted on any row they were handed: typed weekly
--    scores, hand-entered planner state, and claims waiting for a decision. Each
--    now also asks whether the player, or the claim, is that alliance's.
--    build_rank_period was read for the same thing and already is.
-- 2. game_login_issue counted everybody together: 60 QR codes a minute for the
--    whole site. The Edge Function now names its caller by a hash, each caller
--    has 10 a minute, and the total is 300. Until that function is deployed
--    p_source is null and only the total applies.
-- 3. collector_heartbeats had a pruner (0101) and nothing calling it: 870,000
--    rows, read newest-first every 20 seconds by the queue panel without an index
--    for it. Now an index, and the pruner once a day with 0101's 30 days. It also
--    leaves the realtime publication: nothing subscribes to it, and pruning would
--    send every deleted row through it.
-- 4. applied_migration() says which migration this database has reached, so the
--    deploy job can warn when the dashboard it released is ahead of it.

-- ---------------------------------------------------------------------------
-- 1. This alliance's players

-- Ever on the roster of the alliance on screen (a former member's past week can
-- still be typed in), or a character of somebody with an account there. An admin works in any alliance, and where no alliance is
-- ours there is no boundary to keep.
create function internal.alliance_has_known(p_player_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.active_alliance() is null
      or public.current_app_role() = 'admin'
      or exists (
        select 1
          from public.players p
          join public.alliance_member_snapshots s
            on s.game_uid = p.game_uid
           and s.alliance_id = public.active_alliance()
         where p.player_id = p_player_id)
      or exists (
        select 1
          from public.user_players up
          join public.alliance_memberships m
            on m.user_id = up.user_id
           and m.alliance_id = public.active_alliance()
         where up.player_id = p_player_id)
$$;

comment on function internal.alliance_has_known(uuid) is
  'Whether the player has ever been on the roster of the alliance on screen, or '
  'belongs to an account that is in it (admins: any player). For definer functions that act on a player (0436).';

revoke all on function internal.alliance_has_known(uuid) from public, anon, authenticated;

-- 0176's body with the alliance check.
create or replace function public.enter_weekly_scores(p_week_start timestamptz, p_entries jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collector uuid;
  v_observation uuid := gen_random_uuid();
  v_written int;
  v_missing uuid;
begin
  if not public.has_permission('data.enter') then
    raise exception 'entering scores by hand requires the data.enter permission'
      using errcode = '42501';
  end if;
  -- The week is named by its reset instant, and only that instant. Anything
  -- else is a timestamp somebody computed differently, and the row would
  -- land in whichever week it happened to fall in.
  if p_week_start is null or p_week_start <> public.reset_week_start(p_week_start) then
    raise exception 'the week must be given as its Monday 02:00 UTC reset'
      using errcode = '22023';
  end if;
  if p_week_start > now() then
    raise exception 'that week has not started yet' using errcode = '22023';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'the entries must be a json array of {player_id, duel, donation} objects'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_entries) as e(duel bigint, donation bigint)
     where e.duel < 0 or e.donation < 0
  ) then
    raise exception 'a score cannot be negative' using errcode = '22023';
  end if;
  -- Twice in one call is two values for one week with nothing to say which
  -- is meant, and both would be stamped the same instant.
  select e.player_id into v_missing
    from jsonb_to_recordset(p_entries) as e(player_id uuid)
   group by e.player_id having count(*) > 1
   limit 1;
  if found then
    raise exception 'player % appears more than once', v_missing using errcode = '23505';
  end if;

  -- Only players the collector has seen: their game_uid is what a later
  -- capture is matched on, and a row for somebody unknown could never join up.
  select e.player_id into v_missing
    from jsonb_to_recordset(p_entries) as e(player_id uuid)
    left join public.players p on p.player_id = e.player_id
   where p.player_id is null
   limit 1;
  if found then
    raise exception 'player % is not one the collector has ever seen', v_missing
      using errcode = '23503';
  end if;

  -- And only this alliance's (0436): data.enter is granted per alliance.
  select e.player_id into v_missing
    from jsonb_to_recordset(p_entries) as e(player_id uuid)
   where not internal.alliance_has_known(e.player_id)
   limit 1;
  if found then
    raise exception 'player % has never been on this alliance''s roster', v_missing
      using errcode = '42501';
  end if;

  select collector_id into v_collector from public.collectors where name = 'manual entry';

  insert into public.alliance_contribution_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     score_updated_at, collector_id, collected_from_server_id, raw,
     server_id, player_id, game_uid, contribution_type, score)
  select
    v_observation, 'manual.contribution', 'manual-1',
    'manual:' || t.kind || ':' || t.game_uid || ':' || extract(epoch from p_week_start)::bigint
      || ':' || t.seq,
    t.stamp, t.stamp, v_collector, t.server_id,
    jsonb_build_object('entered_by', auth.uid(), 'entered_at', now()),
    t.server_id, t.player_id, t.game_uid, t.kind, t.score
  from (
    select
      p.player_id, p.game_uid, p.server_id, b.kind, b.score,
      -- See the header: one second past the reset, a millisecond per earlier
      -- typed value for the same member, board and week.
      (select count(*) from public.alliance_contribution_snapshots s
        where s.game_uid = p.game_uid
          and s.contribution_type = b.kind
          and s.source_command = 'manual.contribution'
          and s.captured_at > p_week_start
          and s.captured_at < p_week_start + interval '1 minute') as seq,
      p_week_start + interval '1 second'
        + (select count(*) from public.alliance_contribution_snapshots s
            where s.game_uid = p.game_uid
              and s.contribution_type = b.kind
              and s.source_command = 'manual.contribution'
              and s.captured_at > p_week_start
              and s.captured_at < p_week_start + interval '1 minute')
          * interval '1 millisecond' as stamp
    from jsonb_to_recordset(p_entries) as e(player_id uuid, duel bigint, donation bigint)
    join public.players p on p.player_id = e.player_id
    cross join lateral (values
      ('alliance_battle_weekly', e.duel),
      ('weekly_donation', e.donation)
    ) as b(kind, score)
    where b.score is not null
  ) t;
  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- 0223's, the same way. The owner's own characters first, as before.
create or replace function public.can_enter_account(p_player_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
        select 1 from public.user_players up
        where up.player_id = p_player_id
          and up.user_id = (select auth.uid())
      )
      or (public.has_permission('data.enter') and internal.alliance_has_known(p_player_id))
$$;

comment on function public.can_enter_account(uuid) is
  'Whether the caller may read and write a character''s hand-entered planner '
  'state: its owner, or data.enter for a player of the alliance on screen (0436).';

-- 0068's bodies, for the claims of the alliance on screen.
create or replace function public.approve_player_claim(p_user uuid)
returns public.player_claims
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.player_claims;
  v_taken uuid;
begin
  if not public.has_permission('members.manage') then
    raise exception 'members.manage is required to decide a claim'
      using errcode = '42501';
  end if;

  select * into v_claim from public.player_claims
  where user_id = p_user and status = 'pending'
    -- The claims this caller can see (0194), and no other alliance's.
    and coalesce(alliance_id, public.primary_own_alliance())
        is not distinct from public.active_alliance()
  for update;

  if v_claim.user_id is null then
    raise exception 'no pending claim for that account' using errcode = 'P0002';
  end if;

  -- 0066's partial unique index would raise this anyway, but a constraint
  -- violation surfaces as a 23505 with an index name in it. An admin
  -- deciding a claim deserves to be told that the character is already
  -- somebody else's.
  select user_id into v_taken from public.app_users
  where player_id = v_claim.player_id and user_id <> p_user;

  if v_taken is not null then
    raise exception 'that player is already linked to another account'
      using errcode = '23505';
  end if;

  update public.app_users set player_id = v_claim.player_id where user_id = p_user;

  update public.player_claims
  set status = 'approved', decided_at = now(), decided_by = (select auth.uid())
  where user_id = p_user
  returning * into v_claim;

  return v_claim;
end;
$$;

create or replace function public.reject_player_claim(p_user uuid)
returns public.player_claims
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.player_claims;
begin
  if not public.has_permission('members.manage') then
    raise exception 'members.manage is required to decide a claim'
      using errcode = '42501';
  end if;

  update public.player_claims
  set status = 'rejected', decided_at = now(), decided_by = (select auth.uid())
  where user_id = p_user and status = 'pending'
    -- The claims this caller can see (0194), and no other alliance's.
    and coalesce(alliance_id, public.primary_own_alliance())
        is not distinct from public.active_alliance()
  returning * into v_claim;

  if v_claim.user_id is null then
    raise exception 'no pending claim for that account' using errcode = 'P0002';
  end if;

  -- Deliberately does NOT clear app_users.player_id. A rejected claim is a
  -- request refused, not a link removed; unlinking is its own action on the
  -- members screen.
  return v_claim;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Game sign-in: a limit each

-- A hash, never an address, and it goes with the ticket after a day.
alter table internal.game_login_tickets add column source text;

comment on column internal.game_login_tickets.source is
  'Who asked, as a hash the Edge Function makes; only for the per-caller limit (0436).';

drop function public.game_login_issue(uuid, text);

create function public.game_login_issue(p_token uuid, p_store text, p_source text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_token is null or coalesce(p_store, '') not in ('global', 'vn') then
    raise exception 'a ticket is a token and a store' using errcode = '22023';
  end if;
  -- Each one is a request to the store and two minutes of polling: not on a loop.
  if (select count(*) from internal.game_login_tickets
       where created_at > now() - interval '1 minute') >= 300
     or (p_source is not null
         and (select count(*) from internal.game_login_tickets
               where created_at > now() - interval '1 minute' and source = p_source) >= 10) then
    raise exception 'too many sign-ins just now; try again in a minute' using errcode = '54000';
  end if;
  delete from internal.game_login_tickets where created_at < now() - interval '1 day';
  insert into internal.game_login_tickets (token, store, source)
  values (p_token, p_store, left(p_source, 64));
end;
$$;

revoke execute on function public.game_login_issue(uuid, text, text) from public, anon, authenticated;
grant execute on function public.game_login_issue(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. The heartbeat history ends

create index collector_heartbeats_reported_idx
  on public.collector_heartbeats (reported_at desc);

do $$
begin
  if exists (select 1 from pg_catalog.pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public'
                and tablename = 'collector_heartbeats') then
    alter publication supabase_realtime drop table public.collector_heartbeats;
  end if;
end;
$$;

select cron.schedule('heartbeats-prune', '51 4 * * *',
  $$ select public.prune_collector_heartbeats(p_confirm := true); $$);

comment on function public.prune_collector_heartbeats(boolean, interval) is
  'Deletes heartbeat history older than p_keep (default 30 days). Counts only '
  'unless p_confirm. Scheduled daily (0436). Service-role only.';

-- ---------------------------------------------------------------------------
-- 4. Which migration this database has reached

-- The number is in a public repository; whoever asks learns only how far behind
-- it this database is. Dynamic, because the CLI makes that table and a database
-- built without the CLI has none: null there.
create function public.applied_migration()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_version text;
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then
    return null;
  end if;
  execute 'select max(version) from supabase_migrations.schema_migrations' into v_version;
  return v_version;
end;
$$;

comment on function public.applied_migration() is
  'The newest migration applied here. Read by the deploy job, signed out (0436).';

revoke all on function public.applied_migration() from public;
grant execute on function public.applied_migration() to anon, authenticated, service_role;
