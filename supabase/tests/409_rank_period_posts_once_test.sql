-- 0409: a rank period posts to Discord once, whichever path goes first. The
-- collector's automatic report keys it `rank_period:<day>:<version>`; Send to
-- Discord keyed it `…:v<version>` until 0409. The first three assertions fail
-- against 0356's body.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

-- Fixtures ------------------------------------------------------------------

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, is_own)
values ('00000000-0000-4000-8000-000000409a01', 580, 'ext-409', 'Once', 'ONC', true);

insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000409a01"]}'),
       ('discord_notifications', '{"rank_period": {"enabled": true, "channel": "ranks"}}')
on conflict (key) do update set value = excluded.value;

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000409b01', 580, 9940900000000001, 'Ann');

-- Three finished periods under version 7, ten days apart.
insert into public.rank_period_snapshots
  (player_id, game_uid, name, period_start, period_end, scoring_version, tier,
   tier_reason, activity_score, alliance_id)
select '00000000-0000-4000-8000-000000409b01', 9940900000000001, 'Ann',
       '2026-06-01 02:00+00'::timestamptz + make_interval(days => d),
       '2026-06-08 02:00+00'::timestamptz + make_interval(days => d),
       7, 'R2', 'score', 50, '00000000-0000-4000-8000-000000409a01'
from unnest(array[0, 10, 20]) d;

-- The first was posted by the collector, the second by hand before 0409.
insert into public.notification_outbox (channel, event, idempotency_key, title, body) values
  ('ranks', 'rank_period', 'rank_period:2026-06-01:7', 'Rank period built', 'auto'),
  ('ranks', 'rank_period', 'rank_period:2026-06-11:v7', 'Rank period 2026-06-11 — 2026-06-17', 'hand');

insert into auth.users (id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-000000409c01', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'once-officer@test.invalid');
insert into public.app_users (user_id, role)
values ('00000000-0000-4000-8000-000000409c01', 'officer');

-- `create or replace` kept the grants -----------------------------------------

select ok(not has_function_privilege('anon', 'public.announce_rank_period(timestamptz)', 'execute'),
  'NEGATIVE: anon still cannot announce');

-- As a signed-in officer ------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-000000409c01", "role": "authenticated"}', true);
select set_config('request.headers', '{}', true);

select alike(public.announce_rank_period('2026-06-01 02:00+00'), 'Already sent%',
  'a period the automatic report posted is not posted again by hand');

select alike(public.announce_rank_period('2026-06-11 02:00+00'), 'Already sent%',
  'a period sent by hand before 0409 is still refused');

select alike(public.announce_rank_period('2026-06-21 02:00+00'), 'Queued for #ranks%',
  'a period nobody posted is queued');

select alike(public.announce_rank_period('2026-06-21 02:00+00'), 'Already sent%',
  'and only once');

reset role;

select is(
  (select array_agg(idempotency_key order by idempotency_key)
     from public.notification_outbox where event = 'rank_period'),
  array['rank_period:2026-06-01:7', 'rank_period:2026-06-11:v7', 'rank_period:2026-06-21:7'],
  'the new row carries the collector''s key, so the automatic report cannot post it again');

select is(
  (select count(*)::int from public.notification_outbox
    where idempotency_key like 'rank_period:2026-06-21%'),
  1,
  'one row for the period');

select * from finish();
rollback;
