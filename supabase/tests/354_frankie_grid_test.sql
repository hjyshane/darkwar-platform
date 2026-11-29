-- 0354: Frankie's grid is one row per member, with the same cells as
-- boss_damage_by_event.
--
-- 308's cast: Alpha and Bravo throughout, Delta in for 10-05 and gone by 10-15,
-- Charlie in from 10-20. Events on 10-05 (Alpha, Delta hit) and 10-19 (Alpha,
-- Charlie hit; Outsider on the board, never in the alliance).
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000354001', 580, 'ext-grid', 'GridTest', true, 3);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000354001"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000354101', 580, 9500000000354101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-000000354102', 580, 9500000000354102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-000000354103', 580, 9500000000354103, 'Charlie', 70, 28),
  ('00000000-0000-4000-8000-000000354104', 580, 9500000000354104, 'Delta', 60, 27),
  ('00000000-0000-4000-8000-000000354105', 580, 9500000000354105, 'Outsider', 50, 26);

-- One captured_at per roster batch.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000003540b1', 'al.rank', 'test',
       'test:354:roster:' || v.at || ':' || v.n, v.at::timestamptz,
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-000000354001', 580,
       ('00000000-0000-4000-8000-00000035410' || v.n)::uuid,
       9500000000354100 + v.n, v.name, 3, 30, 1, false, 'online'
from (values
    ('2026-10-04T12:00:00Z', 1, 'Alpha'), ('2026-10-04T12:00:00Z', 2, 'Bravo'),
    ('2026-10-04T12:00:00Z', 4, 'Delta'),
    ('2026-10-15T12:00:00Z', 1, 'Alpha'), ('2026-10-15T12:00:00Z', 2, 'Bravo'),
    ('2026-10-20T12:00:00Z', 1, 'Alpha'), ('2026-10-20T12:00:00Z', 2, 'Bravo'),
    ('2026-10-20T12:00:00Z', 3, 'Charlie')
  ) as v(at, n, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000354301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'grid-member@test.invalid'),
  ('00000000-0000-4000-8000-000000354302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'grid-viewer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000354301', 'member', 'grid member'),
  ('00000000-0000-4000-8000-000000354302', 'viewer', 'grid viewer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

insert into public.alliance_event_times
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, event_key, slot,
   alliance_id, starts_at)
values
  ('00000000-0000-4000-8000-000000354201', '00000000-0000-4000-8000-0000003540b2',
   'get.alliance.boss.activity.info.new', 'test', 'test:354:t1', '2026-10-04T16:57:00Z',
   '00000000-0000-4000-8000-000000000c01', 580, 'bio_mutant', 1,
   '00000000-0000-4000-8000-000000354001', '2026-10-05T02:30:00Z'),
  ('00000000-0000-4000-8000-000000354202', '00000000-0000-4000-8000-0000003540b3',
   'get.alliance.boss.activity.info.new', 'test', 'test:354:t2', '2026-10-18T02:52:00Z',
   '00000000-0000-4000-8000-000000000c01', 580, 'bio_mutant', 1,
   '00000000-0000-4000-8000-000000354001', '2026-10-19T02:30:00Z');

insert into public.boss_damage_scores
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, held_on, rank, damage)
select gen_random_uuid(), '00000000-0000-4000-8000-0000003540c1',
       'alliance.boss.damage.rank.new', 'test', 'test:354:s:' || v.at || ':' || v.n,
       v.at::timestamptz, '00000000-0000-4000-8000-000000000c01', 580, 580,
       ('00000000-0000-4000-8000-00000035410' || v.n)::uuid,
       9500000000354100 + v.n, (v.at::timestamptz at time zone 'UTC')::date, v.rank, v.damage
from (values
    ('2026-10-05T15:35:00Z', 1, 1, 100::bigint),
    ('2026-10-05T15:35:00Z', 4, 2, 30),
    ('2026-10-19T15:00:00Z', 1, 1, 200),
    ('2026-10-19T15:00:00Z', 3, 2, 80),
    ('2026-10-19T15:00:00Z', 5, 3, 10)
  ) as v(at, n, rank, damage);

set local role anon;
select throws_ok($$select count(*) from public.boss_damage_grid()$$, '42501', null,
  'anon cannot call the grid');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-000000354302');
set local role authenticated;
select is((select count(*)::int from public.boss_damage_grid()), 0,
  'a viewer gets no rows: the grid reads through the caller''s own rights');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-000000354301');
set local role authenticated;
create temp table g on commit drop as select * from public.boss_damage_grid();
create temp table c on commit drop as select * from public.boss_damage_by_event();

select is((select string_agg(current_name, ',' order by current_name) from g),
  'Alpha,Bravo,Charlie,Delta', 'one row per member with a cell, and no outsider');
select is((select count(*)::int from g), (select count(distinct player_id)::int from c),
  'the row count is the member count');
select is((select sum((select count(*) from jsonb_object_keys(g.events)))::int from g),
  (select count(*)::int from c), 'every cell of boss_damage_by_event is a key, and no other');
select is((select events -> '2026-10-05' ->> 'damage' from g where current_name = 'Delta'),
  '30', 'the damage of somebody who has since left');
select is((select events -> '2026-10-19' ->> 'source' from g where current_name = 'Alpha'),
  'captured', 'with its source');
select is((select events -> '2026-10-05' from g where current_name = 'Bravo'),
  '{"damage": null, "rank": null, "source": null}'::jsonb,
  'on the roster with no damage: the key is there and the damage is null');
select ok((select not (events ? '2026-10-05') from g where current_name = 'Charlie'),
  'a later joiner has no key on an earlier event');

select * from finish();
rollback;
