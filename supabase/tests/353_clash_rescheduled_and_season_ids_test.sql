-- 0353: a start the game moved is not a start, and a Capital Clash the calendar
-- lists under another id still reaches the board.
--
-- The 11-28 case as it happened: the game named 11-28 14:00 until 11-18, then
-- 11-29 14:00 from 11-21, and a fight over the capital (Server Clash) finished
-- on 11-28 at 15:25. Then the real clash on 11-29.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

create function pg_temp.fact(key text, k text, at timestamptz, seen timestamptz)
returns void language sql as $$
  insert into public.capital_clash_times
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, kind, at, held_on)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000003530b1', 'get.king.info',
          'test', 'test:353:' || key, seen,
          '00000000-0000-4000-8000-000000000c01', 580, k, at,
          ((at at time zone 'UTC') - interval '2 hours')::date);
$$;

-- The clash before, fought as announced. Its start was last read on 11-01; the
-- next term's start is first read AFTER it began, so it is not "moved".
select pg_temp.fact('a-start', 'start', '2027-11-14 14:00Z', '2027-11-01 16:58Z');
select pg_temp.fact('a-finish', 'finish', '2027-11-14 15:20:01Z', '2027-11-14 15:21Z');
-- 11-28, named twice, then moved to 11-29.
select pg_temp.fact('b-start1', 'start', '2027-11-28 14:00Z', '2027-11-14 15:31Z');
select pg_temp.fact('b-start2', 'start', '2027-11-28 14:00Z', '2027-11-18 00:29Z');
select pg_temp.fact('c-start', 'start', '2027-11-29 14:00Z', '2027-11-21 03:17Z');
-- Server Clash's fight over the capital ends on the day the stale start names.
select pg_temp.fact('b-finish', 'finish', '2027-11-28 15:25:47Z', '2027-11-28 15:25:48Z');

create function pg_temp.win(day date) returns text language sql as $$
  select to_char(w.starts_at at time zone 'UTC', 'HH24:MI:SS') || ' - '
         || to_char(w.ends_at at time zone 'UTC', 'HH24:MI:SS')
    from public.capital_clash_windows w where w.held_on = day;
$$;

select is(pg_temp.win('2027-11-14'), '14:00:00 - 15:20:01',
  'a clash fought as announced keeps its window: the next term is read after it began');
select is((select count(*)::int from public.capital_clash_windows where held_on = '2027-11-28'), 0,
  'a start the game moved makes no window, whatever finished that day');

select pg_temp.fact('c-finish', 'finish', '2027-11-29 15:18:30Z', '2027-11-29 15:19Z');
select is(pg_temp.win('2027-11-29'), '14:00:00 - 15:18:30', 'the day it was moved to has the window');

-- A typed window still beats everything, a moved start included.
insert into public.capital_clash_window_overrides (held_on, starts_at, ends_at, note)
values ('2027-11-28', '2027-11-28 14:00Z', '2027-11-28 15:00Z', 'typed');
select is(pg_temp.win('2027-11-28'), '14:00:00 - 15:00:00', 'a typed window for the moved day still shows');

-- The view is still closed to a viewer and to anon.
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000353302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'c353-viewer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000353302', 'viewer', 'c353 viewer');
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-000000353302')::text, true);
set local role authenticated;
select is((select count(*)::int from public.capital_clash_windows), 0, 'a viewer reads no window');
reset role;
select ok(not has_table_privilege('anon', 'public.capital_clash_windows', 'select'),
  'anon has no read on the view');

-- ------------------------------------------------- the calendar's other id

update public.alliances set is_own = false where is_own;
delete from public.app_settings where key = 'own_alliance';
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000353c01', 'clash-id-test');
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000003530a1', 580, 'ext-353-a', 'C353', true, 2);

insert into public.event_names (activity_id, name, category, activity_type) values
  ('111001', 'Capital Clash', 'major', 54),
  ('111105', 'Capital Clash', 'major', 54),
  -- Same type as Black Gold (80002), another event.
  ('80002', 'Black Gold Battlefield', 'major', 71),
  ('40038', 'Alliance Clash - Alliance Battlefield', 'major', 71)
on conflict (activity_id) do update
  set name = excluded.name, category = excluded.category, activity_type = excluded.activity_type;

create function pg_temp.ms(p timestamptz) returns bigint language sql as $$
  select (floor(extract(epoch from date_trunc('second', p))) * 1000)::bigint
$$;

insert into public.event_schedule_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, events)
values (gen_random_uuid(), 'init', '1.0.0', 'cal353:one', now() + interval '1 hour',
        '00000000-0000-4000-8000-000000353c01', 580, 580,
        jsonb_build_array(
          jsonb_build_object('id', '111105',
            'startTime', pg_temp.ms(now() + interval '2 days'),
            'endTime', pg_temp.ms(now() + interval '4 days'),
            'battleEndTime', pg_temp.ms(now() + interval '2 days 3 hours')),
          jsonb_build_object('id', '40038',
            'startTime', pg_temp.ms(now() + interval '1 day'),
            'endTime', pg_temp.ms(now() + interval '3 days'),
            'startSignUpTime', pg_temp.ms(now() + interval '2 days'),
            'stopSignUpTime', pg_temp.ms(now() + interval '3 days'))));

select is(internal.sync_calendar_alarms(), 1, 'one entry: the clash, and nothing for the type-71 namesake');
select is((select pg_temp.ms(e.starts_at) || '→' || pg_temp.ms(e.ends_at) || ' ' || e.source_key
             from public.schedule_events e
            where e.alliance_id = '00000000-0000-4000-8000-0000003530a1'
              and e.category = 'game_capital_clash'),
  pg_temp.ms(now() + interval '2 days') || '→' || pg_temp.ms(now() + interval '2 days 3 hours')
    || ' cal:111001:main:' || (pg_temp.ms(now() + interval '2 days') / 1000),
  'a Capital Clash listed as 111105 lands on the 111001 board, start to battle end');
select is(internal.sync_calendar_alarms(), 0, 're-reading writes nothing');

select * from finish();
rollback;
