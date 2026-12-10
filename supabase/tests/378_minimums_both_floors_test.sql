-- 0378: under minimums.rule = 'both', a weekly minimum costs a step only when
-- every floor that is set was missed.
--
-- Same shape as 89_weekly_minimums_test: the cut is pinned at R3 = 100%, so
-- everybody is R3 on their score and the only thing that can move a tier is
-- the floor. Five members, floors of 500 on both boards:
--
--   Clears        donation 5000, duel 5000   misses nothing
--   DonationOnly  donation  100, duel 5000   misses the donation floor alone
--   Both          donation  100, duel  100   misses both
--   DuelUnread    donation  100, no duel     donation missed, duel never read
--   Unseen        nothing at all
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-00000000c378', 'both floors test', 'offline', 'test')
on conflict do nothing;

insert into auth.users (id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-0000000ad378', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'both-floors-admin@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-0000000ad378', 'admin');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- This file's alliance is the only one marked ours, by evidence too (0196).
update public.alliances set is_own = false, roster_unredacted_seen = false
where is_own or roster_unredacted_seen;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own)
values ('00000000-0000-4000-8000-0000000ab378', 580, 'ext-both-floors', 'BothFloorsTest', true);

insert into public.players (player_id, server_id, game_uid, current_name, current_alliance_id)
values
  ('00000000-0000-4000-8000-0000000c3781', 580, 9378000000000001, 'Clears',
   '00000000-0000-4000-8000-0000000ab378'),
  ('00000000-0000-4000-8000-0000000c3782', 580, 9378000000000002, 'DonationOnly',
   '00000000-0000-4000-8000-0000000ab378'),
  ('00000000-0000-4000-8000-0000000c3783', 580, 9378000000000003, 'Both',
   '00000000-0000-4000-8000-0000000ab378'),
  ('00000000-0000-4000-8000-0000000c3784', 580, 9378000000000004, 'DuelUnread',
   '00000000-0000-4000-8000-0000000ab378'),
  ('00000000-0000-4000-8000-0000000c3785', 580, 9378000000000005, 'Unseen',
   '00000000-0000-4000-8000-0000000ab378');

-- One roster batch, one instant: now() is fixed for the transaction, so every
-- member shares it and `alliance_roster_latest` sees all five. Long before the
-- period, so none of them is a newcomer (0072).
create function pg_temp.roster(uid bigint, pid uuid) returns void language sql as $$
  insert into public.alliance_member_snapshots (
    observation_id, source_command, parser_version, idempotency_key, captured_at,
    collector_id, collected_from_server_id, alliance_id, server_id, game_uid, player_id,
    member_rank, presence_redacted)
  values (gen_random_uuid(), 'al.rank', 'test', 'r378:' || uid,
    now() - interval '60 days', '00000000-0000-4000-8000-00000000c378', 580,
    '00000000-0000-4000-8000-0000000ab378', 580, uid, pid, 2, false);
$$;

select pg_temp.roster(9378000000000001, '00000000-0000-4000-8000-0000000c3781');
select pg_temp.roster(9378000000000002, '00000000-0000-4000-8000-0000000c3782');
select pg_temp.roster(9378000000000003, '00000000-0000-4000-8000-0000000c3783');
select pg_temp.roster(9378000000000004, '00000000-0000-4000-8000-0000000c3784');
select pg_temp.roster(9378000000000005, '00000000-0000-4000-8000-0000000c3785');

-- Week one of the fortnight now running, one reading per member per board.
create function pg_temp.read(uid bigint, kind text, score bigint)
returns void language sql as $$
  insert into public.alliance_contribution_snapshots (
    observation_id, source_command, parser_version, idempotency_key, captured_at,
    collector_id, collected_from_server_id, server_id, game_uid,
    contribution_type, score)
  values (gen_random_uuid(), 'al.rank.info', 'test',
    'c378:' || uid || ':' || kind,
    public.rank_period_start(now()) + interval '1 day',
    '00000000-0000-4000-8000-00000000c378', 580, 580, uid, kind, score);
$$;

select pg_temp.read(9378000000000001, 'weekly_donation', 5000);
select pg_temp.read(9378000000000001, 'alliance_battle_weekly', 5000);
select pg_temp.read(9378000000000002, 'weekly_donation', 100);
select pg_temp.read(9378000000000002, 'alliance_battle_weekly', 5000);
select pg_temp.read(9378000000000003, 'weekly_donation', 100);
select pg_temp.read(9378000000000003, 'alliance_battle_weekly', 100);
select pg_temp.read(9378000000000004, 'weekly_donation', 100);
-- DuelUnread has no duel reading and Unseen has nothing, deliberately.

-- Everybody R3 on score; `rule` null leaves the key out, which is how every
-- setting saved before 0378 looks.
create function pg_temp.tiers(rule text, duel_floor numeric) returns void language sql as $$
  insert into public.app_settings (key, value)
  values ('rank_tiers', jsonb_build_object(
    'r3_percent', 100,
    'r2_percent', 0,
    'offline_hours', 100000,
    'weights', jsonb_build_object('donation', 0.5, 'duel', 0.5, 'power_growth', 0),
    'minimums', jsonb_strip_nulls(jsonb_build_object(
      'enabled', true, 'donation_weekly', 500, 'duel_weekly', duel_floor,
      'rule', rule))))
  on conflict (key) do update set value = excluded.value;
$$;

create function pg_temp.build() returns void language plpgsql as $$
begin
  set local role authenticated;
  perform pg_temp.act_as('00000000-0000-4000-8000-0000000ad378');
  perform public.build_rank_period(public.rank_period_start(now()));
  reset role;
end;
$$;

-- Through `rank_period_latest`, never with a version pinned (CLAUDE.md).
create function pg_temp.row_of(who text) returns public.rank_period_latest
language sql as $$
  select * from public.rank_period_latest
  where period_start = public.rank_period_start(now()) and name = who;
$$;

-- ------------------------------------------------ no rule saved: 0155 as it was
select pg_temp.tiers(null, 500);
select lives_ok($$ select pg_temp.build() $$, 'builds with a setting that has no rule');

-- Rows first: a tier assertion on a missing row would compare against null.
select is(
  (select count(*)::int from public.rank_period_latest
    where period_start = public.rank_period_start(now())
      and name in ('Clears', 'DonationOnly', 'Both', 'DuelUnread', 'Unseen')),
  5, 'every member has a row');

select is((pg_temp.row_of('DonationOnly')).tier, 'R2',
  'with no rule saved, one floor missed still costs a step - deploying 0378 moves nobody');
select is((pg_temp.row_of('Both')).tier, 'R2', 'and so do both');
select is((pg_temp.row_of('DuelUnread')).tier, 'R2',
  'and a donation miss with the duel unread');

-- ------------------------------------------------------------------ rule both
select pg_temp.tiers('both', 500);
select lives_ok($$ select pg_temp.build() $$, 'rebuilds under rule both');

select is((pg_temp.row_of('DonationOnly')).tier, 'R3',
  'one floor missed alone no longer costs a step');
select is((pg_temp.row_of('DonationOnly')).below_minimum, false,
  'and is not marked below the minimum');
select is((pg_temp.row_of('DonationOnly')).minimum_missed, 'donation',
  'but the row still says which floor it missed');
select is((pg_temp.row_of('DonationOnly')).tier_reason, 'score',
  'and its reason is its score');

select is((pg_temp.row_of('Both')).tier, 'R2', 'both floors missed costs one step');
select is((pg_temp.row_of('Both')).below_minimum, true, 'and is marked');
select is((pg_temp.row_of('Both')).tier_reason, 'below minimum: donation and duel',
  'with both floors named');

-- A FLOOR WITH NO READING IS NOT MISSED (0155), under this rule too: an unread
-- duel week is our gap, not evidence that they missed the duel floor.
select is((pg_temp.row_of('DuelUnread')).tier, 'R3',
  'a member whose duel was never read has not missed both');
select is((pg_temp.row_of('Clears')).tier, 'R3', 'the member clear of both does not move');
select is((pg_temp.row_of('Unseen')).below_minimum, false,
  'a member with no reading at all is below nothing');

-- -------------------------------------------- rule both, only one floor set
-- A floor of 0 is no floor, so it is not asked for: with the donation floor
-- alone, 'both' is the same rule as 'any'.
select pg_temp.tiers('both', 0);
select lives_ok($$ select pg_temp.build() $$, 'rebuilds with the duel floor at 0');
select is((pg_temp.row_of('DonationOnly')).tier, 'R2',
  'with one floor set, missing it is every set floor missed');

-- ------------------------------------------------------------- a typo is 'any'
select pg_temp.tiers('bothh', 500);
select lives_ok($$ select pg_temp.build() $$, 'rebuilds with an unrecognised rule');
select is((pg_temp.row_of('DonationOnly')).tier, 'R2',
  'an unrecognised rule scores as before, not as the lenient one');

select * from finish();
rollback;
