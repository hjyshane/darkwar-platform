-- 0443: rally marches, walks and missions age out, and what the screens read stays.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

delete from internal.retention_state;
insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-0000000c0443', 'march rule test', 'offline', 'test');
delete from public.alliance_march_snapshots;
delete from public.player_march_speeds;
delete from public.dispatch_mission_snapshots;

create function pg_temp.march(p_key text, p_uid bigint, p_at timestamptz) returns void language sql as $$
  insert into public.alliance_march_snapshots
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid, rally_uuid, march_uuid, is_leader)
  values (gen_random_uuid(), gen_random_uuid(), 'test', 't', 'test:443:' || p_key, p_at,
          '00000000-0000-4000-8000-0000000c0443', 580, 580, p_uid, p_key, p_key, false);
$$;
create function pg_temp.kept(p_like text) returns bigint language sql as $$
  select (select count(*) from public.alliance_march_snapshots where idempotency_key like 'test:443:' || p_like)
       + (select count(*) from public.player_march_speeds where idempotency_key like 'test:443:' || p_like)
       + (select count(*) from public.dispatch_mission_snapshots where idempotency_key like 'test:443:' || p_like);
$$;

-- Player 1 has twenty from today. Three readings in one hour, 2 and 10 days ago; at
-- 10 days one more in the hour after, and another player's in the same hour. Player 4
-- joined five rallies in one hour 10 days ago and none since.
select pg_temp.march('today:' || g, 1, now() - make_interval(secs => g)) from generate_series(1, 20) g;
select pg_temp.march('quiet:' || g, 4, date_trunc('hour', now() - interval '10 days', 'UTC') + make_interval(mins => g))
  from generate_series(1, 5) g;
select pg_temp.march('new:' || m, 1, date_trunc('hour', now() - interval '2 days', 'UTC') + make_interval(mins => m))
  from unnest(array[5, 30, 55]) m;
select pg_temp.march('mid:' || m, 1, date_trunc('hour', now() - interval '10 days', 'UTC') + make_interval(mins => m))
  from unnest(array[5, 30, 55, 65]) m;
select pg_temp.march('other', 2, date_trunc('hour', now() - interval '10 days', 'UTC') + interval '1 minute');
-- Player 3 stopped 40 days ago after 25 readings; player 1 has 25 as old and marches on.
select pg_temp.march('left:' || lpad(g::text, 2, '0'), 3, now() - interval '40 days' - make_interval(mins => g))
  from generate_series(1, 25) g;
select pg_temp.march('old:' || g, 1, now() - interval '40 days' - make_interval(mins => g))
  from generate_series(1, 25) g;

-- Walks: player 1 has 105 of their own from 9 days ago and 10 from today, and has joined
-- sixty rallies since those 105; player 2 has three old ones.
insert into public.player_march_speeds
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, game_uid, march_uuid, march_type, march_status, speed)
select gen_random_uuid(), gen_random_uuid(), 'test', 't', 'test:443:' || k, at,
       '00000000-0000-4000-8000-0000000c0443', 580, 580, u, k, case when k like 'walk:join:%' then 1 else 0 end, 1, 1
  from (select 'walk:old:' || g as k, 1 as u, now() - interval '9 days' - make_interval(mins => g) as at
          from generate_series(1, 105) g
        union all select 'walk:new:' || g, 1, now() - make_interval(mins => g) from generate_series(1, 10) g
        union all select 'walk:join:' || g, 1, now() - interval '8 days' - make_interval(mins => g)
          from generate_series(1, 60) g
        union all select 'walk:few:' || g, 2, now() - interval '60 days' - make_interval(mins => g)
          from generate_series(1, 3) g) w;

insert into public.dispatch_mission_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at, collector_id,
   collected_from_server_id, server_id, point_id, x, y, mission_id, mission_uuid, started_at, ends_at)
select gen_random_uuid(), 'test', 't', 'test:443:mission:' || d, now() - make_interval(days => d),
       '00000000-0000-4000-8000-0000000c0443', 580, 580, 1, 1, 1, 1, 'm' || d, now(), now()
  from unnest(array[1, 13, 15]) d;

create temp table counted as select * from public.retention_purge();
create temp table was as
select 'alliance_march_snapshots' as relation, count(*) as n from public.alliance_march_snapshots
union all select 'player_march_speeds', count(*) from public.player_march_speeds
union all select 'dispatch_mission_snapshots', count(*) from public.dispatch_mission_snapshots;

select internal.retention_tick();

select is(pg_temp.kept('new:%'), 3::bigint, 'a week of marches stays whole');
select set_eq(
  $$ select idempotency_key from public.alliance_march_snapshots where idempotency_key like 'test:443:mid:%' $$,
  array['test:443:mid:55', 'test:443:mid:65'], 'then the newest of each clock hour');
select is(pg_temp.kept('other'), 1::bigint, 'each player for themselves');
select is(pg_temp.kept('left:%'), 20::bigint, 'somebody who stopped keeps twenty');
select is((select max(idempotency_key) from public.alliance_march_snapshots where idempotency_key like 'test:443:left:%'),
  'test:443:left:20', 'the newest twenty');
select is(pg_temp.kept('old:%'), 0::bigint, 'newer marches count towards the twenty');
select is(pg_temp.kept('quiet:%'), 5::bigint, 'the twenty are not thinned by the hour');
select is(pg_temp.kept('walk:new:%') || '/' || pg_temp.kept('walk:old:%'), '10/40', 'fifty of a player''s own walks stay');
select is(pg_temp.kept('walk:join:%'), 50::bigint, 'and fifty rally joins, counted apart');
select is(pg_temp.kept('walk:few:%'), 3::bigint, 'and few walks stay whatever their age');
select set_eq(
  $$ select mission_uuid from public.dispatch_mission_snapshots $$, array['m1', 'm13'],
  'missions stay for two weeks');
select results_eq(
  $$ select relation, rows from counted where relation in (select relation from was) order by 1 $$,
  $$ select w.relation, w.n - case w.relation
       when 'alliance_march_snapshots' then (select count(*) from public.alliance_march_snapshots)
       when 'player_march_speeds' then (select count(*) from public.player_march_speeds)
       else (select count(*) from public.dispatch_mission_snapshots) end
     from was w order by 1 $$, 'the count said what the tick removed');
select is((select count(*) from internal.retention_state where last_error is not null), 0::bigint, 'without an error');

select * from finish();
rollback;
