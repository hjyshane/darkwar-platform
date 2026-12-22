-- 0418: web push. A member with a device on - and no Discord, and no
-- Discord channel set up at all - is told about a hit or a rally on any day, a shield ending
-- in the kill day and a shield down; nobody else is. The queue is claimed only
-- with the secret, retried, settled, and a dead device forgotten. Nothing here
-- is readable or callable by those it is not for.
begin;
create extension if not exists pgtap with schema extensions;

select plan(55);

-- ---------------------------------------------------------------- set-up

update public.alliances set is_own = false where is_own;
delete from public.app_settings where key in ('own_alliance', 'discord_notifications');
insert into public.alliances
  (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000418a01', 580, 'ext-push-ours', 'PushOurs', 'PSH', true, 9),
  ('00000000-0000-4000-8000-000000418a02', 580, 'ext-push-them', 'PushThem', 'PTH', false, 1);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000418a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000418b01', 580, 9418000000000001, 'Hit'),
  ('00000000-0000-4000-8000-000000418b02', 580, 9418000000000002, 'NoDevice'),
  ('00000000-0000-4000-8000-000000418b03', 580, 9418000000000003, 'Gone'),
  ('00000000-0000-4000-8000-000000418b04', 580, 9418000000000004, 'Shield');

insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000418c01', 'web push probe');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000418c02', 'al.rank', 'test',
       'test:418:roster:' || p.game_uid, '2026-12-04T10:00:00Z',
       '00000000-0000-4000-8000-000000418c01', 580,
       case when p.current_name = 'Gone' then '00000000-0000-4000-8000-000000418a02'::uuid
            else '00000000-0000-4000-8000-000000418a01' end,
       580, p.player_id, p.game_uid, p.current_name, 1, 30, 10, false
from public.players p
where p.player_id::text like '00000000-0000-4000-8000-000000418b%';

insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000418d01'::uuid, 'push-u1@test.invalid'),
    ('00000000-0000-4000-8000-000000418d02', 'push-u2@test.invalid')
  ) as v(id, email);
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000418d01', 'member', 'U1'),
  ('00000000-0000-4000-8000-000000418d02', 'member', 'U2');
insert into public.user_players (player_id, user_id)
select p.player_id,
       case when p.current_name = 'NoDevice' then '00000000-0000-4000-8000-000000418d02'::uuid
            else '00000000-0000-4000-8000-000000418d01' end
from public.players p
where p.player_id::text like '00000000-0000-4000-8000-000000418b%';

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;
-- Saturday 2026-12-05, half an hour into the kill day.
create function pg_temp.t0() returns timestamptz language sql immutable as $$
  select '2026-12-05T02:30:00Z'::timestamptz
$$;
create function pg_temp.seen(p_uid bigint, p_at timestamptz, p_end timestamptz)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid,
     point_id, x, y, name, hq_level, shield_end_at, raw)
  values (gen_random_uuid(), 'world.get.new', 't',
          'push418:' || p_uid || ':' || extract(epoch from p_at), p_at,
          '00000000-0000-4000-8000-000000418c01', 580, 580, p_uid,
          434426, 426, 434, 'base', 30, p_end,
          jsonb_build_object('100', p_uid));
$$;
create function pg_temp.march(p_n int, p_kind text, p_at timestamptz, p_city bigint,
                              p_ends timestamptz default null,
                              p_owner bigint default 9200000000000585, p_code text default 'WKD')
returns void language sql as $$
  insert into public.world_attack_marches
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, kind, march_uuid,
     march_type, march_target, march_status, owner_game_uid, owner_name,
     owner_alliance_code, owner_server_id, target_uuid, ends_at)
  values (('00000000-0000-4000-8000-000000418' || lpad(p_n::text, 3, '0'))::uuid,
          gen_random_uuid(), 'push.world.march.new', 't', 'push418:march:' || p_n,
          p_at, '00000000-0000-4000-8000-000000418c01', 580, 580, p_kind, p_n::text,
          case p_kind when 'attack' then 0 when 'scout' then 4 else 1 end,
          case p_kind when 'attack' then 11 when 'scout' then 17 else 12 end,
          1, p_owner, 'Lead*er', p_code, 585, p_city, p_ends);
$$;
create function pg_temp.said(p_name text, p_kind text) returns bigint language sql as $$
  select count(*) from internal.push_messages m
    join public.players p on p.player_id = m.player_id
   where p.current_name = p_name and m.kind = p_kind
$$;

-- ---------------------------------------------------------- the subscription

create function pg_temp.key() returns text language sql as $$ select 'B' || repeat('a', 86) $$;
create function pg_temp.auth() returns text language sql as $$ select repeat('b', 22) $$;

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000418d01');
select is(public.my_push_status('https://fcm.googleapis.com/fcm/send/one') ->> 'on', 'false',
  'a browser starts off');
select is(public.send_push_test('https://fcm.googleapis.com/fcm/send/one'), 'not_on',
  'and cannot be tested');
select lives_ok($$ select public.save_push_subscription(
  'https://fcm.googleapis.com/fcm/send/one', pg_temp.key(), pg_temp.auth()) $$,
  'a member turns on Chrome''s push service');
select lives_ok($$ select public.save_push_subscription(
  'https://web.push.apple.com/QOne', pg_temp.key(), pg_temp.auth()) $$, 'and Apple''s');
select is(public.my_push_status('https://fcm.googleapis.com/fcm/send/one') ->> 'on', 'true',
  'and it reads as on');
select is(jsonb_array_length(public.my_push_status(null) -> 'characters'), 3,
  'the status names the caller''s characters');
select is((select c ->> 'on_roster' from jsonb_array_elements(
             public.my_push_status(null) -> 'characters') c where c ->> 'name' = 'Gone'), 'false',
  'and says which is on no roster of ours');

select throws_ok(format('select public.save_push_subscription(%L, pg_temp.key(), pg_temp.auth())', u),
  '22023', null, 'refused: ' || u)
from unnest(array[
  'https://evil.example/push',
  'http://fcm.googleapis.com/fcm/send/x',
  'https://fcm.googleapis.com.evil.example/x',
  'https://fcm.googleapis.com@evil.example/x',
  'https://evil.example/https://fcm.googleapis.com/x',
  'https://xpush.apple.com/x']) u;
select throws_ok($$ select public.save_push_subscription(
  'https://web.push.apple.com/x', 'short', pg_temp.auth()) $$, '22023', null, 'a bad key is refused');

select throws_ok('select * from internal.push_subscriptions', '42501', null,
  'a member cannot read the devices');
select throws_ok('select * from internal.push_config', '42501', null, 'nor the signing key');
select throws_ok('select * from public.push_setup()', '42501', null, 'nor ask for it');
select throws_ok($$ select * from public.push_claim('x') $$, '42501', null, 'nor take the queue');
select throws_ok($$ select public.push_settle('[]') $$, '42501', null, 'nor settle it');
reset role;

set local role anon;
select throws_ok($$ select public.save_push_subscription(
  'https://web.push.apple.com/x', 'k', 'a') $$, '42501', null, 'signed out: cannot turn on');
select throws_ok($$ select public.my_push_status() $$, '42501', null, 'nor read a status');
select throws_ok($$ select * from public.push_setup() $$, '42501', null, 'nor the key');
reset role;

-- ------------------------------------------------------------------ attacks

select pg_temp.seen(9418000000000001, pg_temp.t0() - interval '1 day', null);
select pg_temp.seen(9418000000000002, pg_temp.t0() - interval '1 day', null);
select pg_temp.seen(9418000000000003, pg_temp.t0() - interval '1 day', null);
select pg_temp.march(1, 'attack', pg_temp.t0() - interval '2 minutes', 9418000000000001);
select pg_temp.march(2, 'attack', pg_temp.t0() - interval '1 minute', 9418000000000001);
select pg_temp.march(3, 'attack', pg_temp.t0() - interval '1 minute', 9418000000000002);
select pg_temp.march(4, 'attack', pg_temp.t0() - interval '1 minute', 9418000000000003);

select is(internal.detect_push_attacks(pg_temp.t0()), 1, 'one message is written');
select is(pg_temp.said('Hit', 'attack'), 1::bigint, 'for the member who has a device');
select is((select m.data ->> 'count' from internal.push_messages m where m.kind = 'attack'), '2',
  'with how many hits');
select is((select m.data ->> 'by' from internal.push_messages m where m.kind = 'attack'),
  'Lead*er [WKD] #585', 'and who, unescaped');
select is(pg_temp.said('NoDevice', 'attack') + pg_temp.said('Gone', 'attack'), 0::bigint,
  'not for one without a device, nor one who left the alliance');
select is((select count(*) from internal.push_deliveries), 2::bigint, 'it goes to both devices');

select pg_temp.march(5, 'attack', pg_temp.t0() + interval '3 minutes', 9418000000000001);
select is(internal.detect_push_attacks(pg_temp.t0() + interval '4 minutes'), 0,
  'more hits inside ten minutes wait');
select pg_temp.march(6, 'rally', pg_temp.t0() + interval '4 minutes', 9418000000000001,
                     pg_temp.t0() + interval '7 minutes');
select is(internal.detect_push_attacks(pg_temp.t0() + interval '5 minutes'), 1,
  'a rally does not wait');
select is((select m.expires_at from internal.push_messages m where m.kind = 'rally'),
  pg_temp.t0() + interval '7 minutes', 'and is not delivered once it has set off');
select pg_temp.march(7, 'rally', pg_temp.t0() + interval '5 minutes', 9418000000000001,
                     pg_temp.t0() + interval '6 minutes');
select pg_temp.march(8, 'scout', pg_temp.t0() + interval '20 minutes', 9418000000000001);
select pg_temp.march(9, 'attack', pg_temp.t0() + interval '20 minutes', 9418000000000001,
                     null, 9418000000000002, 'PSH');
select is(internal.detect_push_attacks(pg_temp.t0() + interval '20 minutes'), 0,
  'a rally already gone, a scout and our own member''s march say nothing');

select pg_temp.march(10, 'attack', '2026-12-08T12:00:00Z', 9418000000000001);
select is(internal.detect_push_attacks('2026-12-08T12:01:00Z'), 1, 'a Tuesday attack is told too');

-- ------------------------------------------------------------------ shields

-- Ends ten minutes into the kill day: the hour's warning is due on "Friday".
select pg_temp.seen(9418000000000004, '2026-12-05T00:00:00Z', '2026-12-05T02:10:00Z');
select is(internal.detect_push_shield_ending('2026-12-05T01:11:00Z'), 1,
  'a shield ending in the kill day is warned of before it starts');
select is(internal.detect_push_shield_ending('2026-12-05T01:12:00Z'), 0, 'once');
select is(internal.detect_push_shield_ending('2026-12-05T02:01:00Z'), 1, 'and at ten minutes');
select pg_temp.seen(9418000000000004, '2026-12-06T01:00:00Z', '2026-12-06T02:20:00Z');
select is(internal.detect_push_shield_ending('2026-12-06T01:21:00Z'), 0,
  'not a shield that outlasts the kill day');

-- Shielded, then seen open twice.
select pg_temp.seen(9418000000000001, pg_temp.t0() + interval '60 minutes', pg_temp.t0() + interval '2 days');
select is(internal.detect_push_shield_down(pg_temp.t0() + interval '61 minutes'), 0, 'shield up: quiet');
select pg_temp.seen(9418000000000001, pg_temp.t0() + interval '70 minutes', null);
select is(internal.detect_push_shield_down(pg_temp.t0() + interval '71 minutes'), 0,
  'one open sighting is not enough');
select pg_temp.seen(9418000000000001, pg_temp.t0() + interval '72 minutes', null);
select is(internal.detect_push_shield_down(pg_temp.t0() + interval '73 minutes'), 1, 'two are');
select is(internal.detect_push_shield_down(pg_temp.t0() + interval '74 minutes'), 0, 'once per shield');
select is((select count(*) from public.notification_outbox o where o.player_id::text
             like '00000000-0000-4000-8000-000000418b%'), 0::bigint,
  'nothing of this went to Discord');

-- ----------------------------------------------------------------- delivery

-- From here only the test message is alive: the rest expired in 2026-12.
update internal.push_messages m set expires_at = now() - interval '1 hour' where m.kind <> 'test';
set local role service_role;
select is((select count(*) from public.push_setup()), 0::bigint, 'no key before the first call');
select is((select s.vapid_public from public.push_setup('pub1', '{"d": "1"}', 'https://f.invalid/push') s),
  'pub1', 'the first call leaves its key');
select is((select s.vapid_public from public.push_setup('pub2', '{"d": "2"}', 'https://g.invalid/push') s),
  'pub1', 'a second reads the first''s');
reset role;

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000418d01');
select is(public.send_push_test('https://fcm.googleapis.com/fcm/send/one'), 'queued', 'a test is queued');
select is(public.send_push_test('https://fcm.googleapis.com/fcm/send/one'), 'too_soon', 'once a minute');
reset role;

select is((select count(*) from public.push_claim('wrong')), 0::bigint, 'a wrong secret takes nothing');
create temp table claimed as
  select * from public.push_claim((select c.tick_secret from internal.push_config c));
select is((select string_agg(c.endpoint || ' ' || (c.payload ->> 'kind'), ',') from claimed c),
  'https://fcm.googleapis.com/fcm/send/one test', 'the right one takes the test, for that device only');
select is((select count(*) from public.push_claim((select c.tick_secret from internal.push_config c))),
  0::bigint, 'and a second call in the same moment takes nothing');
select public.push_settle((select jsonb_agg(jsonb_build_object(
  'message_id', c.message_id, 'subscription_id', c.subscription_id, 'status', 500)) from claimed c));
select is((select d.last_error from internal.push_deliveries d join claimed c using (message_id, subscription_id)),
  'HTTP 500', 'a failure is written down');
update internal.push_deliveries d set claimed_at = now() - interval '1 minute' where d.sent_at is null;
select is((select count(*) from public.push_claim((select c.tick_secret from internal.push_config c))),
  1::bigint, 'and tried again a minute later');
select public.push_settle((select jsonb_agg(jsonb_build_object(
  'message_id', c.message_id, 'subscription_id', c.subscription_id, 'status', 410)) from claimed c));
select is((select count(*) from internal.push_subscriptions s
            where s.user_id = '00000000-0000-4000-8000-000000418d01'), 1::bigint,
  'a device its push service calls gone is forgotten');

-- The same browser, another account.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000418d02');
select public.delete_push_subscription('https://web.push.apple.com/QOne');
reset role;
select is((select count(*) from internal.push_subscriptions s
            where s.endpoint = 'https://web.push.apple.com/QOne'), 1::bigint,
  'one member cannot turn off another''s device');
set local role authenticated;
select public.save_push_subscription('https://web.push.apple.com/QOne', pg_temp.key(), pg_temp.auth());
reset role;
select is((select s.user_id from internal.push_subscriptions s
            where s.endpoint = 'https://web.push.apple.com/QOne'),
  '00000000-0000-4000-8000-000000418d02'::uuid, 'a browser follows the account that turned it on last');

select * from finish();
rollback;
