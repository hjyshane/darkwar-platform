-- 0465: personal_plans - a typed siege or merchant plan, saved under a name.
--
-- The Siege simulator and the Merchant builder were made from our own roster,
-- so they had nothing to show anybody outside it. Both now take typed numbers
-- and names (owner, 2026-12-28), and what somebody typed is kept the way a
-- Planner plan is (0341): on their account, under a name, on any device.
--
-- ONE TABLE for the two, because a row is the same thing in both: whose it is,
-- its name, and a body the page wrote. `kind` says which page reads it. The
-- body is that page's own shape and is checked again when it is read back
-- (apps/dashboard/src/features/personalPlans); here it is an object of bounded
-- size and nothing more.
--
-- WHAT IT DELIBERATELY IS NOT.
--   * Not our alliance's shared siege data (0383) nor a war plan (0393). Those
--     are separate tables this never writes to, and nothing here is live.
--   * Not a link to the people named in it. A typed teammate is text.
--   * Not open to a viewer: an account nobody has let in keeps nothing here.
--
-- WHO. The author, for every role that has been let in, `community` included.
-- current_app_role() alone would shut out a member who is looking at an
-- alliance they do not belong to (it reads viewer there, 0193), and a personal
-- plan belongs to no alliance; so holding any membership is enough too.

create table public.personal_plans (
  plan_id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('siege', 'merchant')),
  -- The author's game character when the plan was made, stamped below. No
  -- foreign key, as in 0341: a character that has gone keeps its plans.
  player_id uuid,
  account_name text not null default '',
  name text not null check (char_length(btrim(name)) between 1 and 80 and char_length(name) <= 80),
  body jsonb not null
    check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 65536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.personal_plans is
  'A siege calculation or merchant plan somebody typed in, saved under a name '
  '(0465). Private to its author; never read by the alliance''s own siege data '
  'or war plans.';

-- My account lists one user's plans, newest first; the cap counts them.
create index personal_plans_user_idx on public.personal_plans (user_id, updated_at desc);

-- The tag comes from the account's own linked character, never from the
-- request: a plan cannot be saved as made by somebody else's character.
create function internal.stamp_personal_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid;
  v_name text;
begin
  if tg_op = 'UPDATE' then
    -- A plan that only changed hands (the merge below) keeps its date.
    if (new.name, new.body) is distinct from (old.name, old.body) then
      new.updated_at := now();
    end if;
    return new;
  end if;

  -- One account's inserts take turns, so two sent at once cannot both count
  -- 49 and both pass (as 0352). Held to commit.
  perform pg_advisory_xact_lock(hashtext('personal_plans_cap'), hashtext(new.user_id::text));
  if (select count(*) from public.personal_plans p where p.user_id = new.user_id) >= 50 then
    raise exception 'too many saved plans: delete one, then save again'
      using errcode = 'DW429', hint = 'At most 50 siege and merchant plans per account (0465).';
  end if;

  select p.player_id, p.current_name into v_player, v_name
    from public.app_users u
    join public.players p on p.player_id = u.player_id
   where u.user_id = new.user_id;
  new.player_id := v_player;
  new.account_name := coalesce(v_name, '');
  return new;
end;
$$;

create trigger personal_plans_stamp
  before insert or update on public.personal_plans
  for each row execute function internal.stamp_personal_plan();

-- An account merged into another (0404) takes its plans along, as Planner plans
-- do. A trigger on the merge's own record, as 0437 did for Discord links, so
-- merge_game_account is not rewritten for one more table.
create function internal.personal_plans_follow_merge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.personal_plans
     set user_id = new.merged_into
   where user_id = new.user_id and new.merged_into is not null;
  return null;
end;
$$;

create trigger personal_plans_follow_merge
  after insert on internal.merged_accounts
  for each row execute function internal.personal_plans_follow_merge();

revoke execute on function internal.stamp_personal_plan() from public, anon, authenticated;
revoke execute on function internal.personal_plans_follow_merge() from public, anon, authenticated;

alter table public.personal_plans enable row level security;
revoke all on public.personal_plans from anon, authenticated;
-- Column grants: whose it is, its tag and its dates are the database's to write.
grant select, delete on public.personal_plans to authenticated;
grant insert (kind, name, body) on public.personal_plans to authenticated;
grant update (name, body) on public.personal_plans to authenticated;
grant all on public.personal_plans to service_role;

create policy own_personal_plans on public.personal_plans
  for all to authenticated
  using (
    user_id = (select auth.uid())
    and (
      (select public.current_app_role()) in ('member', 'community', 'officer', 'admin')
      or exists (select 1 from public.alliance_memberships m where m.user_id = (select auth.uid()))
    )
  )
  with check (
    user_id = (select auth.uid())
    and (
      (select public.current_app_role()) in ('member', 'community', 'officer', 'admin')
      or exists (select 1 from public.alliance_memberships m where m.user_id = (select auth.uid()))
    )
  );
