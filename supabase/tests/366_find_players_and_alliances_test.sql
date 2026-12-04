-- 0366: find_players_and_alliances, the lookup behind Ctrl K.
--
-- A member finds players by current name, past name and UID, and alliances by
-- name, tag and past name; the closest match comes first; LIKE's wildcards in
-- the query are literal; one row per entity; the caps hold. A viewer gets
-- nothing (the tables' member_read decides, the function is security invoker)
-- and anon cannot call it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000366001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'f366-member@test.invalid'),
  ('00000000-0000-4000-8000-000000366002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'f366-viewer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000366001', 'member', 'member'),
  ('00000000-0000-4000-8000-000000366002', 'viewer', 'viewer')
on conflict (user_id) do update set role = excluded.role;

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, power)
values
  ('00000000-0000-4000-8000-000000366a01', 580, 'f366-a1', 'Hellbound Qzm', 'QZFW', 4000),
  ('00000000-0000-4000-8000-000000366a02', 581, 'f366-a2', 'Iron Testwolves', 'QZIW', 3000);
insert into public.alliance_names (alliance_id, name, code, first_seen_at, last_seen_at) values
  ('00000000-0000-4000-8000-000000366a02', 'Qzold Pack', 'QZOP',
   '2026-10-01T00:00:00Z', '2026-10-20T00:00:00Z');

insert into public.players
  (player_id, server_id, game_uid, current_name, current_alliance_id, power)
values
  ('00000000-0000-4000-8000-000000366b01', 580, 9366000001, 'Qzmira',
   '00000000-0000-4000-8000-000000366a01', 100),
  ('00000000-0000-4000-8000-000000366b02', 581, 9366000002, 'Qzmiranda', null, 200),
  ('00000000-0000-4000-8000-000000366b03', 580, 9366000003, 'Shane366', null, 900),
  ('00000000-0000-4000-8000-000000366b04', 580, 9366000004, 'qz_ra', null, 50),
  ('00000000-0000-4000-8000-000000366b05', 580, 9366000005, 'Qzxra', null, 60),
  ('00000000-0000-4000-8000-000000366b06', 580, 9366000006, '김뫄뫼', null, 70),
  -- A 19-digit UID, bigint's largest; the name matches no query below.
  ('00000000-0000-4000-8000-000000366b07', 582, 9223372036854775807, 'Hollowpine', null, 10);
-- The current name is in the history too, as the writers record it: finding
-- Qzmira through both must still be one row.
insert into public.player_names (player_id, name, first_seen_at, last_seen_at) values
  ('00000000-0000-4000-8000-000000366b01', 'Qzmira', '2026-10-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-000000366b03', 'Qzmirage', '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z');

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-000000366001')::text, true);

-- 1-3. Closest first: the exact name, then its start, then a past name. Power
-- would have put Shane366 (900) first.
select results_eq(
  $$ select id from public.find_players_and_alliances('qzmira') where kind = 'player' $$,
  $$ values ('00000000-0000-4000-8000-000000366b01'::uuid),
            ('00000000-0000-4000-8000-000000366b02'::uuid),
            ('00000000-0000-4000-8000-000000366b03'::uuid) $$,
  'exact name, then the start of one, then a past name');
select is(
  (select matched from public.find_players_and_alliances('qzmira')
    where id = '00000000-0000-4000-8000-000000366b03'),
  'Qzmirage', 'a player found by a past name carries it');
select is(
  (select count(*)::int from public.find_players_and_alliances('qzmira')
    where id = '00000000-0000-4000-8000-000000366b01'),
  1, 'found by the current name and the same name in its history: one row');

-- 4-5. The row before its nulls (a null-expecting assertion passes on a missing row).
select is(
  (select matched is null from public.find_players_and_alliances('qzmira')
    where id = '00000000-0000-4000-8000-000000366b01'),
  true, 'no "formerly" when the current name matched');
select is(
  (select code from public.find_players_and_alliances('qzmira')
    where id = '00000000-0000-4000-8000-000000366b01'),
  'QZFW', 'a player carries their last known alliance''s tag');

-- 6. By game UID, exactly.
select results_eq(
  $$ select id, rank from public.find_players_and_alliances('9366000002') $$,
  $$ values ('00000000-0000-4000-8000-000000366b02'::uuid, 0) $$,
  'a game UID finds that player and only that player');

-- 6b. Nineteen digits are a UID too.
select results_eq(
  $$ select id, rank from public.find_players_and_alliances('9223372036854775807') $$,
  $$ values ('00000000-0000-4000-8000-000000366b07'::uuid, 0) $$,
  'a 19-digit game UID finds that player');

-- 6c. One past bigint's top is no UID: nobody, and no overflow error.
select is(
  (select count(*)::int from public.find_players_and_alliances('9223372036854775808')),
  0, 'a number too big for a UID finds nobody and does not raise');

-- 7. `_` is a character, not a wildcard: Qzxra would match a wildcard.
select results_eq(
  $$ select id from public.find_players_and_alliances('qz_ra') $$,
  $$ values ('00000000-0000-4000-8000-000000366b04'::uuid) $$,
  'an underscore in the query is matched literally');

-- 8. Nor is `%`.
select is(
  (select count(*)::int from public.find_players_and_alliances('qz%ra')),
  0, 'a percent sign in the query is matched literally');

-- 9-10. Alliances by tag, and by a past name shown as the game showed it.
select results_eq(
  $$ select kind, id, rank from public.find_players_and_alliances('qzfw') $$,
  $$ values ('alliance'::text, '00000000-0000-4000-8000-000000366a01'::uuid, 0) $$,
  'an alliance by its tag');
select is(
  (select matched from public.find_players_and_alliances('qzold')
    where id = '00000000-0000-4000-8000-000000366a02'),
  '[QZOP] Qzold Pack', 'an alliance by a past name, with that name''s tag');

-- 11. Two characters find alliances (tags are short) but no players.
select is(
  (select array_agg(kind) from public.find_players_and_alliances('qz')),
  array['alliance', 'alliance']::text[],
  'two characters: alliances only');

-- 11b. Outside ASCII two characters are a name, not a tenth of the server.
select results_eq(
  $$ select id from public.find_players_and_alliances('뫄뫼') $$,
  $$ values ('00000000-0000-4000-8000-000000366b06'::uuid) $$,
  'two Hangul characters find a player');

-- 12. Players first, then alliances, whatever the ranks: Hellbound Qzm is
-- rank 2 and Shane366 (by a past name) rank 3, so ordering by rank alone
-- would put the alliance before him.
select is(
  (select array_agg(kind) from public.find_players_and_alliances('qzm')),
  array['player', 'player', 'player', 'alliance']::text[],
  'players before alliances');

-- 13-14. One letter finds nothing; the cap applies to each list.
select is(
  (select count(*)::int from public.find_players_and_alliances('q')),
  0, 'one character finds nothing');
select is(
  (select array_agg(kind) from public.find_players_and_alliances('qzm', 1)),
  array['player', 'alliance']::text[],
  'a cap of one is one player and one alliance');

-- 15. Surrounding spaces are not part of a name.
select is(
  (select count(*)::int from public.find_players_and_alliances('  qzfw  ')),
  1, 'surrounding spaces are ignored');

-- 16. NEGATIVE: a signed-in viewer reads none of these tables, so finds nothing.
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-000000366002')::text, true);
select is(
  (select count(*)::int from public.find_players_and_alliances('qzmira')),
  0, 'a viewer finds nobody');
reset role;

-- 17. NEGATIVE: anon cannot call it at all.
select ok(
  not has_function_privilege('anon', 'public.find_players_and_alliances(text, integer)', 'execute'),
  'anon cannot call it');

select * from finish();
rollback;
