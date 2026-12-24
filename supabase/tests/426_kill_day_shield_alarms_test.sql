-- 0426: an alarm for the end of one enemy base's shield: ten minutes before and at the
-- end, on any day, moving with a longer shield, once.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000426d0' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'kill426-' || n || '@test.invalid'
from generate_series(1, 3) n;
insert into public.app_users (user_id, role, display_name)
values ('00000000-0000-4000-8000-000000426d01', 'member', 'M'),
       ('00000000-0000-4000-8000-000000426d02', 'viewer', 'V'),
       ('00000000-0000-4000-8000-000000426d03', 'member', 'N');
insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth)
select ('00000000-0000-4000-8000-000000426d0' || n)::uuid,
       'https://web.push.apple.com/426-' || n, 'k', 'a'
from generate_series(1, 3) n;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000426c01', 'kill-426');
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values ('00000000-0000-4000-8000-000000426a02', 566, 'ext-426-theirs', 'Theirs', 'THR');

delete from public.duel_matchups;
insert into public.duel_matchups
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_code,
   opponent_server_id, opponent_external_id, opponent_code, fight_starts_at, fight_ends_at)
values (gen_random_uuid(), gen_random_uuid(), 'hero.event.info.get', 't', 'kill426:580',
        now() - interval '2 days', '00000000-0000-4000-8000-000000426c01', 580, 580, 'us580',
        'OUR', 566, 'them566', 'THR', now() + interval '2 days', now() + interval '3 days');

create function pg_temp.city(n int, p_at interval, p_shield interval)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code, alliance_id, shield_end_at)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill426:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000426c01', 580, 566, 566, 9426000000000566 + n * 1000,
          9001, 100 + n, 100, 'Base' || n, 25, true, 'THR', '00000000-0000-4000-8000-000000426a02', now() + p_shield);
$$;
create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000426d0' || n)::text, true);
$$;
create function pg_temp.uid(n int) returns text language sql immutable as $$
  select (9426000000000566 + n * 1000)::text $$;
create function pg_temp.sent() returns text language sql as $$
  select coalesce(string_agg(split_part(m.idempotency_key, ':', 1) || ' ' || (m.data ->> 'name')
                             || ' ' || (m.data ->> 'by'), ', '
                             order by m.message_id), '')
    from internal.push_messages m where m.kind like 'enemy%'
$$;

select pg_temp.city(1, interval '-1 minute', interval '3 hours');
select pg_temp.city(2, interval '-1 minute', null);
select pg_temp.city(3, interval '-1 minute', interval '-5 minutes');
select pg_temp.city(4, interval '-1 minute', interval '3 days 1 hour');
select pg_temp.city(5, interval '-1 minute', interval '1 hour');

select pg_temp.act_as(1);
set local role authenticated;
select is(public.set_kill_day_alarm(pg_temp.uid(1), true), 'on', 'set on a base with a shield');
select is(public.set_kill_day_alarm(pg_temp.uid(1), true), 'on', 'twice is once');
select is(public.set_kill_day_alarm(pg_temp.uid(2), true), 'no_shield', 'not on one without');
select is(public.set_kill_day_alarm(pg_temp.uid(3), true), 'no_shield', 'nor one that ran out');
select is(public.set_kill_day_alarm(pg_temp.uid(9), true), 'not_there', 'nor one never seen');
select is(public.set_kill_day_alarm(pg_temp.uid(4), true), 'after',
  'nor one whose shield outlasts the kill day');
select is(public.kill_day_alarms(), jsonb_build_array(pg_temp.uid(1)), 'the page reads it back');
select pg_temp.act_as(3);
select is(public.kill_day_alarms(), '[]'::jsonb, 'another member sees only their own');
reset role;

select is(internal.detect_kill_day_alarms(now() + interval '2 hours 45 min'), 0, 'too early');
select is(internal.detect_kill_day_alarms(now() + interval '2 hours 52 min'), 1, 'ten minutes before');
select is(internal.detect_kill_day_alarms(now() + interval '2 hours 53 min'), 0, 'once');

-- A tile without the field, then a longer shield: the alarm moves along.
select pg_temp.city(1, interval '-30 seconds', null);
select is(internal.detect_kill_day_alarms(now()), 0, 'one sighting without the field says nothing');
select pg_temp.city(1, interval '-10 seconds', interval '8 hours');
select is(internal.detect_kill_day_alarms(now() + interval '3 hours 1 min'), 0,
  'a longer shield seen since: not ended');
select is(internal.detect_kill_day_alarms(now() + interval '7 hours 55 min'), 1,
  'told anew before the new end');
select is(internal.detect_kill_day_alarms(now() + interval '8 hours'), 1, 'and at the end');
select is(internal.detect_kill_day_alarms(now() + interval '8 hours 1 min'), 0, 'then it is over');
select is(pg_temp.sent(),
  'enemy_ending [THR] Base1 #566 X:101 Y:100, enemy_ending [THR] Base1 #566 X:101 Y:100, '
  'enemy_ended [THR] Base1 #566 X:101 Y:100', 'what was sent');
select is((select count(*)::int from internal.kill_day_shield_alarms), 0, 'the alarm is gone');

-- Lost early: one sighting without the field is no proof, the second is.
set local role authenticated;
select pg_temp.act_as(1);
select is(public.set_kill_day_alarm(pg_temp.uid(1), true), 'on', 'set again');
reset role;
select pg_temp.city(1, interval '-8 seconds', null);
select is(internal.detect_kill_day_alarms(now()), 0, 'seen once without it: nothing yet');
select pg_temp.city(1, interval '-7 seconds', null);
select is(internal.detect_kill_day_alarms(now()), 1, 'twice: lost');
select matches(pg_temp.sent(), 'enemy_down \[THR\] Base1 #566 X:101 Y:100$', 'as seen without it');

-- Set, then the shield is made to outlast the kill day; and one set knowing it does.
set local role authenticated;
select public.set_kill_day_alarm(pg_temp.uid(5), true);
select is(public.set_kill_day_alarm(pg_temp.uid(4), true, true), 'on',
  'the member wants to hear if it is lost early');
reset role;
select pg_temp.city(5, interval '-5 seconds', interval '4 days');
select is(internal.detect_kill_day_alarms(now() + interval '3 days 55 min'), 0,
  'the end of a shield that outlasts the kill day is not told');
select pg_temp.city(4, interval '-4 seconds', interval '-1 hour');
select is(internal.detect_kill_day_alarms(now()), 1, 'but its loss is');
select matches(pg_temp.sent(), 'enemy_down \[THR\] Base4 #566 X:104 Y:100$', 'that base');
select is((select string_agg(game_uid::text, ' ') from internal.kill_day_shield_alarms),
  pg_temp.uid(5), 'only the other is still set');

-- ----------------------------------------------------------------- who may

set local role authenticated;
select pg_temp.act_as(2);
select throws_ok(format('select public.set_kill_day_alarm(%L, true)', pg_temp.uid(1)), '42501', null,
  'a viewer sets none');
reset role;
set local role anon;
select throws_ok('select public.kill_day_alarms()', '42501', null, 'anon reads none');
select throws_ok('select * from internal.kill_day_shield_alarms', '42501', null, 'nor the table');
reset role;

select * from finish();
rollback;
