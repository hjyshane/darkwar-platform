-- 0397: member attack alerts. On the kill day, a member whose base enemies hit
-- is named in the alliance channel (mentioned when Discord is linked): a new
-- rally at once, attacks at most every ten minutes with a count, never our own
-- marches, never off the kill day, never twice for one march.
begin;
create extension if not exists pgtap with schema extensions;

select plan(46);

-- ---------------------------------------------------------------- set-up

update public.alliances set is_own = false where is_own;
delete from public.app_settings where key = 'own_alliance';
insert into public.alliances
  (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000397a01', 580, 'ext-attack-ours', 'AttackOurs', 'ATK', true, 5),
  ('00000000-0000-4000-8000-000000397a02', 580, 'ext-attack-them', 'AttackThem', 'THM', false, 1);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000397a01"}');
select public.resolve_own_alliance();

delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value)
values ('discord_notifications', '{"member_attacked": {"enabled": true, "channel": "t397"}}');
insert into public.notification_channels (channel, webhook_url, enabled, alliance_id)
values ('t397', 'https://discord.invalid/397', true, '00000000-0000-4000-8000-000000397a01');

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000397b01', 580, 9397000000000001, 'Victim'),
  ('00000000-0000-4000-8000-000000397b02', 580, 9397000000000002, 'NoDiscord'),
  ('00000000-0000-4000-8000-000000397b03', 580, 9397000000000003, 'Quiet'),
  ('00000000-0000-4000-8000-000000397b04', 580, 9397000000000004, 'Friendly'),
  ('00000000-0000-4000-8000-000000397b05', 580, 9397000000000005, 'Departed');

insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000397c01', 'attack alert probe');
-- One captured_at per batch: alliance_roster_latest takes the newest instant.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000397c02', 'al.rank', 'test',
       'test:397:roster:' || p.game_uid,
       case when v.alliance_id = '00000000-0000-4000-8000-000000397a01'::uuid
            then '2026-12-04T10:00:00Z'::timestamptz else '2026-12-04T11:00:00Z' end,
       '00000000-0000-4000-8000-000000397c01', 580, v.alliance_id, 580, p.player_id,
       p.game_uid, p.current_name, 1, 30, 10, false
from (values
    ('00000000-0000-4000-8000-000000397b01'::uuid, '00000000-0000-4000-8000-000000397a01'::uuid),
    ('00000000-0000-4000-8000-000000397b02', '00000000-0000-4000-8000-000000397a01'),
    ('00000000-0000-4000-8000-000000397b03', '00000000-0000-4000-8000-000000397a01'),
    ('00000000-0000-4000-8000-000000397b04', '00000000-0000-4000-8000-000000397a01'),
    ('00000000-0000-4000-8000-000000397b05', '00000000-0000-4000-8000-000000397a02')
  ) as v(player_id, alliance_id)
join public.players p on p.player_id = v.player_id;

-- U1 plays Victim and has Discord; U2 plays NoDiscord and signed in by email.
insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000397d01'::uuid, 'attack-u1@test.invalid'),
    ('00000000-0000-4000-8000-000000397d02', 'attack-u2@test.invalid')
  ) as v(id, email);
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000397d01', 'member', 'U1'),
  ('00000000-0000-4000-8000-000000397d02', 'member', 'U2');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000397b01', '00000000-0000-4000-8000-000000397d01'),
  ('00000000-0000-4000-8000-000000397b02', '00000000-0000-4000-8000-000000397d02');
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at) values
  ('397397397397397397', '00000000-0000-4000-8000-000000397d01', '{}', 'discord', now()),
  ('00000000-0000-4000-8000-000000397d02', '00000000-0000-4000-8000-000000397d02', '{}', 'email', now());

-- A sighting of a base, its world object id in the raw tile as the parser keeps it.
create function pg_temp.seen(p_uid bigint, p_at timestamptz, p_city bigint, p_x int, p_y int)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid,
     point_id, x, y, name, hq_level, raw)
  values (gen_random_uuid(), 'world.get.new', 't',
          'attack397:' || p_uid || ':' || extract(epoch from p_at), p_at,
          '00000000-0000-4000-8000-000000397c01', 580, 580, p_uid,
          p_y * 1000 + p_x, p_x, p_y, 'base', 30,
          jsonb_build_object('100', jsonb_build_array(p_city)));
$$;

-- The kill day this file plays on: Saturday 2026-12-05, half an hour in.
create function pg_temp.t0() returns timestamptz language sql immutable as $$
  select '2026-12-05T02:30:00Z'::timestamptz
$$;

-- Victim moved: the old base's id must not count any more.
select pg_temp.seen(9397000000000001, pg_temp.t0() - interval '2 days', 9397000000000900, 100, 100);
select pg_temp.seen(9397000000000001, pg_temp.t0() - interval '1 hour', 9397000000000901, 426, 434);
select pg_temp.seen(9397000000000002, pg_temp.t0() - interval '1 hour', 9397000000000902, 430, 434);
select pg_temp.seen(9397000000000003, pg_temp.t0() - interval '1 hour', 9397000000000903, 432, 438);
select pg_temp.seen(9397000000000004, pg_temp.t0() - interval '1 hour', 9397000000000904, 436, 438);
select pg_temp.seen(9397000000000005, pg_temp.t0() - interval '1 hour', 9397000000000905, 440, 440);

-- A march at a city, as the collector writes it.
create function pg_temp.march(
  p_n int, p_kind text, p_city bigint, p_owner bigint, p_name text, p_code text,
  p_at timestamptz, p_ends timestamptz default null)
returns void language sql as $$
  insert into public.world_attack_marches
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, kind, march_uuid,
     march_type, march_target, march_status, owner_game_uid, owner_name,
     owner_alliance_code, owner_server_id, target_uuid, ends_at)
  values (('00000000-0000-4000-8000-000000397' || lpad(p_n::text, 3, '0'))::uuid,
          gen_random_uuid(), 'push.world.march.new', 't', 'attack397:march:' || p_n,
          p_at, '00000000-0000-4000-8000-000000397c01', 580, 580, p_kind, p_n::text,
          case p_kind when 'attack' then 0 when 'scout' then 4 else 1 end,
          case p_kind when 'attack' then 11 when 'scout' then 17 else 12 end,
          1, p_owner, p_name, p_code, (p_owner % 1000000)::int, p_city, p_ends);
$$;

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- ---------------------------------------------------------- the kill day
select ok(not internal.is_kill_day('2026-12-05T01:59:59Z'), 'Saturday before 02:00 UTC is still Friday''s game day');
select ok(internal.is_kill_day('2026-12-05T02:00:00Z'), 'the kill day starts Saturday 02:00 UTC');
select ok(internal.is_kill_day('2026-12-06T01:59:59Z'), 'and runs to Sunday 01:59 UTC');
select ok(not internal.is_kill_day('2026-12-06T02:00:00Z'), 'Sunday 02:00 UTC is not the kill day');

-- ----------------------------------------------------------- the city's id
select is(internal.city_object_id('{"100": [1357535759074215071]}'), 1357535759074215071::bigint,
  'the city id is read exactly from the raw tile');
select is(internal.city_object_id('{"100": ["abc"]}'), null::bigint, 'a text id is not an id');
select is(internal.city_object_id('{"100": [99999999999999999999]}'), null::bigint,
  'an id past bigint is not read (and does not raise)');
select is(internal.city_object_id('{}'), null::bigint, 'a tile without one has none');

-- ------------------------------------------------------ the first wave, t0
-- Victim: three attacks by two enemies and a scout in the window; one attack
-- 20 minutes ago (outside it) and one at the old base (not theirs any more).
select pg_temp.march(1, 'attack', 9397000000000901, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() - interval '2 minutes');
select pg_temp.march(2, 'attack', 9397000000000901, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() - interval '1 minute');
select pg_temp.march(3, 'attack', 9397000000000901, 9200000002000585, 'Other', 'ENM', pg_temp.t0() - interval '30 seconds');
select pg_temp.march(4, 'scout', 9397000000000901, 9200000003000585, 'Peeker', 'ENM', pg_temp.t0() - interval '3 minutes');
select pg_temp.march(5, 'attack', 9397000000000901, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() - interval '20 minutes');
select pg_temp.march(6, 'attack', 9397000000000900, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() - interval '1 minute');
-- NoDiscord: one attack.
select pg_temp.march(7, 'attack', 9397000000000902, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() - interval '1 minute');
-- Quiet: hit by a member of ours, and by a stranger flying our code.
select pg_temp.march(8, 'attack', 9397000000000903, 9397000000000004, 'Friendly', 'ATK', pg_temp.t0() - interval '1 minute');
select pg_temp.march(9, 'attack', 9397000000000903, 9200000009000585, 'Lookalike', 'ATK', pg_temp.t0() - interval '1 minute');
-- Departed: on an alliance that is not ours.
select pg_temp.march(10, 'attack', 9397000000000905, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() - interval '1 minute');

select is(internal.detect_member_attacks('2026-12-04T12:00:00Z'), 0, 'off the kill day nothing is said');
select is((select count(*)::int from public.notification_outbox where event = 'member_attacked'), 0,
  'and nothing is queued');

select is(internal.detect_member_attacks(pg_temp.t0()), 2, 'on the kill day, two members are told about');

select is((select count(*)::int from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'), 1,
  'Victim gets one message for the whole wave');
select is((select title from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'),
  'Under attack — Victim', 'its title names them');
select is((select ping_user_id from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'),
  '397397397397397397', 'and it mentions their Discord');
select is((select body from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'),
  'Victim was attacked 3 times, last <t:'
    || extract(epoch from pg_temp.t0() - interval '30 seconds')::bigint || ':R>.' || chr(10)
    || 'Scouted 1 time.' || chr(10)
    || 'By: Raider [ENM] #585 ×2, Other [ENM] #585.' || chr(10)
    || 'Base: #580 X:426 Y:434',
  'the body counts the window only, at the base they have now, with who hit them');
select is((select vars from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'),
  jsonb_build_object(
    'name', 'Victim', 'coords', '#580 X:426 Y:434',
    'attacks', '3',
    'last_attack', '<t:' || extract(epoch from pg_temp.t0() - interval '30 seconds')::bigint || ':R>',
    'rallies', '0', 'rally_by', null, 'rally_at', null, 'scouts', '1',
    'attackers', 'Raider [ENM] #585 ×2, Other [ENM] #585'),
  'the same parts, apart, for a saved template; no rally, so none named (0412)');
select is((select channel from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'),
  't397', 'it goes to the alliance''s channel for it');
select is((select expires_at from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'),
  pg_temp.t0() + interval '10 minutes', '"being hit" expires ten minutes on');
select is((select anchor_at from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'),
  pg_temp.t0() - interval '30 seconds', 'anchored at the newest march it counts');
select is((select count(*)::int from internal.member_attack_notices
            where player_id = '00000000-0000-4000-8000-000000397b01'), 4,
  'the four marches it counted are noted, not the old one or the old base''s');

select is((select ping_user_id from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b02'),
  null, 'no Discord linked: no mention');
select is((select title from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b02'),
  'Under attack — NoDiscord', 'but the message still goes, naming them');

select is((select count(*)::int from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b03'), 0,
  'our own marches are not attacks, by roster or by alliance code');
select is((select count(*)::int from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b05'), 0,
  'a player on an alliance that is not ours is not announced');

select is(internal.detect_member_attacks(pg_temp.t0()), 0, 'running again says nothing twice');

-- -------------------------------------------------------- the throttle, t0+3
select pg_temp.march(11, 'attack', 9397000000000901, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() + interval '2 minutes');
select is(internal.detect_member_attacks(pg_temp.t0() + interval '3 minutes'), 0,
  'another attack within ten minutes waits');
select is((select count(*)::int from internal.member_attack_notices
            where snapshot_id = '00000000-0000-4000-8000-000000397011'), 0,
  'and is not noted, so the next message counts it');

-- ---------------------------------------------------- a rally does not wait, t0+4
select pg_temp.march(12, 'rally', 9397000000000901, 9200000004000585, 'Leader', 'ENM',
                     pg_temp.t0() + interval '4 minutes', pg_temp.t0() + interval '7 minutes');
select is(internal.detect_member_attacks(pg_temp.t0() + interval '4 minutes'), 1,
  'a rally is told at once, throttle or not');
select is((select title from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'
            order by anchor_at desc limit 1),
  'Rally incoming — Victim', 'its title says a rally is coming');
select ok((select body like 'Victim was attacked 1 time, last <t:'
                              || extract(epoch from pg_temp.t0() + interval '2 minutes')::bigint || ':R>.%'
             from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'
            order by anchor_at desc limit 1),
  'it counts the attack that was waiting');
select ok((select body like '%A rally on Victim by Leader [ENM] #585 sets off <t:'
                              || extract(epoch from pg_temp.t0() + interval '7 minutes')::bigint || ':R>.%'
             from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'
            order by anchor_at desc limit 1),
  'and when the rally sets off');
select ok((select body like '%By: Leader [ENM] #585, Raider [ENM] #585.%'
             from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'
            order by anchor_at desc limit 1),
  'the rally''s leader is among who hit them');

-- ------------------------------------------------------- ten minutes on, t0+15
select pg_temp.march(13, 'attack', 9397000000000901, 9200000002000585, 'Other', 'ENM', pg_temp.t0() + interval '14 minutes 45 seconds');
-- At 14:30 the throttle (last message at t0+4) is already open: only the clock
-- keeps march 13 out.
select is(internal.detect_member_attacks(pg_temp.t0() + interval '14 minutes 30 seconds'), 0,
  'a march captured after the clock is not counted yet');
select is(internal.detect_member_attacks(pg_temp.t0() + interval '15 minutes'), 1,
  'ten minutes after the last message, new attacks are told again');
select is((select body from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b01'
            order by anchor_at desc limit 1),
  'Victim was attacked 1 time, last <t:'
    || extract(epoch from pg_temp.t0() + interval '14 minutes 45 seconds')::bigint || ':R>.' || chr(10)
    || 'By: Other [ENM] #585.' || chr(10)
    || 'Base: #580 X:426 Y:434',
  'counting only what is new since');

-- ------------------------------------------------------ an old wave, t0+30
-- NoDiscord's last message was at t0; an attack six minutes old is in the
-- window but stale: a scout alone, too, says nothing.
select pg_temp.march(14, 'attack', 9397000000000902, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() + interval '24 minutes');
select pg_temp.march(15, 'scout', 9397000000000902, 9200000003000585, 'Peeker', 'ENM', pg_temp.t0() + interval '29 minutes');
select is(internal.detect_member_attacks(pg_temp.t0() + interval '30 minutes'), 0,
  'attacks over five minutes old and a lone scout say nothing');

-- ------------------------------------------------------------- switched off
update public.app_settings
   set value = '{"member_attacked": {"enabled": false, "channel": "t397"}}'
 where key = 'discord_notifications';
select pg_temp.march(16, 'attack', 9397000000000902, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() + interval '31 minutes');
select is(internal.detect_member_attacks(pg_temp.t0() + interval '31 minutes'), 0,
  'with the switch off nothing is said');

-- ------------------------------------------- a member with no account (0440)
-- NoDiscord has no account now, and an admin said who they are on Discord.
update public.app_settings
   set value = '{"member_attacked": {"enabled": true, "channel": "t397"}}'
 where key = 'discord_notifications';
delete from public.user_players where player_id = '00000000-0000-4000-8000-000000397b02';
insert into internal.discord_character_links (player_id, discord_user_id) values
  ('00000000-0000-4000-8000-000000397b02', '397397397397397302');
select pg_temp.march(17, 'attack', 9397000000000902, 9200000001000585, 'Raider', 'ENM', pg_temp.t0() + interval '49 minutes');
select internal.detect_member_attacks(pg_temp.t0() + interval '50 minutes');
select is((select ping_user_id from public.notification_outbox
            where event = 'member_attacked' and player_id = '00000000-0000-4000-8000-000000397b02'
              and anchor_at = pg_temp.t0() + interval '49 minutes'),
  '397397397397397302', 'a member with no account is mentioned by their character''s tag');

-- ------------------------------------------------------------- delivery
select ok('member_attacked' = any (internal.database_owned_events()),
  'the database delivers it, so dw-notify must skip it');

-- --------------------------------------------------------- who may read what
select ok(not has_table_privilege('anon', 'public.world_attack_marches', 'select')
          and not has_table_privilege('authenticated', 'public.world_attack_marches', 'select'),
  'nobody on the site holds select on the attack marches');
select ok(not has_function_privilege('anon', 'internal.detect_member_attacks(timestamptz)', 'execute')
          and not has_function_privilege('authenticated', 'internal.detect_member_attacks(timestamptz)', 'execute'),
  'nor may call the detector');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000397d01');
select throws_ok('select count(*) from public.world_attack_marches', '42501', null,
  'a signed-in member reading the attack marches is refused');
select throws_ok('select count(*) from internal.member_attack_notices', '42501', null,
  'and the notices');
reset role;

set local role anon;
select throws_ok('select count(*) from public.world_attack_marches', '42501', null,
  'signed out, refused too');
reset role;

-- The collector's sync writes as service_role (grants are point-in-time).
set local role service_role;
select lives_ok(
  $$ insert into public.world_attack_marches
       (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
        captured_at, collector_id, collected_from_server_id, server_id, kind, march_uuid,
        march_type, march_target, owner_game_uid, target_uuid)
     values ('00000000-0000-4000-8000-000000397999', gen_random_uuid(), 'push.world.march.new',
             't', 'attack397:service', now(), '00000000-0000-4000-8000-000000397c01', 580, 580,
             'scout', '999', 4, 17, 9200000003000585, 9397000000000903) $$,
  'the sync (service_role) can write a march');
select is((select count(*)::int from public.world_attack_marches
            where snapshot_id = '00000000-0000-4000-8000-000000397999'), 1,
  'and read it back');
reset role;

select * from finish();
rollback;
