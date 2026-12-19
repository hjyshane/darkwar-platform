-- 0404: an admin merges a game-made account into the person's other account.
--
-- Owner, 2026-12-19: some people signed in with the game before 0403, while
-- they already had an email, Google or Discord account. The scan made a second
-- account for them (0365, made_account). The owner wants to join the two from
-- Settings, and chose a full merge: everything the person owns moves to the
-- account they keep; where both hold a role, the higher one wins; admins only.
--
-- What moves, from the game-made account (FROM) to the kept one (INTO):
--   - sign-in with the game (internal.game_logins) and any opt-out. The row
--     becomes made_account = false, so INTO can turn it off like any of its
--     characters, unless INTO does not hold that character;
--   - every linked character (user_players). FROM's main character becomes
--     INTO's main when INTO has none, and a secondary character otherwise;
--   - the claim: INTO keeps an approved claim of its own, otherwise FROM's;
--   - app_users: INTO gets the higher role and keeps its name. An INTO still
--     waiting to join (auth.users with no app_users, waiting_to_join) gets an
--     app_users row with FROM's role and name;
--   - alliance memberships, the higher role per alliance. The primary own
--     alliance is left to app_users_mirror_membership (0192), which follows
--     app_users.role, so the two cannot disagree;
--   - favourites, read marks, reply notifications, activity days (a duplicate
--     of something INTO already has is dropped), planner plans, shield alerts;
--   - comment authorship, the audit actor, and the app_users-referencing
--     stamps that deleting FROM's app_users row would null (join_codes,
--     refresh_jobs, schedule_events, player_claims.decided_by).
--
-- What does NOT move: created_by / updated_by / edited_by stamps on shared
-- content (guides, notices, hive and trade-war plans, catalogue rows, ~30
-- columns referencing auth.users). Their UPDATE triggers either put the old
-- value back (guides_set_actor, announcements_set_actor,
-- hive_formations_set_actor, hive_slots_stamp_assignment) or overwrite it with
-- the caller (event_guide_stamp, event_names_mark_editor,
-- game_item_values_mark_officer, which also flips `source` to 'officer'), so
-- a move would record the admin as the editor. They keep pointing at FROM's
-- auth user, which is kept for that reason: deleting it would null or block on
-- the same columns. A game-made account starts as a member or viewer, which
-- write none of them.
--
-- FROM's auth user stays as an empty shell: no app_users row, no game sign-in,
-- an unreachable placeholder email. internal.merged_accounts records it, so it
-- is left off waiting_to_join and can never be given an app_users row again
-- (a join code or an approval would otherwise bring the duplicate back). A
-- browser still signed in to it shows no access until it signs out; the next
-- game scan opens INTO.
--
-- Comment authorship: post_comments_set_actor (0122) puts author_user_id back
-- on every UPDATE. It now lets exactly one change through: FROM -> INTO, while
-- merge_game_account has named both in transaction-local settings. PostgREST
-- sets only request.* settings, so no client can name them (the same reliance
-- as dw.hive_keep_assignment).

-- merged_into is `set null`, not cascade: deleting the kept account later
-- must not reopen the shell (it would reappear on waiting_to_join).
create table internal.merged_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  merged_into uuid references auth.users (id) on delete set null,
  merged_by uuid,
  merged_at timestamptz not null default now()
);
revoke all on table internal.merged_accounts from public, anon, authenticated;
alter table internal.merged_accounts enable row level security;

comment on table internal.merged_accounts is
  'Game-made accounts an admin merged into another account (0404). The auth '
  'user is kept as an empty shell; this keeps it off waiting_to_join and out of '
  'app_users.';

create function internal.app_role_rank(p_role public.app_role)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'admin' then 4
    when 'officer' then 3
    when 'member' then 2
    when 'community' then 1
    when 'viewer' then 0
  end
$$;
revoke all on function internal.app_role_rank(public.app_role) from public, anon, authenticated;

create function internal.app_users_refuse_merged()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from internal.merged_accounts m where m.user_id = new.user_id) then
    raise exception 'this account was merged into another one: sign in to that one'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function internal.app_users_refuse_merged() from public, anon, authenticated;

create trigger app_users_refuse_merged
  before insert on public.app_users
  for each row execute function internal.app_users_refuse_merged();

-- 0195's body, plus: a merged shell is not somebody waiting.
create or replace function public.waiting_to_join()
returns table (user_id uuid, email text, created_at timestamptz,
               last_sign_in_at timestamptz, requested_alliance_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with asked as (
    select a.id, a.email::text as email, a.created_at, a.last_sign_in_at,
           case
             when a.raw_user_meta_data ->> 'alliance_id'
                  ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               then (a.raw_user_meta_data ->> 'alliance_id')::uuid
           end as requested
    from auth.users a
    where not exists (select 1 from public.app_users u where u.user_id = a.id)
      and not exists (select 1 from internal.merged_accounts m where m.user_id = a.id)
  )
  select q.id, q.email, q.created_at, q.last_sign_in_at, q.requested
  from asked q
  where (select auth.uid()) is not null
    and public.has_permission('members.manage')
    and (public.current_app_role() = 'admin'
         or coalesce(q.requested, public.primary_own_alliance()) = public.active_alliance())
  order by q.created_at
$$;

-- 0122's body, plus the merge's one permitted author change.
create or replace function public.post_comments_set_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_merging boolean;
begin
  if tg_op = 'INSERT' then
    new.author_user_id := auth.uid();
    new.deleted_at := null;
    return new;
  end if;

  -- merge_game_account (0404) moving this comment from the merged account to
  -- the one it was merged into. Never null: a null here would skip the
  -- put-back below for every other update.
  v_merging := coalesce(
    old.author_user_id::text = nullif(current_setting('dw.merge_from', true), '')
    and new.author_user_id::text = nullif(current_setting('dw.merge_into', true), ''),
    false);

  -- The `on delete set null` cascade, and only it: the author is being nulled
  -- and the account it named is already gone from app_users. Let it through.
  if not (
    (new.author_user_id is null
     and old.author_user_id is not null
     and not exists (
       select 1 from public.app_users where user_id = old.author_user_id
     ))
    or v_merging
  ) then
    new.author_user_id := old.author_user_id;
  end if;

  new.created_at := old.created_at;
  new.guide_id := old.guide_id;
  new.announcement_id := old.announcement_id;

  -- A moderator may remove, not rewrite. The author may do both.
  if old.author_user_id is distinct from auth.uid() then
    new.body := old.body;
    new.parent_comment_id := old.parent_comment_id;
  end if;

  return new;
end;
$$;

-- Whether game-login made this account: the app_metadata flag the Edge Function
-- writes at sign-up (0365), which only the service key can set. NOT a
-- made_account login row: a merge can hand one of those to an email account
-- (the character's holder is someone else), and that account must not then
-- look game-made to the picker or to the guard below.
create function internal.made_by_game(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.raw_app_meta_data -> 'made_by_game' = 'true'::jsonb
                     from auth.users a where a.id = p_user), false)
$$;
revoke all on function internal.made_by_game(uuid) from public, anon, authenticated;

-- Every account an admin could merge from or into: game-made ones first.
create function public.accounts_for_merge()
returns table (user_id uuid, email text, display_name text, role public.app_role,
               made_by_game boolean, game_uid bigint, main_player_name text,
               main_server_id int, created_at timestamptz, last_sign_in_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.email::text, u.display_name, u.role,
         p.made, g.game_uid,
         coalesce(pm.current_name, pg.current_name),
         coalesce(pm.server_id, pg.server_id),
         a.created_at, a.last_sign_in_at
  from auth.users a
  cross join lateral (select internal.made_by_game(a.id) as made) p
  left join public.app_users u on u.user_id = a.id
  left join lateral (
    select x.game_uid from internal.game_logins x
     where p.made and x.user_id = a.id and x.made_account
     order by x.created_at
     limit 1
  ) g on true
  left join public.players pm on pm.player_id = u.player_id
  left join public.players pg on pg.game_uid = g.game_uid
  where (select auth.uid()) is not null
    and public.current_app_role() = 'admin'
    and not exists (select 1 from internal.merged_accounts m where m.user_id = a.id)
    and (u.role is null or u.role not in ('collector_service', 'analyst_service'))
  order by not p.made, lower(coalesce(u.display_name, a.email::text, ''))
$$;
revoke all on function public.accounts_for_merge() from public, anon;
grant execute on function public.accounts_for_merge() to authenticated;

comment on function public.accounts_for_merge() is
  'Admins only (0404): every account that can be merged from (made_by_game) or '
  'into, with its email, role (null = still waiting to join) and main character.';

create function public.merge_game_account(p_from uuid, p_into uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  s public.app_users;
  t public.app_users;
  v_role public.app_role;
  v_main uuid;
  v_n int;
  v_moved jsonb := '{}'::jsonb;
  cs public.player_claims;
  ct public.player_claims;
begin
  if v_me is null or public.current_app_role() is distinct from 'admin' then
    raise exception 'only an admin merges accounts' using errcode = '42501';
  end if;
  if p_from is null or p_into is null or p_from = p_into then
    raise exception 'name two different accounts' using errcode = '22023';
  end if;
  if p_from = v_me then
    raise exception 'you cannot merge away the account you are signed in to'
      using errcode = '22023';
  end if;

  -- The scan (game_login_resolve) and the account page (set_game_sign_in)
  -- take the same per-character lock (0403); then both accounts, in one order.
  perform internal.game_login_lock(g.game_uid)
     from (select x.game_uid from internal.game_logins x
            where x.user_id = p_from order by x.game_uid) g;
  perform 1 from public.app_users u
   where u.user_id in (p_from, p_into) order by u.user_id for update;
  -- Again, for a character switched on for FROM since the first read (the
  -- lock is reentrant, so the ones already held cost nothing).
  perform internal.game_login_lock(g.game_uid)
     from (select x.game_uid from internal.game_logins x
            where x.user_id = p_from order by x.game_uid) g;

  if not internal.made_by_game(p_from) then
    raise exception 'only an account made by signing in with the game is merged'
      using errcode = '22023';
  end if;
  if exists (select 1 from internal.merged_accounts m where m.user_id = p_from) then
    raise exception 'that account was already merged' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users a where a.id = p_into)
     or exists (select 1 from internal.merged_accounts m where m.user_id = p_into) then
    raise exception 'no such account to merge into' using errcode = '22023';
  end if;

  select * into s from public.app_users where user_id = p_from;
  select * into t from public.app_users where user_id = p_into;
  if s.role in ('collector_service', 'analyst_service')
     or t.role in ('collector_service', 'analyst_service') then
    raise exception 'a service account is not merged' using errcode = '22023';
  end if;
  v_main := s.player_id;

  -- ---------------------------------------------------------------- app_users
  -- INTO still waiting to join gets FROM's role and name. A join code or an
  -- approval landing at the same moment (the row lock above had no row to
  -- hold) leaves it a row already; then it takes the path below like any
  -- other INTO, instead of failing on the key.
  if t.user_id is null then
    insert into public.app_users (user_id, role, display_name, game_rank)
    values (p_into, coalesce(s.role, 'viewer'), s.display_name, s.game_rank)
    on conflict (user_id) do nothing;
    if not found then
      select * into t from public.app_users where user_id = p_into for update;
    end if;
  end if;

  -- Memberships before the role: the role update below fires the
  -- primary-alliance mirror (0192), which then has the last word there.
  insert into public.alliance_memberships (user_id, alliance_id, role)
  select p_into, m.alliance_id, m.role
    from public.alliance_memberships m
   where m.user_id = p_from
     and m.alliance_id is distinct from public.primary_own_alliance()
  on conflict (user_id, alliance_id) do update set role = excluded.role
   where internal.app_role_rank(excluded.role)
         > internal.app_role_rank(public.alliance_memberships.role);

  if t.user_id is not null then
    v_role := case
      when s.role is not null
           and internal.app_role_rank(s.role) > internal.app_role_rank(t.role)
        then s.role
      else t.role
    end;
    update public.app_users
       set role = v_role,
           display_name = coalesce(display_name, s.display_name),
           game_rank = coalesce(game_rank, s.game_rank)
     where user_id = p_into
       and (role is distinct from v_role
            or (display_name is null and s.display_name is not null)
            or (game_rank is null and s.game_rank is not null));
  end if;

  -- --------------------------------------------------------------- characters
  -- Off FROM first: app_users_player_id_uniq allows the main on one account.
  if v_main is not null then
    update public.app_users set player_id = null where user_id = p_from;
  end if;
  update public.user_players set user_id = p_into where user_id = p_from;
  get diagnostics v_n = row_count;
  if v_main is not null then
    if (select u.player_id from public.app_users u where u.user_id = p_into) is null then
      update public.app_users set player_id = v_main where user_id = p_into;
    else
      insert into public.user_players (player_id, user_id) values (v_main, p_into)
      on conflict (player_id) do nothing;
    end if;
    v_n := v_n + 1;
  end if;
  v_moved := v_moved || jsonb_build_object('characters', v_n);

  -- ---------------------------------------------------------- game sign-in
  -- made_account stays only where INTO does not hold the character (game
  -- sign-up could not link one somebody else had): 0403's stale-row check
  -- would drop that row on the next scan, and it is that character's only way
  -- in. Everywhere else INTO may turn it off like any character of its own.
  update internal.game_logins g
     set user_id = p_into,
         made_account = not exists (
           select 1 from public.user_players up
             join public.players p on p.player_id = up.player_id
            where p.game_uid = g.game_uid and up.user_id = p_into)
   where g.user_id = p_from;
  get diagnostics v_n = row_count;
  v_moved := v_moved || jsonb_build_object('game_sign_ins', v_n);
  update internal.game_login_opt_outs set user_id = p_into where user_id = p_from;

  -- -------------------------------------------------------------------- claim
  update public.player_claims set decided_by = p_into where decided_by = p_from;
  select * into cs from public.player_claims where user_id = p_from;
  select * into ct from public.player_claims where user_id = p_into;
  if cs.user_id is not null then
    if ct.user_id is not null and (ct.status = 'approved' or cs.status <> 'approved') then
      delete from public.player_claims where user_id = p_from;
    else
      delete from public.player_claims where user_id = p_into;
      update public.player_claims set user_id = p_into where user_id = p_from;
    end if;
  end if;

  -- ------------------------------------------------------- the person's rows
  update public.favourites f set user_id = p_into
   where f.user_id = p_from
     and not exists (
       select 1 from public.favourites k
        where k.user_id = p_into
          and (k.player_id = f.player_id or k.alliance_id = f.alliance_id
               or k.server_id = f.server_id or k.guide_id = f.guide_id
               or k.announcement_id = f.announcement_id));
  get diagnostics v_n = row_count;
  v_moved := v_moved || jsonb_build_object('favourites', v_n);
  delete from public.favourites where user_id = p_from;

  update public.post_reads r set user_id = p_into
   where r.user_id = p_from
     and not exists (
       select 1 from public.post_reads k
        where k.user_id = p_into
          and (k.guide_id = r.guide_id or k.announcement_id = r.announcement_id));
  delete from public.post_reads where user_id = p_from;

  update public.comment_notifications c set user_id = p_into
   where c.user_id = p_from
     and not exists (
       select 1 from public.comment_notifications k
        where k.user_id = p_into and k.comment_id = c.comment_id);

  update public.activity_events e set user_id = p_into
   where e.user_id = p_from
     and not exists (
       select 1 from public.activity_events k
        where k.user_id = p_into and k.kind = e.kind
          and k.activity_day = e.activity_day
          and k.alliance_id is not distinct from e.alliance_id);

  update public.planner_plans set user_id = p_into where user_id = p_from;
  get diagnostics v_n = row_count;
  v_moved := v_moved || jsonb_build_object('planner_plans', v_n);

  update public.shield_alerts set user_id = p_into where user_id = p_from;
  get diagnostics v_n = row_count;
  v_moved := v_moved || jsonb_build_object('shield_alerts', v_n);

  delete from public.join_code_attempts where user_id = p_from;

  -- ------------------------------------- what deleting FROM's row would null
  perform set_config('dw.merge_from', p_from::text, true);
  perform set_config('dw.merge_into', p_into::text, true);
  update public.post_comments set author_user_id = p_into where author_user_id = p_from;
  get diagnostics v_n = row_count;
  v_moved := v_moved || jsonb_build_object('comments', v_n);
  perform set_config('dw.merge_from', '', true);
  perform set_config('dw.merge_into', '', true);

  update public.audit_logs set actor_user_id = p_into where actor_user_id = p_from;
  update public.join_codes set created_by = p_into where created_by = p_from;
  update public.refresh_jobs set requested_by = p_into where requested_by = p_from;
  update public.schedule_events set created_by = p_into where created_by = p_from;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before, after)
  values (
    v_me, 'app_users.merged', 'app_users', p_from::text,
    jsonb_build_object('display_name', s.display_name, 'role', s.role, 'player_id', s.player_id),
    jsonb_build_object('merged_into', p_into) || v_moved
  );

  -- What is left of FROM (memberships, duplicates) goes with its row.
  delete from public.app_users where user_id = p_from;
  insert into internal.merged_accounts (user_id, merged_into, merged_by)
  values (p_from, p_into, v_me);

  return v_moved;
end;
$$;
revoke all on function public.merge_game_account(uuid, uuid) from public, anon;
grant execute on function public.merge_game_account(uuid, uuid) to authenticated;

comment on function public.merge_game_account(uuid, uuid) is
  'Admins only (0404): moves everything a game-made account owns into another '
  'account (higher role wins) and closes the game-made one. Returns what moved.';
