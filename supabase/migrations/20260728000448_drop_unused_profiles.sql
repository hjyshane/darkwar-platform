-- 0448: drop_unused_profiles - production loses a table no migration made
--
-- WHY. Comparing production with a fresh build of the migrations (2026-12-26)
-- found one table that exists only there: public.profiles, the starter table of
-- Supabase's own examples. It has never held a row here, and no code, view or
-- function names it. Accounts live in public.app_users.
--
-- A database built from the migrations does not have it, so this is a no-op
-- there. It refuses to drop a table that holds rows, and without CASCADE it
-- also fails if anything has come to depend on it.

set local lock_timeout = '5s';

do $$
declare
  v_filled boolean;
begin
  if to_regclass('public.profiles') is null then
    return;
  end if;
  execute 'select exists (select 1 from public.profiles)' into v_filled;
  if v_filled then
    raise exception 'public.profiles has rows: look at them before dropping it';
  end if;
  execute 'drop table public.profiles';
end $$;
