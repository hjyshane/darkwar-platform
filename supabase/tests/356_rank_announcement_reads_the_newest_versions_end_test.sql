-- 0356: one period start can carry two ends (0316 keeps an older version's rows
-- under the bounds they were built with). The announcement judges "finished",
-- and prints the closing day, from the NEWEST version only. These assertions
-- fail against 0355's body.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

-- Fixtures ------------------------------------------------------------------

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, is_own)
values ('00000000-0000-4000-8000-000000356a01', 580, 'ext-356', 'Versions', 'VER', true);

insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000356a01"]}'),
       ('discord_notifications', '{"rank_period": {"enabled": true, "channel": "ranks"}}')
on conflict (key) do update set value = excluded.value;

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000356b01', 580, 9935600000000001, 'Cut'),
  ('00000000-0000-4000-8000-000000356b02', 580, 9935600000000002, 'Stretched');

create function pg_temp.snap(
  player uuid, period_start timestamptz, period_end timestamptz, version int, score numeric)
returns void language sql as $$
  insert into public.rank_period_snapshots
    (player_id, game_uid, name, period_start, period_end, scoring_version, tier,
     tier_reason, activity_score, alliance_id)
  values (player,
    (select game_uid from public.players where player_id = player),
    (select current_name from public.players where player_id = player),
    period_start, period_end, version, 'R2', 'score', score,
    '00000000-0000-4000-8000-000000356a01');
$$;

-- Cut: v8 built as a fortnight still running, v9 rebuilt as a week that has
-- ended. Finished.
select pg_temp.snap('00000000-0000-4000-8000-000000356b01',
  now() - interval '10 days', now() + interval '4 days', 8, 30);
select pg_temp.snap('00000000-0000-4000-8000-000000356b01',
  now() - interval '10 days', now() - interval '3 days', 9, 70);
-- Stretched, and newer: v8 built as a week that has ended, v9 rebuilt longer
-- and still running. Not finished.
select pg_temp.snap('00000000-0000-4000-8000-000000356b02',
  now() - interval '5 days', now() - interval '1 day', 8, 50);
select pg_temp.snap('00000000-0000-4000-8000-000000356b02',
  now() - interval '5 days', now() + interval '6 days', 9, 55);

insert into auth.users (id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-000000356c01', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'ver-admin@test.invalid');
insert into public.app_users (user_id, role)
values ('00000000-0000-4000-8000-000000356c01', 'admin');

-- `create or replace` kept 0355's grants -----------------------------------

select ok(not has_function_privilege('anon', 'public.announce_rank_period(timestamptz)', 'execute'),
  'NEGATIVE: anon still cannot announce');
select ok(has_function_privilege('authenticated', 'public.announce_rank_period(timestamptz)', 'execute'),
  'a signed-in officer still can');

-- As a signed-in admin ---------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-000000356c01", "role": "authenticated"}', true);
select set_config('request.headers', '{}', true);

select alike(public.announce_rank_period(now() - interval '5 days'), '%still running%',
  'the stretched period is still running under its newest version');

select alike(public.announce_rank_period(), 'Queued for #ranks%',
  'the default skips it and finds a finished one');

select alike(public.announce_rank_period(now() - interval '10 days'), '%Already sent%',
  'that was the cut period, finished under its newest version');

reset role;

select is(
  (select title from public.notification_outbox where event = 'rank_period'
     and idempotency_key like 'rank_period:'
       || to_char((now() - interval '10 days') at time zone 'UTC', 'YYYY-MM-DD') || '%'),
  'Rank period ' || to_char((now() - interval '10 days') at time zone 'UTC', 'YYYY-MM-DD')
    || ' — ' || to_char((now() - interval '4 days') at time zone 'UTC', 'YYYY-MM-DD'),
  'its title closes on the newest version''s last day, not the older fortnight''s');

select * from finish();
rollback;
