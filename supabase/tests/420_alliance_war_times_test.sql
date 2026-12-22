-- 0420: the season's alliance war lands on the right alliance's board, titled by
-- season, whether or not the login beside it was captured.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000420001', 'war-times-test');
insert into public.alliances (alliance_id, server_id, external_id, current_name) values
  ('00000000-0000-4000-8000-000000420a01', 580, 'ext-war-ours', 'OursWar'),
  ('00000000-0000-4000-8000-000000420a02', 579, 'ext-war-sister', 'SisterWar');
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000420b01', 580, 9310000000420580, 'Ours'),
  ('00000000-0000-4000-8000-000000420b02', 579, 9310000000420579, 'Sister');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, kills)
select gen_random_uuid(), 'al.rank', 't', 'war-roster:' || p.server_id, now() - interval '1 day',
       '00000000-0000-4000-8000-000000420001', 580, a.alliance_id, p.server_id, p.player_id,
       p.game_uid, p.current_name, 3, 30, 1, 1
  from public.players p join public.alliances a on a.server_id = p.server_id
 where p.player_id in ('00000000-0000-4000-8000-000000420b01', '00000000-0000-4000-8000-000000420b02')
   and a.external_id like 'ext-war-%';

create function pg_temp.login(p_player text, p_at timestamptz) returns void language sql as $$
  insert into public.account_state_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, player_id, game_uid)
  select gen_random_uuid(), 'init', 't', 'war-login:' || p_player || p_at, p_at,
         '00000000-0000-4000-8000-000000420001', 580, server_id, player_id, game_uid
    from public.players where player_id = p_player::uuid;
$$;
create function pg_temp.war(p_key text, p_stamp bigint, p_start timestamptz, p_at timestamptz)
returns void language sql as $$
  insert into public.alliance_event_times
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, event_key, slot, starts_at, ends_at, raw)
  values (gen_random_uuid(), 'get.declare.war.info', 't', p_key, p_at,
          '00000000-0000-4000-8000-000000420001', 580, 'alliance_war', 1,
          p_start, p_start + interval '1 hour', jsonb_build_object('avoid_set_at', p_stamp));
$$;
create function pg_temp.d(n int, hh int default 14) returns timestamptz language sql as $$
  select (((now() at time zone 'UTC')::date + n) + make_interval(hours => hh)) at time zone 'UTC';
$$;
create function pg_temp.whose(p_key text) returns uuid language sql as $$
  select alliance_id from public.alliance_event_times where idempotency_key = p_key;
$$;

-- Only this file's seasons: the titles must not depend on today's date.
delete from public.season_buildings;
delete from public.seasons;
insert into public.seasons (season_id, name, starts_at) values
  (4, 'Season 4', now() - interval '30 days'),
  (9, 'Season 9', pg_temp.d(8, 2));

-- A reading with no login beside it and a stamp never seen: nobody's.
select pg_temp.war('w:early', 111, pg_temp.d(1), now() - interval '3 hours');
select is((select count(*)::int from public.alliance_event_times
            where idempotency_key = 'w:early' and alliance_id is null), 1,
  'a war nobody can be tied to is kept, unplaced');
select is((select count(*)::int from public.schedule_events where source_key like 'alliance_war:%'), 0,
  'and puts nothing on a board');

-- The login, and the war a moment later.
select pg_temp.login('00000000-0000-4000-8000-000000420b01', now() - interval '2 hours');
select pg_temp.war('w:ours', 111, pg_temp.d(1), now() - interval '2 hours' + interval '1 second');
select is(pg_temp.whose('w:ours'), '00000000-0000-4000-8000-000000420a01'::uuid,
  'the login beside it says whose war it is');
select is(pg_temp.whose('w:early'), '00000000-0000-4000-8000-000000420a01'::uuid,
  'which also answers the earlier reading with the same stamp');
select results_eq(
  $$ select title, category, starts_at, source from public.schedule_events
      where source_key like 'alliance_war:%' $$,
  $$ values ('Soulstone Scramble'::text, 'game_alliance_war'::text, pg_temp.d(1), 'captured'::text) $$,
  'one entry, at the hour the game gave, named for season 4');

-- Five minutes after that login another account's war comes in, its own login
-- not captured. Ten minutes would have called it ours.
select pg_temp.war('w:sister', 222, pg_temp.d(1, 5), now() - interval '115 minutes');
select is((select count(*)::int from public.alliance_event_times
            where idempotency_key = 'w:sister' and alliance_id is null), 1,
  'a login minutes earlier does not claim another alliance''s war');

-- The next day, no login captured: the stamp is enough. The hour moved.
select pg_temp.war('w:ours:2', 111, pg_temp.d(1, 16), now());
select is(pg_temp.whose('w:ours:2'), '00000000-0000-4000-8000-000000420a01'::uuid,
  'a known stamp ties a war with no login');
select results_eq(
  $$ select starts_at from public.schedule_events
      where alliance_id = '00000000-0000-4000-8000-000000420a01' and source_key like 'alliance_war:%' $$,
  $$ values (pg_temp.d(1, 16)) $$,
  'and moves the entry instead of adding one');

-- A season with no name for it here.
select pg_temp.war('w:next', 111, pg_temp.d(9), now() + interval '1 second');
select is((select title from public.schedule_events
            where source_key like 'alliance_war:%' and starts_at = pg_temp.d(9)
              and alliance_id = '00000000-0000-4000-8000-000000420a01'),
  'Soulstone Scramble', 'an entry that moves keeps its title');
select pg_temp.login('00000000-0000-4000-8000-000000420b02', now() + interval '2 seconds');
select pg_temp.war('w:sister:2', 222, pg_temp.d(9, 5), now() + interval '3 seconds');
select results_eq(
  $$ select title from public.schedule_events
      where alliance_id = '00000000-0000-4000-8000-000000420a02' $$,
  $$ values ('Alliance war'::text) $$,
  'a season this migration does not know still gets its war, under a plain name');
select is(pg_temp.whose('w:sister'), '00000000-0000-4000-8000-000000420a02'::uuid,
  'and the sister alliance''s first reading is answered with it');

-- Synced out of order: the newer reading first, with no login and a new stamp,
-- then an older one of the same war that has its login, then last week's.
select pg_temp.war('w:late:new', 333, pg_temp.d(10), now() + interval '20 minutes');
select pg_temp.war('w:late:past', 333, pg_temp.d(-3), now() + interval '9 minutes');
select pg_temp.login('00000000-0000-4000-8000-000000420b01', now() + interval '10 minutes');
select pg_temp.war('w:late:old', 333, pg_temp.d(10, 13), now() + interval '10 minutes 1 second');
select is(pg_temp.whose('w:late:new'), '00000000-0000-4000-8000-000000420a01'::uuid,
  'an older reading with a login answers a newer one without');
select results_eq(
  $$ select starts_at from public.schedule_events
      where alliance_id = '00000000-0000-4000-8000-000000420a01' and starts_at > now() $$,
  $$ values (pg_temp.d(10)) $$,
  'and the newest reading is the one on the board, not the older or last week''s');

select throws_ok(
  $$ insert into public.alliance_event_times
       (observation_id, source_command, parser_version, idempotency_key, captured_at,
        collector_id, collected_from_server_id, event_key, slot, starts_at)
     values (gen_random_uuid(), 'x', 't', 'w:bad', now(),
             '00000000-0000-4000-8000-000000420001', 580, 'picnic', 1, now()) $$,
  '23514', null, 'an event nobody defined is still refused');
select ok(not has_function_privilege('authenticated', 'internal.event_time_alliance()', 'execute')
      and not has_function_privilege('authenticated', 'internal.apply_alliance_event_time()', 'execute')
      and not has_function_privilege('authenticated', 'internal.place_unplaced_wars()', 'execute'),
  'no trigger function can be called by a member');

select * from finish();
rollback;
