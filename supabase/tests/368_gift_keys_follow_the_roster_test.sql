-- 0368: a member's Gift Center key is filed under the alliance that sends that
-- character's codes, not the one on screen. One account, characters in two of
-- our alliances, all saved with A on screen: each is queued where it is, and
-- my_gift_keys says "saved" only for a key that is used.
begin;
create extension if not exists pgtap with schema extensions;

select plan(35);

-- ------------------------------------------------------------------- fixtures
-- A (primary) and B are ours; C is somebody else's.
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000368a01', 580, 'ext-368a', 'Alpha368', 'AAA', true, 4),
  ('00000000-0000-4000-8000-000000368a02', 581, 'ext-368b', 'Bravo368', 'BBB', true, 5),
  ('00000000-0000-4000-8000-000000368a03', 582, 'ext-368c', 'Charlie368', 'CCC', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000368a01",
                                           "00000000-0000-4000-8000-000000368a02"]}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000368b01', 580, 9368000000000001, 'InA1', 90, 30),
  ('00000000-0000-4000-8000-000000368b02', 580, 9368000000000002, 'InA2', 80, 29),
  ('00000000-0000-4000-8000-000000368b03', 581, 9368000000000003, 'InB', 70, 28),
  ('00000000-0000-4000-8000-000000368b04', 582, 9368000000000004, 'Farm', 10, 15),
  ('00000000-0000-4000-8000-000000368b05', 580, 9368000000000005, 'InBoth', 60, 27),
  ('00000000-0000-4000-8000-000000368b06', 580, 9368000000000006, 'Theirs', 50, 26),
  ('00000000-0000-4000-8000-000000368b07', 581, 9368000000000007, 'Misfiled', 40, 25),
  ('00000000-0000-4000-8000-000000368b08', 581, 9368000000000008, 'BothKeys', 30, 24),
  ('00000000-0000-4000-8000-000000368b09', 581, 9368000000000009, 'Typed', 20, 23),
  ('00000000-0000-4000-8000-000000368b10', 581, 9368000000000010, 'Moved', 15, 22);

-- ONE captured_at per roster batch (CLAUDE.md). B's roster is the newer one,
-- so InBoth landing in A shows the primary wins over recency.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-000000368c01', 'al.rank', 'test',
       'test:368:roster:' || v.alliance_id || ':' || v.game_uid, v.captured_at,
       '00000000-0000-4000-8000-000000000c01', 580,
       v.alliance_id, 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-000000368a01'::uuid, now() - interval '2 days',
     '00000000-0000-4000-8000-000000368b01'::uuid, 9368000000000001::bigint, 'InA1'),
    ('00000000-0000-4000-8000-000000368a01'::uuid, now() - interval '2 days',
     '00000000-0000-4000-8000-000000368b02'::uuid, 9368000000000002::bigint, 'InA2'),
    ('00000000-0000-4000-8000-000000368a01'::uuid, now() - interval '2 days',
     '00000000-0000-4000-8000-000000368b05'::uuid, 9368000000000005::bigint, 'InBoth'),
    ('00000000-0000-4000-8000-000000368a01'::uuid, now() - interval '2 days',
     '00000000-0000-4000-8000-000000368b06'::uuid, 9368000000000006::bigint, 'Theirs'),
    ('00000000-0000-4000-8000-000000368a02'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000368b03'::uuid, 9368000000000003::bigint, 'InB'),
    ('00000000-0000-4000-8000-000000368a02'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000368b05'::uuid, 9368000000000005::bigint, 'InBoth'),
    ('00000000-0000-4000-8000-000000368a02'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000368b07'::uuid, 9368000000000007::bigint, 'Misfiled'),
    ('00000000-0000-4000-8000-000000368a02'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000368b08'::uuid, 9368000000000008::bigint, 'BothKeys'),
    ('00000000-0000-4000-8000-000000368a02'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000368b09'::uuid, 9368000000000009::bigint, 'Typed'),
    ('00000000-0000-4000-8000-000000368a02'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000368b10'::uuid, 9368000000000010::bigint, 'Moved'),
    ('00000000-0000-4000-8000-000000368a03'::uuid, now() - interval '3 days',
     '00000000-0000-4000-8000-000000368b04'::uuid, 9368000000000004::bigint, 'Farm')
  ) as v(alliance_id, captured_at, player_id, game_uid, name);

-- "me" is a member of A only (the role mirror puts them in the primary).
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000368d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'k368-me@test.invalid'),
  ('00000000-0000-4000-8000-000000368d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'k368-other@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000368d01', 'member', 'k368 me'),
  ('00000000-0000-4000-8000-000000368d02', 'member', 'k368 other');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000368b01', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b02', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b03', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b04', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b05', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b07', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b08', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b10', '00000000-0000-4000-8000-000000368d01'),
  ('00000000-0000-4000-8000-000000368b06', '00000000-0000-4000-8000-000000368d02')
on conflict (player_id) do nothing;

-- Both alliances claim automatically; one code is live before anyone saves.
insert into public.gift_auto_claim (alliance_id, enabled) values
  ('00000000-0000-4000-8000-000000368a01', true),
  ('00000000-0000-4000-8000-000000368a02', true);
insert into public.gift_codes (code, status) values ('K368LIVE1', 'unverified');

create function pg_temp.act_as(who uuid, screen uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true),
         set_config('request.headers',
           case when screen is null then '{}'
                else json_build_object('x-alliance-id', screen)::text end, true);
$$;
-- 'AAA:1' = a row under A for character ...0001.
create function pg_temp.keys_of(uids bigint[]) returns text[] language sql as $$
  select coalesce(array_agg(a.current_code || ':' || (k.game_uid - 9368000000000000)
                            order by k.game_uid, a.current_code), '{}')
    from public.gift_player_keys k join public.alliances a using (alliance_id)
   where k.game_uid = any (uids);
$$;
create function pg_temp.claimed(c text, uids bigint[]) returns text[] language sql as $$
  select coalesce(array_agg(a.current_code || ':' || (cl.game_uid - 9368000000000000)
                            order by cl.game_uid, a.current_code), '{}')
    from public.gift_code_claims cl
    join public.gift_codes g using (code_id)
    join public.alliances a on a.alliance_id = cl.alliance_id
   where g.code = c and cl.game_uid = any (uids) and cl.status = 'queued';
$$;
create function pg_temp.mine(uid bigint) returns text language sql as $$
  select concat_ws('/', has_key::text, alliance_code, alliance_on_screen::text)
    from public.my_gift_keys() where game_uid = uid;
$$;

-- ------------------------------------------------------------------ reachable
select ok(
  not has_function_privilege('anon', 'public.save_my_gift_key(bigint, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.my_gift_keys()', 'execute')
  and not has_function_privilege('authenticated', 'internal.gift_key_home(bigint, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'internal.gift_refile_member_keys()', 'execute')
  and not has_function_privilege('authenticated', 'internal.gift_rehome_claims(bigint, uuid)', 'execute'),
  'anon reaches neither function, and nobody signed in reaches the internal ones');

-- --------------------------------------------- three characters, A on screen
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01');
select is(public.active_alliance(), '00000000-0000-4000-8000-000000368a01'::uuid,
  'A is on screen for a member of A');

select lives_ok($$
  select public.save_my_gift_key(9368000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a51'),
         public.save_my_gift_key(9368000000000002, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a52'),
         public.save_my_gift_key(9368000000000003, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a53')
$$, 'a member of A saves the keys of their two A characters and their B alt');

select is(pg_temp.mine(9368000000000001), 'true/AAA/true',
  'my_gift_keys: an A character''s key is saved, in A, the alliance on screen');
select is(pg_temp.mine(9368000000000003), 'true/BBB/false',
  'my_gift_keys: the B alt''s key is saved, in B, not the alliance on screen');

reset role;
select is(pg_temp.keys_of(array[9368000000000001, 9368000000000002, 9368000000000003]::bigint[]),
  array['AAA:1', 'AAA:2', 'BBB:3'],
  'the A characters'' keys are filed under A and the B alt''s under B - not under A');
select is(pg_temp.claimed('K368LIVE1', array[9368000000000001, 9368000000000002, 9368000000000003]::bigint[]),
  array['AAA:1', 'AAA:2', 'BBB:3'],
  'the code live at save time is queued for all three, the B alt under B');

insert into public.gift_codes (code) values ('K368NEW2');
select is(pg_temp.claimed('K368NEW2', array[9368000000000001, 9368000000000002, 9368000000000003]::bigint[]),
  array['AAA:1', 'AAA:2', 'BBB:3'],
  'a new code is queued for all three, the B alt under B');
select is(
  (select count(*)::int from public.gift_extra_players
    where game_uid in (9368000000000001, 9368000000000002, 9368000000000003)),
  0, 'a character on one of our rosters is not added as a saved ID');

-- ------------------------------------------------- on two of our rosters
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01');
select public.save_my_gift_key(9368000000000005, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a55');
reset role;
select is(pg_temp.keys_of(array[9368000000000005]::bigint[]), array['AAA:5'],
  'a character on both rosters is filed under the primary, though B''s roster is newer');

-- -------------------------------- a character that moved: its claims follow the key
-- Moved was in A: its key there ran out with one code still waiting under A,
-- and one finished. Now it is on B's roster and is linked again.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, expired_at) values
  ('00000000-0000-4000-8000-000000368a01', 9368000000000010, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a10',
   '00000000-0000-4000-8000-000000368d01', now() - interval '1 day');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, last_error, finished_at)
select g.code_id, '00000000-0000-4000-8000-000000368a01', 9368000000000010, v.status, v.last_error, v.finished_at
  from (values ('K368LIVE1', 'queued', 'key expired: link it again', null::timestamptz),
               ('K368NEW2', 'done', null, now() - interval '2 days')) v(code, status, last_error, finished_at)
  join public.gift_codes g on g.code = v.code;
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01');
select public.save_my_gift_key(9368000000000010, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a11');
reset role;
select is(pg_temp.claimed('K368LIVE1', array[9368000000000010]::bigint[]), array['BBB:10'],
  'linking again moves the claim waiting under A''s expired key to B, where the new key is');
select is(
  (select a.current_code || ':' || cl.status
     from public.gift_code_claims cl
     join public.gift_codes g using (code_id)
     join public.alliances a on a.alliance_id = cl.alliance_id
    where g.code = 'K368NEW2' and cl.game_uid = 9368000000000010),
  'AAA:done', 'and a finished claim stays where it was');

-- ------------------------------------- an account in somebody else's alliance
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01');
select public.save_my_gift_key(9368000000000004, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a54', 'vn');
select is(pg_temp.mine(9368000000000004), 'true/AAA/true',
  'a character on none of our rosters is saved under the alliance on screen');
reset role;
select is(
  (select array_agg(a.current_code || ':' || e.label || ':' || (e.added_by = '00000000-0000-4000-8000-000000368d01')::text)
     from public.gift_extra_players e join public.alliances a using (alliance_id)
    where e.game_uid = 9368000000000004),
  array['AAA:Farm:true'],
  'and added to that alliance''s saved IDs under its name, as an invite link does');
select is(pg_temp.claimed('K368LIVE1', array[9368000000000004]::bigint[])
          || pg_temp.claimed('K368NEW2', array[9368000000000004]::bigint[]),
  array['AAA:4', 'AAA:4'],
  'so both live codes are queued for it under A');

-- Saving it again with B on screen does not start a second list in B.
insert into public.alliance_memberships (user_id, alliance_id, role)
values ('00000000-0000-4000-8000-000000368d01', '00000000-0000-4000-8000-000000368a02', 'member');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01', '00000000-0000-4000-8000-000000368a02');
select is(public.active_alliance(), '00000000-0000-4000-8000-000000368a02'::uuid,
  'with a membership of B too, the header puts B on screen');
select public.save_my_gift_key(9368000000000004, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a64');
select is(pg_temp.mine(9368000000000004), 'true/AAA/false',
  'my_gift_keys with B on screen still reports the key, in A');
select is(pg_temp.mine(9368000000000003), 'true/BBB/true',
  'and the B alt''s key as the one on screen');
reset role;
select is(
  pg_temp.keys_of(array[9368000000000004]::bigint[])
    || (select array_agg(a.current_code) from public.gift_extra_players e
          join public.alliances a using (alliance_id) where e.game_uid = 9368000000000004),
  array['AAA:4', 'AAA'],
  'saving it again with B on screen replaces the key in A and adds no second list in B');

-- --------------------------------------------------------------- refusals
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01');
select throws_ok(
  $$ select public.save_my_gift_key(9368000000000006, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a56') $$,
  '42501', null, 'a key for somebody else''s character is still refused');
select is((select count(*)::int from public.my_gift_keys() where game_uid = 9368000000000006), 0,
  'and my_gift_keys does not list it');
select throws_ok($$ select player_uuid from public.gift_player_keys $$,
  '42501', null, 'the key itself is never readable');
select is((select count(*)::int from public.gift_player_keys), 0,
  'a member who manages no gift codes reads no key rows, A''s or B''s');
select is((select count(*)::int from public.gift_extra_players), 0,
  'nor any saved IDs');

select pg_temp.act_as('00000000-0000-4000-8000-000000368d02');
select throws_ok(
  $$ select public.save_my_gift_key(9368000000000003, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a57') $$,
  '42501', null, 'another member cannot save a key for my B alt');
select is(pg_temp.mine(9368000000000006), 'false/AAA/true',
  'and their own character still has no key');

select set_config('request.jwt.claims', '{}', true);
select throws_ok(
  $$ select public.save_my_gift_key(9368000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a58') $$,
  '42501', null, 'nobody signed in saves anything');
reset role;

-- ------------------------------------------------------------------ removing
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01');
select public.remove_my_gift_key(9368000000000003);
reset role;
select is(pg_temp.keys_of(array[9368000000000003]::bigint[]), '{}'::text[],
  'removing the B alt''s key with A on screen takes it out of B');
select is(
  (select array_agg(distinct status) from public.gift_code_claims where game_uid = 9368000000000003),
  array['cancelled'], 'and what was waiting to be sent with it in B is cancelled');

-- --------------------------------------------------- keys already misfiled
-- Misfiled: my own, under A, B has none, with a code still waiting under A
-- (queued while A was where it was). BothKeys: misfiled under A, but B has one
-- already. Typed: under A by somebody who does not hold the character.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, updated_at) values
  ('00000000-0000-4000-8000-000000368a01', 9368000000000007, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a71',
   '00000000-0000-4000-8000-000000368d01', now() - interval '5 days'),
  ('00000000-0000-4000-8000-000000368a01', 9368000000000008, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a81',
   '00000000-0000-4000-8000-000000368d01', now() - interval '5 days'),
  ('00000000-0000-4000-8000-000000368a02', 9368000000000008, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a82',
   '00000000-0000-4000-8000-000000368d01', now() - interval '1 day'),
  ('00000000-0000-4000-8000-000000368a01', 9368000000000009, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a91',
   '00000000-0000-4000-8000-000000368d02', now() - interval '5 days');
insert into public.gift_code_claims (code_id, alliance_id, game_uid)
select g.code_id, '00000000-0000-4000-8000-000000368a01', 9368000000000007
  from public.gift_codes g where g.code = 'K368LIVE1';

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000368d01');
select is(pg_temp.mine(9368000000000007), 'false/BBB/false',
  'a key filed where nothing sends with it is not reported as saved');
reset role;

select is(internal.gift_refile_member_keys(), 1, 'one misfiled key moves');
select is(
  pg_temp.keys_of(array[9368000000000007, 9368000000000008, 9368000000000009,
                        9368000000000001, 9368000000000002]::bigint[]),
  array['AAA:1', 'AAA:2', 'BBB:7', 'AAA:8', 'BBB:8', 'AAA:9'],
  'it moves to B; a copy whose target has a key, a key typed by somebody else and the '
  'rightly filed keys stay where they are');
select is(
  pg_temp.claimed('K368LIVE1', array[9368000000000007]::bigint[])
    || pg_temp.claimed('K368NEW2', array[9368000000000007]::bigint[]),
  array['BBB:7', 'BBB:7'],
  'the claim waiting under A moves with the key, and the other live code is queued under B');
select is(internal.gift_refile_member_keys(), 0, 'running it again moves nothing');
select is(internal.gift_rehome_claims(9368000000000001, '00000000-0000-4000-8000-000000368a02'), 0,
  'a claim waiting where there is a usable key is never moved');

select * from finish();
rollback;
