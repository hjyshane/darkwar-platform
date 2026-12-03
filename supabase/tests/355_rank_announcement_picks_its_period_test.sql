-- 0355: the rank announcement can be sent for a chosen period, and by default
-- sends the newest FINISHED one — never the period still running, which is the
-- one Rank Rebuild builds by default.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

-- Fixtures ------------------------------------------------------------------

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, is_own)
values ('00000000-0000-4000-8000-000000355a01', 580, 'ext-355', 'Announcers', 'ANN', true);

insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000355a01"]}'),
       ('discord_notifications', '{"rank_period": {"enabled": true, "channel": "ranks"}}')
on conflict (key) do update set value = excluded.value;

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000355b01', 580, 9935500000000001, 'Climber'),
  ('00000000-0000-4000-8000-000000355b02', 580, 9935500000000002, 'Slipper'),
  ('00000000-0000-4000-8000-000000355b03', 580, 9935500000000003, 'Officer');

create function pg_temp.snap(
  player uuid, period_start timestamptz, period_end timestamptz,
  tier text, reason text, score numeric, version int default 9)
returns void language sql as $$
  insert into public.rank_period_snapshots
    (player_id, game_uid, name, period_start, period_end, scoring_version, tier,
     tier_reason, activity_score, alliance_id)
  values (player,
    (select game_uid from public.players where player_id = player),
    (select current_name from public.players where player_id = player),
    period_start, period_end, version, tier, reason, score,
    '00000000-0000-4000-8000-000000355a01');
$$;

-- Two finished fortnights, then one still running.
select pg_temp.snap('00000000-0000-4000-8000-000000355b01',
  '2026-06-01 02:00+00', '2026-06-15 02:00+00', 'R2', 'score', 40);
select pg_temp.snap('00000000-0000-4000-8000-000000355b02',
  '2026-06-01 02:00+00', '2026-06-15 02:00+00', 'R3', 'score', 80);
select pg_temp.snap('00000000-0000-4000-8000-000000355b03',
  '2026-06-01 02:00+00', '2026-06-15 02:00+00', null, 'measured but not ranked', 90);

select pg_temp.snap('00000000-0000-4000-8000-000000355b01',
  '2026-06-15 02:00+00', '2026-06-29 02:00+00', 'R3', 'score', 75);
select pg_temp.snap('00000000-0000-4000-8000-000000355b02',
  '2026-06-15 02:00+00', '2026-06-29 02:00+00', 'R2', 'score', 50);
select pg_temp.snap('00000000-0000-4000-8000-000000355b03',
  '2026-06-15 02:00+00', '2026-06-29 02:00+00', null, 'measured but not ranked', 95);

select pg_temp.snap('00000000-0000-4000-8000-000000355b01',
  now() - interval '2 days', now() + interval '12 days', 'R1', 'score', 5);

insert into auth.users (id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-000000355c01', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'ann-admin@test.invalid');
insert into public.app_users (user_id, role)
values ('00000000-0000-4000-8000-000000355c01', 'admin');

-- The signature and who may call it -------------------------------------------

select has_function('public', 'announce_rank_period', array['timestamp with time zone'],
  'announce_rank_period takes an optional period start');
select ok(not has_function_privilege('anon', 'public.announce_rank_period(timestamptz)', 'execute'),
  'NEGATIVE: anon cannot announce');

-- As a signed-in admin ---------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-000000355c01", "role": "authenticated"}', true);
select set_config('request.headers', '{}', true);

select alike(public.announce_rank_period((now() - interval '2 days')),
  '%still running%',
  'a period still running is refused, not posted');

select alike(public.announce_rank_period('2026-05-04 02:00+00'),
  '%Build it first%',
  'a period nobody built is refused');

select alike(public.announce_rank_period(), 'Queued for #ranks%',
  'with no argument it queues an announcement');

select alike(public.announce_rank_period('2026-06-01 02:00+00'), 'Queued for #ranks%',
  'a chosen finished period queues too');

select alike(public.announce_rank_period('2026-06-15 02:00+00'), '%Already sent%',
  'the default already sent the newest finished period, so choosing it again is refused');

reset role;

-- What was queued ----------------------------------------------------------------

select is(
  (select title from public.notification_outbox
    where idempotency_key = 'rank_period:2026-06-15:v9'),
  'Rank period 2026-06-15 — 2026-06-28',
  'the default is the newest FINISHED period, titled to its last game day');

select ok(
  (select body like '%**Up** Climber → R3%' from public.notification_outbox
    where idempotency_key = 'rank_period:2026-06-15:v9'),
  'it compares against the period before it: Climber went up');

select ok(
  (select body like '%**Down** Slipper → R2%' and body like '%Ungraded: officers 1%'
     from public.notification_outbox
    where idempotency_key = 'rank_period:2026-06-15:v9'),
  'Slipper went down, and the unranked officer is counted, not dropped');

select ok(
  (select body like '%First period scored under version 9%' from public.notification_outbox
    where idempotency_key = 'rank_period:2026-06-01:v9'),
  'the chosen first period says there is nothing to compare against');

select is(
  (select count(*)::int from public.notification_outbox
    where idempotency_key like 'rank_period:'
      || to_char((now() - interval '2 days') at time zone 'UTC', 'YYYY-MM-DD') || '%'),
  0,
  'nothing was queued for the running period');

-- One start, two ends (0316 keeps an older version's rows under the bounds they
-- were built with). Only the NEWEST version's end counts.
--   Shortened: v8 built as a fortnight still running, v9 rebuilt as a week
--   that has ended — finished.
--   Stretched: v8 built as a week that has ended, v9 rebuilt longer and still
--   running — not finished, and newer than the shortened one.
select pg_temp.snap('00000000-0000-4000-8000-000000355b01',
  now() - interval '10 days', now() + interval '4 days', 'R2', 'score', 30, 8);
select pg_temp.snap('00000000-0000-4000-8000-000000355b01',
  now() - interval '10 days', now() - interval '3 days', 'R3', 'score', 70, 9);
select pg_temp.snap('00000000-0000-4000-8000-000000355b02',
  now() - interval '5 days', now() - interval '1 day', 'R2', 'score', 50, 8);
select pg_temp.snap('00000000-0000-4000-8000-000000355b02',
  now() - interval '5 days', now() + interval '6 days', 'R2', 'score', 55, 9);
delete from public.notification_outbox where event = 'rank_period';

set local role authenticated;

select alike(public.announce_rank_period(), 'Queued for #ranks%',
  'the default skips a period whose newest version is still running');

select alike(public.announce_rank_period(now() - interval '10 days'), '%Already sent%',
  'and took the shortened one, finished under its newest version');

reset role;

select is(
  (select title from public.notification_outbox where event = 'rank_period'),
  'Rank period ' || to_char((now() - interval '10 days') at time zone 'UTC', 'YYYY-MM-DD')
    || ' — ' || to_char((now() - interval '4 days') at time zone 'UTC', 'YYYY-MM-DD'),
  'its title closes on the newest version''s last day, not the older fortnight''s');

select * from finish();
rollback;
