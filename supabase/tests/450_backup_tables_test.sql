-- 0450: the backup holds what people typed in, no snapshots and no secrets.
begin;
select plan(18);

create table public.zz_made_later (id int primary key, note text);
insert into public.zz_made_later values (1, 'one'), (2, null);
grant select on public.zz_made_later to service_role;
create temp table t as select public.backup_tables() as name;

select is(
  (select count(*)::int from t where name in
    ('app_users', 'role_permissions', 'player_ranks', 'guides', 'announcements',
     'hive_formations', 'heroes', 'app_settings', 'players', 'alliances')),
  10, 'what people typed in is there, with the players and alliances it points at');
select is((select count(*)::int from t where name = 'zz_made_later'), 1,
  'a table added later is included without being named');
select is((select count(*)::int from t where name in
    ('gift_player_keys', 'join_codes', 'notification_channels')), 0, 'no secrets');
select is((select count(*)::int from t where name in
    ('world_city_snapshots', 'player_snapshots', 'collector_heartbeats')), 0,
  'no captured history and no logs');

select is((select count(*)::int from t where name in
    ('internal.discord_links', 'internal.discord_character_links', 'internal.game_logins')), 3,
  'links people made in the internal schema are there');
select is((select count(*)::int from t where name like 'internal.%' and split_part(name, '.', 2) in
    ('push_config', 'push_subscriptions', 'game_login_tickets', 'gift_invite_links',
     'gift_discord_feed', 'discord_directory', 'messages')), 0,
  'but not its keys, nor what members write to each other');
select is((select count(*)::int from t
            where to_regclass(case when name like '%.%' then name else 'public.' || name end) is null),
  0, 'every name is a table');

select ok(not has_function_privilege('anon', 'public.backup_tables()', 'execute'),
  'a visitor cannot list the tables');
select ok(not has_function_privilege('authenticated', 'public.backup_tables()', 'execute'),
  'a member cannot either');
select ok(not has_function_privilege('anon', 'public.backup_table(text)', 'execute'),
  'a visitor cannot read one');
select ok(not has_function_privilege('authenticated', 'public.backup_table(text)', 'execute'),
  'a member cannot either');

-- Only the row entered by hand comes out of a snapshot table.
set local session_replication_role = replica;
insert into public.alliance_member_snapshots
  (alliance_id, player_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, server_id, collector_id, collected_from_server_id, game_uid)
select gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), c, 'zz', 'zz-450-' || c, now(), 580,
       gen_random_uuid(), 580, 4500000001
  from unnest(array['manual.roster', 'al.member']) c;
set local session_replication_role = origin;

set local role service_role;
select is(
  (select count(*)::int from jsonb_array_elements(
     public.backup_table('alliance_member_snapshots')::jsonb) r
    where r ->> 'idempotency_key' = 'zz-450-manual.roster'),
  1, 'the roster change made by hand is copied');
select is(
  (select count(*)::int from jsonb_array_elements(
     public.backup_table('alliance_member_snapshots')::jsonb) r
    where r ->> 'source_command' not like 'manual.%'),
  0, 'the captured ones are not');
select is(public.backup_table('zz_made_later')::jsonb,
  '[{"id": 1, "note": "one"}, {"id": 2, "note": null}]'::jsonb, 'the collector gets every row');
select is(public.backup_table('internal.push_mutes')::jsonb, '[]'::jsonb, 'an empty table is an empty list');
select throws_ok($$ select public.backup_table('join_codes') $$, '22023', null,
  'a table with secrets is refused');
select throws_ok($$ select public.backup_table('app_users t; drop table x') $$, '22023', null,
  'so is anything that is not a table name');
select throws_ok($$ select public.backup_table(null) $$, '22023', null, 'and nothing at all');
reset role;

select * from finish();
rollback;
