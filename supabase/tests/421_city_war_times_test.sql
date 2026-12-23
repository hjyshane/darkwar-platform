-- 0421: a declaration of war on a city lands on the declarer's board when that is
-- us, and on nobody's when it is not, whoever was logged in.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000421001', 'city-war-test');
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-000000421a01', 580, 'ext-city-ours', 'OursCity', true),
  ('00000000-0000-4000-8000-000000421a02', 579, 'ext-city-rival', 'RivalCity', false);
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000421b01', 580, 9310000000421580, 'Ours');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, kills)
values (gen_random_uuid(), 'al.rank', 't', 'city-roster', now() - interval '1 day',
        '00000000-0000-4000-8000-000000421001', 580,
        '00000000-0000-4000-8000-000000421a01', 580,
        '00000000-0000-4000-8000-000000421b01', 9310000000421580, 'Ours', 3, 30, 1, 1);
-- The client's own table (0343): city 84 is in it, city 8 is not.
delete from public.game_datatables where name = 'worldcity';
insert into public.game_datatables (name, client_version, columns, row_count, chunk_count, byte_size)
values ('worldcity', 't', '["id", "level", "location", "name"]', 1, 1, 1);
insert into public.game_datatable_rows (table_name, chunk, rows)
values ('worldcity', 0, '{"84": {"id": 84, "level": 1, "location": [501, 946], "name": 302300}}');
-- Our account logged in just before every response below.
insert into public.account_state_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, player_id, game_uid)
values (gen_random_uuid(), 'init', 't', 'city-login', now() - interval '1 minute',
        '00000000-0000-4000-8000-000000421001', 580, 580,
        '00000000-0000-4000-8000-000000421b01', 9310000000421580);

create function pg_temp.declare_war(
  p_key text, p_by text, p_city int, p_start timestamptz, p_at timestamptz default now())
returns void language sql as $$
  insert into public.alliance_event_times
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, event_key, slot, starts_at, ends_at,
     alliance_external_id, raw)
  values (gen_random_uuid(), 'alliance.declare.war.get', 't', p_key, p_at,
          '00000000-0000-4000-8000-000000421001', 580, 'city_war', p_city,
          p_start, p_start + interval '12 hours', p_by, '{}'::jsonb);
$$;
create function pg_temp.d(n int, hh int default 14) returns timestamptz language sql as $$
  select (((now() at time zone 'UTC')::date + n) + make_interval(hours => hh)) at time zone 'UTC';
$$;
create function pg_temp.kept(p_key text, p_alliance uuid) returns int language sql as $$
  select count(*)::int from public.alliance_event_times
   where idempotency_key = p_key and alliance_id is not distinct from p_alliance;
$$;

select pg_temp.declare_war('c:rival', 'ext-city-rival', 86, pg_temp.d(1));
select pg_temp.declare_war('c:stranger', 'ext-city-nobody', 9, pg_temp.d(1));
select is(pg_temp.kept('c:rival', '00000000-0000-4000-8000-000000421a02'), 1,
  'a rival''s declaration is kept under the rival, not the account that was logged in');
select is(pg_temp.kept('c:stranger', null), 1,
  'one by an alliance we do not know is kept, unplaced');
select is((select count(*)::int from public.alliances where external_id = 'ext-city-nobody'), 0,
  'and no alliance is made for it');
select is((select count(*)::int from public.schedule_events where source_key like 'city_war:%'), 0,
  'neither is on any board');
select is((select count(*)::int from public.schedule_categories where category = 'game_city_war'), 0,
  'and no board is made for them');

select pg_temp.declare_war('c:ours', 'ext-city-ours', 84, pg_temp.d(1));
select results_eq(
  $$ select alliance_id, title, category, starts_at, ends_at, source
       from public.schedule_events where source_key like 'city_war:%' $$,
  $$ values ('00000000-0000-4000-8000-000000421a01'::uuid, 'City attack: Lv 1 (501, 946)'::text,
             'game_city_war'::text, pg_temp.d(1), pg_temp.d(2, 2), 'captured'::text) $$,
  'our declaration is one entry, at the hour the attack opens, with the city''s level and place');
select is((select label from public.schedule_categories
            where category = 'game_city_war'
              and alliance_id = '00000000-0000-4000-8000-000000421a01'), 'City attack',
  'on a board of its own');

-- City 8 shares a prefix with 84.
select pg_temp.declare_war('c:ours:8', 'ext-city-ours', 8, pg_temp.d(1));
select is((select count(*)::int from public.schedule_events where source_key like 'city_war:%'), 2,
  'war on a second city is a second entry, even at the same hour');

select is((select title from public.schedule_events where source_key like 'city_war:8:%'),
  'City attack', 'a city the client''s table does not have goes up without them');

create temp table before as
  select schedule_event_id from public.schedule_events where source_key like 'city_war:84:%';
select pg_temp.declare_war('c:ours:again', 'ext-city-ours', 84, pg_temp.d(3), now() + interval '1 hour');
select results_eq(
  $$ select schedule_event_id, starts_at from public.schedule_events
      where source_key like 'city_war:84:%' $$,
  $$ select schedule_event_id, pg_temp.d(3) from before $$,
  'the same city declared on again moves its own entry');
select is((select starts_at from public.schedule_events where source_key like 'city_war:8:%'),
  pg_temp.d(1), 'and leaves the other city''s alone');

select pg_temp.declare_war('c:ours:late', 'ext-city-ours', 84, pg_temp.d(2), now() + interval '30 minutes');
select results_eq(
  $$ select starts_at from public.schedule_events where source_key like 'city_war:84:%' $$,
  $$ values (pg_temp.d(3)) $$,
  'an older reading synced late does not move it back');

-- The rival turns out to be ours: its open declaration goes up, a finished one
-- does not. So does one read before the alliance was known.
select pg_temp.declare_war('c:rival:past', 'ext-city-rival', 85, pg_temp.d(-3));
update public.alliances set is_own = true
 where alliance_id = '00000000-0000-4000-8000-000000421a02';
select results_eq(
  $$ select source_key like 'city_war:86:%', starts_at from public.schedule_events
      where alliance_id = '00000000-0000-4000-8000-000000421a02' $$,
  $$ values (true, pg_temp.d(1)) $$,
  'an alliance that becomes ours gets the declarations it still has open');
insert into public.alliances (alliance_id, server_id, external_id, current_name)
values ('00000000-0000-4000-8000-000000421a03', 580, 'ext-city-nobody', 'LateCity');
update public.alliances set is_own = true
 where alliance_id = '00000000-0000-4000-8000-000000421a03';
select is((select count(*)::int from public.schedule_events
            where alliance_id = '00000000-0000-4000-8000-000000421a03'
              and source_key like 'city_war:9:%'), 1,
  'also when it was not known at all when the declaration was read');
select is((select count(*)::int from public.schedule_events
            where alliance_id = '00000000-0000-4000-8000-000000421a01'
              and source_key like 'city_war:%'), 2,
  'and nobody else''s entries change');

select throws_ok(
  $$ insert into public.alliance_event_times
       (observation_id, source_command, parser_version, idempotency_key, captured_at,
        collector_id, collected_from_server_id, event_key, slot, starts_at)
     values (gen_random_uuid(), 'x', 't', 'c:bad', now(),
             '00000000-0000-4000-8000-000000421001', 580, 'picnic', 1, now()) $$,
  '23514', null, 'an event nobody defined is still refused');
select ok(not has_function_privilege('authenticated', 'internal.event_time_alliance()', 'execute')
      and not has_function_privilege('authenticated', 'internal.apply_alliance_event_time()', 'execute')
      and not has_function_privilege('authenticated', 'internal.place_own_city_wars()', 'execute'),
  'no trigger function can be called by a member');

set local role anon;
select throws_ok('select 1 from public.alliance_event_times', '42501', null,
  'signed out, nobody reads who declared on what');
reset role;

select * from finish();
rollback;
