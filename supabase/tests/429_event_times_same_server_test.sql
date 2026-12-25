-- 0429: one collector reads several accounts on several servers, so an event's
-- time belongs to the account that logged in ON THE SERVER THE RESPONSE CAME
-- FROM. Before, the newest login of any account answered: on 2026-12-25 a siege
-- read from 629 went on our board because our 580 account had logged in last.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

insert into public.servers (server_id, server_group, is_tracked)
values (579, 'unknown', true), (580, 'unknown', true), (629, 'unknown', false)
on conflict (server_id) do nothing;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000429001', 'same-server-test');
insert into public.alliances (alliance_id, server_id, external_id, current_name) values
  ('00000000-0000-4000-8000-000000429a80', 580, 'ext-429-580', 'Ours429'),
  ('00000000-0000-4000-8000-000000429a79', 579, 'ext-429-579', 'Sister429');
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000429b80', 580, 9310000000429580, 'On 580'),
  ('00000000-0000-4000-8000-000000429b79', 579, 9310000000429579, 'On 579');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, kills)
select gen_random_uuid(), 'al.rank', 't', 't429:roster:' || s, now() - interval '3 days',
       '00000000-0000-4000-8000-000000429001', s,
       ('00000000-0000-4000-8000-000000429a' || right(s::text, 2))::uuid, s,
       ('00000000-0000-4000-8000-000000429b' || right(s::text, 2))::uuid,
       9310000000429000 + s, 'On ' || s, 3, 30, 1, 1
  from unnest(array[579, 580]) s;

create function pg_temp.d(n int, hh int default 14) returns timestamptz language sql as $$
  select (((now() at time zone 'UTC')::date + n) + make_interval(hours => hh)) at time zone 'UTC';
$$;
create function pg_temp.login(p_server int, p_at timestamptz) returns void language sql as $$
  insert into public.account_state_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, player_id, game_uid)
  values (gen_random_uuid(), 'init', 't', 't429:login:' || p_server || ':' || p_at, p_at,
          '00000000-0000-4000-8000-000000429001', p_server, p_server,
          ('00000000-0000-4000-8000-000000429b' || right(p_server::text, 2))::uuid,
          9310000000429000 + p_server);
$$;
create function pg_temp.put(p_key text, p_server int, p_event text, p_slot int,
                            p_start timestamptz, p_at timestamptz,
                            p_alliance uuid default null)
returns void language sql as $$
  insert into public.alliance_event_times
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, event_key, slot, starts_at, alliance_id)
  values (gen_random_uuid(), 'test', 't', p_key, p_at,
          '00000000-0000-4000-8000-000000429001', p_server, p_event, p_slot, p_start, p_alliance);
$$;
create function pg_temp.whose(p_key text) returns uuid language sql as $$
  select alliance_id from public.alliance_event_times where idempotency_key = p_key;
$$;
create function pg_temp.board(p_alliance text, p_like text) returns timestamptz[] language sql as $$
  select array_agg(starts_at order by starts_at) from public.schedule_events
   where alliance_id = ('00000000-0000-4000-8000-000000429' || p_alliance)::uuid
     and source_key like p_like;
$$;

-- 579 logs in, then 580; both sieges arrive after both logins.
select pg_temp.login(579, now() - interval '5 minutes');
select pg_temp.login(580, now() - interval '4 minutes');
select pg_temp.put('t429:s580', 580, 'zombie_siege', 1, pg_temp.d(1, 16), now() - interval '3 minutes');
select pg_temp.put('t429:s579', 579, 'zombie_siege', 1, pg_temp.d(1, 13), now() - interval '2 minutes');
select pg_temp.put('t429:s629', 629, 'zombie_siege', 1, pg_temp.d(1, 23), now() - interval '1 minute');

select is(pg_temp.whose('t429:s580'), '00000000-0000-4000-8000-000000429a80'::uuid,
  'the 580 siege is the 580 account''s alliance''s');
select is(pg_temp.whose('t429:s579'), '00000000-0000-4000-8000-000000429a79'::uuid,
  'the 579 siege is the 579 account''s, though 580 logged in last');
select is((select count(*)::int from public.alliance_event_times
            where idempotency_key = 't429:s629' and alliance_id is null), 1,
  'a server with no login of its own is kept, unplaced');
select is(pg_temp.board('a80', 'zombie_siege:%'), array[pg_temp.d(1, 16)],
  'our board keeps our own hour');
select is(pg_temp.board('a79', 'zombie_siege:%'), array[pg_temp.d(1, 13)],
  'and the sister alliance''s board has theirs');

-- The same server's login hours ago still answers: most readings come when the
-- event's screen is opened, long after the login. (2026-12-24: our own siege.)
select pg_temp.put('t429:late', 580, 'bio_mutant', 1, pg_temp.d(3, 15), now() + interval '6 hours');
select is(pg_temp.whose('t429:late'), '00000000-0000-4000-8000-000000429a80'::uuid,
  'a login six hours earlier on the same server is enough');

-- What was misfiled before this migration, put right by refile_event_times().
-- A 579 Frankie filed as ours moved our entry; a past siege of 629 was ours too.
select pg_temp.put('t429:f580', 580, 'bio_mutant', 2, pg_temp.d(2, 15), now() - interval '50 seconds');
select pg_temp.put('t429:f579', 579, 'bio_mutant', 2, pg_temp.d(2, 13), now() - interval '40 seconds',
                   '00000000-0000-4000-8000-000000429a80');
select pg_temp.put('t429:p629', 629, 'zombie_siege', 1, pg_temp.d(-1, 23), now() - interval '30 seconds',
                   '00000000-0000-4000-8000-000000429a80');
select is(pg_temp.board('a80', 'bio_mutant:2:%'), array[pg_temp.d(2, 13)],
  'fixture: our Frankie stands at the other server''s hour');

select internal.refile_event_times();

select is(pg_temp.whose('t429:f579'), '00000000-0000-4000-8000-000000429a79'::uuid,
  'the misfiled Frankie goes to the alliance it was read from');
select is(pg_temp.board('a80', 'bio_mutant:2:%'), array[pg_temp.d(2, 15)],
  'our entry is back at our hour');
select is(pg_temp.board('a79', 'bio_mutant:2:%'), array[pg_temp.d(2, 13)],
  'and theirs is on their board');
select is((select count(*)::int from public.alliance_event_times
            where idempotency_key = 't429:p629' and alliance_id is null), 1,
  'a past siege of a server nobody can be tied to is no longer ours');
select is(pg_temp.whose('t429:s580'), '00000000-0000-4000-8000-000000429a80'::uuid,
  'a row that was right stays as it was');

select * from finish();
rollback;
