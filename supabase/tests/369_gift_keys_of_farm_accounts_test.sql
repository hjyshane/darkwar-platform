-- 0369: a member's key already saved for a farm account (a character on none
-- of our rosters) is put to use: the character becomes a saved ID of the
-- alliance its key is under, once, and its codes are queued there.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

-- ------------------------------------------------------------------- fixtures
-- A (primary) and B are ours; C is somebody else's.
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000369a01', 580, 'ext-369a', 'Alpha369', 'AAA', true, 1),
  ('00000000-0000-4000-8000-000000369a02', 581, 'ext-369b', 'Bravo369', 'BBB', true, 1),
  ('00000000-0000-4000-8000-000000369a03', 582, 'ext-369c', 'Charlie369', 'CCC', false, 5);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000369a01",
                                           "00000000-0000-4000-8000-000000369a02"]}');
select public.resolve_own_alliance();

-- FarmOld: my key under A.          FarmTwice: my keys under A (older) and B.
-- FarmTyped: under A, typed by someone who does not hold it.
-- OnRoster: on B's roster, my key under A (0368's case, not this one's).
-- NotOurs: my key under C, which is not ours.
insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000369b01', 582, 9369000000000001, 'FarmOld', 10, 15),
  ('00000000-0000-4000-8000-000000369b02', 582, 9369000000000002, 'FarmTwice', 10, 15),
  ('00000000-0000-4000-8000-000000369b03', 582, 9369000000000003, 'FarmTyped', 10, 15),
  ('00000000-0000-4000-8000-000000369b04', 581, 9369000000000004, 'OnRoster', 10, 15),
  ('00000000-0000-4000-8000-000000369b05', 582, 9369000000000005, 'NotOurs', 10, 15);

-- ONE captured_at per roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-000000369c01', 'al.rank', 'test',
       'test:369:roster:' || v.game_uid, v.captured_at,
       '00000000-0000-4000-8000-000000000c01', 580,
       v.alliance_id, 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-000000369a03'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000369b01'::uuid, 9369000000000001::bigint, 'FarmOld'),
    ('00000000-0000-4000-8000-000000369a03'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000369b02'::uuid, 9369000000000002::bigint, 'FarmTwice'),
    ('00000000-0000-4000-8000-000000369a03'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000369b03'::uuid, 9369000000000003::bigint, 'FarmTyped'),
    ('00000000-0000-4000-8000-000000369a03'::uuid, now() - interval '1 day',
     '00000000-0000-4000-8000-000000369b05'::uuid, 9369000000000005::bigint, 'NotOurs'),
    ('00000000-0000-4000-8000-000000369a02'::uuid, now() - interval '2 days',
     '00000000-0000-4000-8000-000000369b04'::uuid, 9369000000000004::bigint, 'OnRoster')
  ) as v(alliance_id, captured_at, player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000369d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'k369-me@test.invalid'),
  ('00000000-0000-4000-8000-000000369d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'k369-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000369d01', 'member', 'k369 me'),
  ('00000000-0000-4000-8000-000000369d02', 'officer', 'k369 officer');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000369b01', '00000000-0000-4000-8000-000000369d01'),
  ('00000000-0000-4000-8000-000000369b02', '00000000-0000-4000-8000-000000369d01'),
  ('00000000-0000-4000-8000-000000369b03', '00000000-0000-4000-8000-000000369d01'),
  ('00000000-0000-4000-8000-000000369b04', '00000000-0000-4000-8000-000000369d01'),
  ('00000000-0000-4000-8000-000000369b05', '00000000-0000-4000-8000-000000369d01')
on conflict (player_id) do nothing;

insert into public.gift_auto_claim (alliance_id, enabled) values
  ('00000000-0000-4000-8000-000000369a01', true),
  ('00000000-0000-4000-8000-000000369a02', true);
insert into public.gift_codes (code, status) values ('K369LIVE1', 'unverified'), ('K369LIVE2', 'working');

-- The keys as they sit before 0369: saved under the alliance that was on screen.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, updated_at) values
  ('00000000-0000-4000-8000-000000369a01', 9369000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4b01',
   '00000000-0000-4000-8000-000000369d01', now() - interval '3 days'),
  ('00000000-0000-4000-8000-000000369a01', 9369000000000002, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4b02',
   '00000000-0000-4000-8000-000000369d01', now() - interval '9 days'),
  ('00000000-0000-4000-8000-000000369a02', 9369000000000002, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4b12',
   '00000000-0000-4000-8000-000000369d01', now() - interval '1 day'),
  ('00000000-0000-4000-8000-000000369a01', 9369000000000003, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4b03',
   '00000000-0000-4000-8000-000000369d02', now() - interval '3 days'),
  ('00000000-0000-4000-8000-000000369a01', 9369000000000004, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4b04',
   '00000000-0000-4000-8000-000000369d01', now() - interval '3 days'),
  ('00000000-0000-4000-8000-000000369a03', 9369000000000005, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4b05',
   '00000000-0000-4000-8000-000000369d01', now() - interval '3 days');
-- One code still waiting for FarmOld under B, which has no key for it.
insert into public.gift_code_claims (code_id, alliance_id, game_uid)
select g.code_id, '00000000-0000-4000-8000-000000369a02', 9369000000000001
  from public.gift_codes g where g.code = 'K369LIVE1';

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true),
         set_config('request.headers', '{}', true);
$$;
create function pg_temp.queued(uid bigint) returns text[] language sql as $$
  select coalesce(array_agg(a.current_code || ':' || g.code order by g.code), '{}')
    from public.gift_code_claims cl
    join public.gift_codes g using (code_id)
    join public.alliances a on a.alliance_id = cl.alliance_id
   where cl.game_uid = uid and cl.status = 'queued';
$$;
create function pg_temp.mine(uid bigint) returns text language sql as $$
  select concat_ws('/', has_key::text, alliance_code, alliance_on_screen::text)
    from public.my_gift_keys() where game_uid = uid;
$$;

-- ------------------------------------------------------------------- reachable
select ok(
  not has_function_privilege('authenticated', 'internal.gift_list_member_farm_keys()', 'execute')
  and not has_function_privilege('anon', 'internal.gift_list_member_farm_keys()', 'execute'),
  'nobody outside the database runs it');

-- ----------------------------------------------------------------------- before
select is(
  (select count(*)::int from public.gift_extra_players where game_uid between 9369000000000001 and 9369000000000005)
    + (select count(*)::int from public.gift_code_claims
        where game_uid between 9369000000000002 and 9369000000000005),
  0, 'before it runs, none of them is a saved ID or has anything queued');

-- --------------------------------------------------------------------- listing
select is(internal.gift_list_member_farm_keys(), 2, 'two farm accounts are listed');
select is(
  (select array_agg(a.current_code || ':' || e.label || ':'
                    || (e.added_by = '00000000-0000-4000-8000-000000369d01')::text
                    order by e.game_uid)
     from public.gift_extra_players e join public.alliances a using (alliance_id)
    where e.game_uid between 9369000000000001 and 9369000000000005),
  array['AAA:FarmOld:true', 'BBB:FarmTwice:true'],
  'each under the alliance its key is in, by name, as added by the member - FarmTwice once, '
  'under its newest key');
select is(pg_temp.queued(9369000000000001), array['AAA:K369LIVE1', 'AAA:K369LIVE2'],
  'FarmOld: the code waiting under B moves to A, and the other live code is queued there');
select is(pg_temp.queued(9369000000000002), array['BBB:K369LIVE1', 'BBB:K369LIVE2'],
  'FarmTwice: both live codes queued under B, where its newest key is');
select is(
  (select count(*)::int from public.gift_extra_players where game_uid in (9369000000000003, 9369000000000004, 9369000000000005))
    + (select count(*)::int from public.gift_code_claims where game_uid in (9369000000000003, 9369000000000004, 9369000000000005)),
  0, 'a key typed by somebody else, a character on our roster and a key under an alliance '
     'not ours are left alone');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000369d01');
select is(pg_temp.mine(9369000000000001), 'true/AAA/true',
  'my_gift_keys reports FarmOld''s key in A');
select is(pg_temp.mine(9369000000000002), 'true/BBB/false',
  'and FarmTwice''s in B, not the alliance on screen');
reset role;

select is(internal.gift_list_member_farm_keys(), 0, 'running it again lists nobody');

select * from finish();
rollback;
