-- 0398: shield down on the kill day. A member with shield alerts on is
-- mentioned when their base, seen with a shield, is seen twice without one:
-- once per shield, at most every ten minutes, never off the kill day, never for
-- a base never shielded, a stale sighting, one stray tile, or a loss already told;
-- and a shield seen days before still counts once the map has dropped it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

-- ---------------------------------------------------------------- set-up

update public.alliances set is_own = false where is_own;
delete from public.app_settings where key = 'own_alliance';
insert into public.alliances
  (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000398a01', 580, 'ext-down-ours', 'DownOurs', 'DWN', true, 9),
  ('00000000-0000-4000-8000-000000398a02', 580, 'ext-down-them', 'DownThem', 'DTH', false, 1);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000398a01"}');
select public.resolve_own_alliance();

delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value)
values ('discord_notifications', '{"shield_alert": {"enabled": true, "channel": "t398"}}');
insert into public.notification_channels (channel, webhook_url, enabled, alliance_id)
values ('t398', 'https://discord.invalid/398', true, '00000000-0000-4000-8000-000000398a01');

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000398b01', 580, 9398000000000001, 'Fighter'),
  ('00000000-0000-4000-8000-000000398b02', 580, 9398000000000002, 'Never'),
  ('00000000-0000-4000-8000-000000398b03', 580, 9398000000000003, 'Once'),
  ('00000000-0000-4000-8000-000000398b04', 580, 9398000000000004, 'Stale'),
  ('00000000-0000-4000-8000-000000398b05', 580, 9398000000000005, 'Off'),
  ('00000000-0000-4000-8000-000000398b06', 580, 9398000000000006, 'NoDiscord'),
  ('00000000-0000-4000-8000-000000398b07', 580, 9398000000000007, 'Elsewhere'),
  ('00000000-0000-4000-8000-000000398b08', 580, 9398000000000008, 'Told'),
  ('00000000-0000-4000-8000-000000398b09', 580, 9398000000000009, 'Expired'),
  ('00000000-0000-4000-8000-000000398b10', 580, 9398000000000010, 'Covered'),
  ('00000000-0000-4000-8000-000000398b11', 580, 9398000000000011, 'Remembered');

insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000398c01', 'shield down probe');
-- One captured_at per batch: alliance_roster_latest takes the newest instant.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000398c02', 'al.rank', 'test',
       'test:398:roster:' || p.game_uid,
       case when p.current_name = 'Elsewhere' then '2026-12-04T11:00:00Z'::timestamptz
            else '2026-12-04T10:00:00Z' end,
       '00000000-0000-4000-8000-000000398c01', 580,
       case when p.current_name = 'Elsewhere' then '00000000-0000-4000-8000-000000398a02'::uuid
            else '00000000-0000-4000-8000-000000398a01' end,
       580, p.player_id, p.game_uid, p.current_name, 1, 30, 10, false
from public.players p
where p.player_id::text like '00000000-0000-4000-8000-000000398b%';

-- U1 has Discord and plays every character but one; U2 signed in by email.
insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000398d01'::uuid, 'down-u1@test.invalid'),
    ('00000000-0000-4000-8000-000000398d02', 'down-u2@test.invalid')
  ) as v(id, email);
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000398d01', 'member', 'U1'),
  ('00000000-0000-4000-8000-000000398d02', 'member', 'U2');
insert into public.user_players (player_id, user_id)
select p.player_id,
       case when p.current_name = 'NoDiscord' then '00000000-0000-4000-8000-000000398d02'::uuid
            else '00000000-0000-4000-8000-000000398d01' end
from public.players p
where p.player_id::text like '00000000-0000-4000-8000-000000398b%';
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at) values
  ('398398398398398398', '00000000-0000-4000-8000-000000398d01', '{}', 'discord', now()),
  ('00000000-0000-4000-8000-000000398d02', '00000000-0000-4000-8000-000000398d02', '{}', 'email', now());

-- Everybody has it on, but Off.
insert into public.shield_alerts (player_id, user_id, enabled)
select up.player_id, up.user_id, p.current_name <> 'Off'
from public.user_players up
join public.players p on p.player_id = up.player_id
where p.player_id::text like '00000000-0000-4000-8000-000000398b%';

-- The kill day this file plays on: Saturday 2026-12-05, half an hour in.
create function pg_temp.t0() returns timestamptz language sql immutable as $$
  select '2026-12-05T02:30:00Z'::timestamptz
$$;

-- A sighting of a base: p_end is the shield end the tile carried (null: none).
create function pg_temp.seen(p_uid bigint, p_at timestamptz, p_end timestamptz)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid,
     point_id, x, y, name, hq_level, shield_end_at, raw)
  values (gen_random_uuid(), 'world.get.new', 't',
          'down398:' || p_uid || ':' || extract(epoch from p_at), p_at,
          '00000000-0000-4000-8000-000000398c01', 580, 580, p_uid,
          434426, 426, 434, 'base', 30, p_end, '{}'::jsonb);
$$;

create function pg_temp.epoch(p_at timestamptz) returns text language sql immutable as $$
  select extract(epoch from p_at)::bigint::text
$$;

-- Fighter: shielded for two days, broken five minutes ago, seen open twice.
select pg_temp.seen(9398000000000001, pg_temp.t0() - interval '60 minutes', pg_temp.t0() + interval '2 days');
select pg_temp.seen(9398000000000001, pg_temp.t0() - interval '5 minutes', null);
select pg_temp.seen(9398000000000001, pg_temp.t0() - interval '2 minutes', pg_temp.t0() - interval '6 minutes');
-- Never: never seen shielded this week.
select pg_temp.seen(9398000000000002, pg_temp.t0() - interval '5 minutes', null);
select pg_temp.seen(9398000000000002, pg_temp.t0() - interval '2 minutes', null);
-- Once: one tile without it is not enough.
select pg_temp.seen(9398000000000003, pg_temp.t0() - interval '60 minutes', pg_temp.t0() + interval '2 days');
select pg_temp.seen(9398000000000003, pg_temp.t0() - interval '2 minutes', null);
-- Stale: open, but last seen twenty minutes ago.
select pg_temp.seen(9398000000000004, pg_temp.t0() - interval '60 minutes', pg_temp.t0() + interval '2 days');
select pg_temp.seen(9398000000000004, pg_temp.t0() - interval '25 minutes', null);
select pg_temp.seen(9398000000000004, pg_temp.t0() - interval '20 minutes', null);
-- Off, NoDiscord, Elsewhere, Told: Fighter's story, each stopped by one rule.
select pg_temp.seen(u, pg_temp.t0() - interval '60 minutes', pg_temp.t0() + interval '2 days')
from unnest(array[9398000000000005, 9398000000000006, 9398000000000007, 9398000000000008]::bigint[]) u;
select pg_temp.seen(u, pg_temp.t0() - interval '5 minutes', null)
from unnest(array[9398000000000005, 9398000000000006, 9398000000000007, 9398000000000008]::bigint[]) u;
select pg_temp.seen(u, pg_temp.t0() - interval '2 minutes', null)
from unnest(array[9398000000000005, 9398000000000006, 9398000000000007, 9398000000000008]::bigint[]) u;
-- Told: 0367's step 0 already said this shield went down (a minute's jitter).
insert into public.notification_outbox
  (channel, event, idempotency_key, title, body, player_id, alarm_step, anchor_at)
values ('t398', 'shield_alert', 'test:398:told', 'Shield down — Told', 'x',
        '00000000-0000-4000-8000-000000398b08', '0',
        pg_temp.t0() + interval '2 days' + interval '1 minute');
-- Expired: the shield ran out an hour ago, seen open since.
select pg_temp.seen(9398000000000009, pg_temp.t0() - interval '3 hours', pg_temp.t0() - interval '1 hour');
select pg_temp.seen(9398000000000009, pg_temp.t0() - interval '10 minutes', pg_temp.t0() - interval '1 hour');
select pg_temp.seen(9398000000000009, pg_temp.t0() - interval '4 minutes', pg_temp.t0() - interval '1 hour');
-- Covered: lost it, then shielded again before the clock.
select pg_temp.seen(9398000000000010, pg_temp.t0() - interval '60 minutes', pg_temp.t0() + interval '2 days');
select pg_temp.seen(9398000000000010, pg_temp.t0() - interval '30 minutes', null);
select pg_temp.seen(9398000000000010, pg_temp.t0() - interval '20 minutes', null);
select pg_temp.seen(9398000000000010, pg_temp.t0() - interval '1 minute', pg_temp.t0() + interval '1 day');
-- Remembered: shielded three days before the kill day (its open sightings come
-- after the map has forgotten this one - see "the record").
select pg_temp.seen(9398000000000011, pg_temp.t0() - interval '3 days', pg_temp.t0() + interval '1 day');

create function pg_temp.downs(p_name text) returns bigint language sql as $$
  select count(*) from public.notification_outbox o
  join public.players p on p.player_id = o.player_id
  where p.current_name = p_name and o.alarm_step = 'down'
$$;

-- ------------------------------------------------------------ off the day
select is(internal.detect_shield_down(pg_temp.t0() - interval '31 minutes'), 0,
  'Friday''s game day: nothing, whatever the map shows');
select is(internal.detect_shield_down('2026-12-06T02:00:00Z'), 0, 'Sunday 02:00 UTC: nothing');

-- ------------------------------------------------------------- the record
select is(
  (select row(k.seen_at, k.shield_end_at)::text from internal.shield_last_up k
    where k.player_id = '00000000-0000-4000-8000-000000398b11'),
  row(pg_temp.t0() - interval '3 days', pg_temp.t0() + interval '1 day')::text,
  'off the kill day the tick still writes down the shield it last saw');
-- Retention (0395) keeps a base's last day: by the kill day the shielded
-- sighting is gone, and the open ones arrive.
delete from public.world_city_snapshots where game_uid = 9398000000000011;
select pg_temp.seen(9398000000000011, pg_temp.t0() - interval '5 minutes', null);
select pg_temp.seen(9398000000000011, pg_temp.t0() - interval '2 minutes', null);

-- ------------------------------------------------------------ the kill day
select is(internal.detect_shield_down(pg_temp.t0()), 3,
  'three bases lost their shield: Fighter, Expired and Remembered');
select is(pg_temp.downs('Fighter'), 1::bigint, 'Fighter is told');
select is(pg_temp.downs('Expired'), 1::bigint, 'Expired is told');
select is(pg_temp.downs('Remembered'), 1::bigint,
  'Remembered is told, though the map no longer holds its shielded sighting');
select is(
  (select o.anchor_at from public.notification_outbox o
    where o.player_id = '00000000-0000-4000-8000-000000398b11'),
  pg_temp.t0() + interval '1 day',
  'anchored on the shield the record kept');
select is(pg_temp.downs('Never'), 0::bigint, 'a base never seen shielded is not');
select is(pg_temp.downs('Once'), 0::bigint, 'one tile without a shield is not enough');
select is(pg_temp.downs('Stale'), 0::bigint, 'a sighting twenty minutes old is not now');
select is(pg_temp.downs('Off'), 0::bigint, 'a setting turned off sends nothing');
select is(pg_temp.downs('NoDiscord'), 0::bigint, 'an account without Discord gets no mention, so no row');
select is(pg_temp.downs('Elsewhere'), 0::bigint, 'a character on no roster of ours is not posted');
select is(pg_temp.downs('Told'), 0::bigint, 'a shield end 0367 already called down is not told twice');
select is(pg_temp.downs('Covered'), 0::bigint, 'a base shielded again is not open');

select is(
  (select row(o.channel, o.title, o.ping_user_id, o.anchor_at, o.expires_at, o.idempotency_key)::text
     from public.notification_outbox o
    where o.player_id = '00000000-0000-4000-8000-000000398b01'),
  row('t398', 'Shield down — Fighter', '398398398398398398',
      pg_temp.t0() + interval '2 days', pg_temp.t0() + interval '30 minutes',
      'shield_down:00000000-0000-4000-8000-000000398b01:'
        || pg_temp.epoch(pg_temp.t0() + interval '2 days'))::text,
  'Fighter''s alert: the alliance channel, mentions them, anchored on the lost shield');
select is(
  (select o.body from public.notification_outbox o
    where o.player_id = '00000000-0000-4000-8000-000000398b01'),
  'Fighter''s base was seen without a shield <t:' || pg_temp.epoch(pg_temp.t0() - interval '5 minutes')
    || ':R>, on the kill day.' || chr(10)
    || 'The shield it had was to last until <t:' || pg_temp.epoch(pg_temp.t0() + interval '2 days')
    || ':F>: it was broken or taken off.' || chr(10)
    || 'Base: #580 X:426 Y:434' || chr(10)
    || 'If you dropped it yourself by attacking, ignore this.',
  'a broken shield: when it was first seen open, and when it was meant to end');
select is(
  (select o.vars from public.notification_outbox o
    where o.player_id = '00000000-0000-4000-8000-000000398b01'),
  jsonb_build_object(
    'name', 'Fighter', 'status', 'down',
    'ends_in', '<t:' || pg_temp.epoch(pg_temp.t0() + interval '2 days') || ':R>',
    'ends_at', '<t:' || pg_temp.epoch(pg_temp.t0() + interval '2 days') || ':F>',
    'coords', '#580 X:426 Y:434',
    'seen', '<t:' || pg_temp.epoch(pg_temp.t0() - interval '5 minutes') || ':R>'),
  'its parts for a template: down, the lost shield''s end, first seen open (0412)');
select ok(
  (select o.body like '%Its shield ended <t:' || pg_temp.epoch(pg_temp.t0() - interval '1 hour') || ':F>.%'
     from public.notification_outbox o
    where o.player_id = '00000000-0000-4000-8000-000000398b09'),
  'a shield that ran out says when it ended');
select ok(
  (select o.event = 'shield_alert' and o.event = any (internal.database_owned_events())
     from public.notification_outbox o
    where o.player_id = '00000000-0000-4000-8000-000000398b01'),
  'it is a shield_alert, delivered by the database');

select is(internal.detect_shield_down(pg_temp.t0()), 0, 'the same tick again queues nothing');
select is(internal.detect_shield_down(pg_temp.t0() + interval '1 minute'), 0,
  'nor the next: this shield''s loss is told');

-- ----------------------------------------- shielded again, and broken again
select pg_temp.seen(9398000000000001, pg_temp.t0() + interval '3 minutes', pg_temp.t0() + interval '3 days');
select pg_temp.seen(9398000000000001, pg_temp.t0() + interval '5 minutes', null);
select pg_temp.seen(9398000000000001, pg_temp.t0() + interval '6 minutes', null);
select is(internal.detect_shield_down(pg_temp.t0() + interval '7 minutes'), 0,
  'a second loss within ten minutes waits');
select is(internal.detect_shield_down(pg_temp.t0() + interval '11 minutes'), 1,
  'ten minutes after the first, the new shield''s loss is told');
select is(
  (select array_agg(o.anchor_at order by o.anchor_at) from public.notification_outbox o
    where o.player_id = '00000000-0000-4000-8000-000000398b01'),
  array[pg_temp.t0() + interval '2 days', pg_temp.t0() + interval '3 days'],
  'one alert per shield lost, each anchored on its own end');

-- ---------------------------------------------------------------- grants
select ok(
  not has_function_privilege('anon', 'internal.detect_shield_down(timestamptz)', 'execute'),
  'anon cannot run the detector');
select ok(
  not has_function_privilege('authenticated', 'internal.detect_shield_down(timestamptz)', 'execute'),
  'a signed-in member cannot run the detector');
select ok(
  not has_function_privilege('authenticated',
    'internal.shield_down_body(text, timestamptz, timestamptz, integer, integer, integer)', 'execute'),
  'nor call its text helper');
select ok(
  not has_table_privilege('authenticated', 'internal.shield_last_up', 'select')
  and not has_table_privilege('anon', 'internal.shield_last_up', 'select')
  and not has_table_privilege('authenticated', 'internal.shield_last_up', 'insert'),
  'nobody signed in or out reads or writes the shield record');

select * from finish();
rollback;
