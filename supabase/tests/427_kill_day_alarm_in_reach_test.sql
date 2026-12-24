-- 0427: a base the caller has a shield alarm on stays in the radar's answer.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000427d0' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'kill427-' || n || '@test.invalid'
from generate_series(1, 3) n;
insert into public.app_users (user_id, role, display_name)
values ('00000000-0000-4000-8000-000000427d01', 'member', 'M'),
       ('00000000-0000-4000-8000-000000427d02', 'viewer', 'V'),
       ('00000000-0000-4000-8000-000000427d03', 'member', 'N');
insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth)
select ('00000000-0000-4000-8000-000000427d0' || n)::uuid,
       'https://web.push.apple.com/427-' || n, 'k', 'a'
from generate_series(1, 3) n;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000427c01', 'kill-427');
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values ('00000000-0000-4000-8000-000000427a02', 566, 'ext-427-theirs', 'Theirs', 'THR');

delete from public.duel_matchups;
insert into public.duel_matchups
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_code,
   opponent_server_id, opponent_external_id, opponent_code, fight_starts_at, fight_ends_at)
values (gen_random_uuid(), gen_random_uuid(), 'hero.event.info.get', 't', 'kill427:580',
        now() - interval '2 days', '00000000-0000-4000-8000-000000427c01', 580, 580, 'us580',
        'OUR', 566, 'them566', 'THR', now() + interval '2 days', now() + interval '3 days');

create function pg_temp.city(n int, p_at interval, p_shield interval)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code, alliance_id, shield_end_at)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill427:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000427c01', 580, 566, 566, 9427000000000566 + n * 1000,
          9001, 100 + n, 100, 'Base' || n, 25, true, 'THR', '00000000-0000-4000-8000-000000427a02', now() + p_shield);
$$;
create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000427d0' || n)::text, true);
$$;
create function pg_temp.uid(n int) returns text language sql immutable as $$
  select (9427000000000566 + n * 1000)::text $$;
create function pg_temp.listed(n int) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(public.kill_day_radar(566)) b
                  where b ->> 0 = pg_temp.uid(n)) $$;

select pg_temp.city(4, interval '-1 minute', interval '1 hour');
select pg_temp.city(5, interval '-1 minute', interval '1 hour');
set local role authenticated;
select pg_temp.act_as(1);
select is(public.set_kill_day_alarm(pg_temp.uid(5), true), 'on', 'an alarm is set');
reset role;
-- Its base leaves its alliance, and so the list.
update public.world_city_newest set alliance_code = null, in_alliance = false
 where game_uid = pg_temp.uid(5)::bigint;

set local role authenticated;
select ok(pg_temp.listed(5), 'its row stays for who set the alarm');
select pg_temp.act_as(3);
select ok(not pg_temp.listed(5), 'but not for another member');
select ok(pg_temp.listed(4), 'who sees the rest');
select pg_temp.act_as(2);
select ok(not pg_temp.listed(4), 'a viewer sees none');
select pg_temp.act_as(1);
select public.set_kill_day_alarm(pg_temp.uid(5), false);
select ok(not pg_temp.listed(5), 'cleared, it leaves');
reset role;

select * from finish();
rollback;
