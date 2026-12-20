-- 0357: a Gift Center key that has run out (10006) stops that one player's
-- claims, not the sender; a key refused on the day it was saved still stops the
-- sender; and saving a new key lets the waiting claims go out.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000357a01', 580, 'ext-expiry', 'ExpiryTest', true, 2);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000357a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000357b01', 580, 9355000000000001, 'OldKey', 90, 30),
  ('00000000-0000-4000-8000-000000357b02', 580, 9355000000000002, 'FreshKey', 80, 29);

-- ONE captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-000000357c01', 'al.rank', 'test',
       'test:357:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-000000357a01', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-000000357b01'::uuid, 9355000000000001::bigint, 'OldKey'),
    ('00000000-0000-4000-8000-000000357b02'::uuid, 9355000000000002::bigint, 'FreshKey')
  ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000357d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'expiry-member@test.invalid'),
  ('00000000-0000-4000-8000-000000357d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'expiry-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000357d01', 'member', 'expiry member'),
  ('00000000-0000-4000-8000-000000357d02', 'officer', 'expiry officer');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000357b01', '00000000-0000-4000-8000-000000357d01')
on conflict (player_id) do nothing;

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

insert into public.gift_codes (code_id, code, status)
values ('00000000-0000-4000-8000-000000357e01', 'EXPIRYCODE', 'working');

-- One key saved three days ago, one saved an hour ago.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, updated_at) values
  ('00000000-0000-4000-8000-000000357a01', 9355000000000001,
   '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', now() - interval '3 days'),
  ('00000000-0000-4000-8000-000000357a01', 9355000000000002,
   '11111111-2222-4333-8444-555555555555', now() - interval '1 hour');

-- Each was just sent once and is waiting for its answer.
insert into public.gift_code_claims (claim_id, code_id, alliance_id, game_uid, status, attempt_count) values
  ('00000000-0000-4000-8000-000000357f01', '00000000-0000-4000-8000-000000357e01',
   '00000000-0000-4000-8000-000000357a01', 9355000000000001, 'running', 1),
  ('00000000-0000-4000-8000-000000357f02', '00000000-0000-4000-8000-000000357e01',
   '00000000-0000-4000-8000-000000357a01', 9355000000000002, 'running', 1);

update internal.gift_runner
   set enabled = true, halted_reason = null, paused_until = null,
       consecutive_non_answers = 2, last_sent_at = null
 where singleton;

-- ------------------------------------------------------------ classification
select is(
  (select kind from internal.gift_classify(200, '{"code":10006,"message":"system fail"}', false, null)),
  'key_expired', '10006 is about the key that was sent');
select is(
  (select kind from internal.gift_classify(200, '{"code":10020,"message":"too frequent"}', false, null)),
  'stop', 'being told we are too frequent still stops the sender');

-- ------------------------------------------------- an old key runs out: one player
select internal.gift_apply_answer('00000000-0000-4000-8000-000000357f01', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');

select isnt(
  (select expired_at from public.gift_player_keys where game_uid = 9355000000000001),
  null, 'the old key is marked expired');
select is(
  (select status || '/' || attempt_count from public.gift_code_claims
    where claim_id = '00000000-0000-4000-8000-000000357f01'),
  'queued/0', 'its claim goes back to the queue, not counted as an attempt');
select is(
  (select last_error from public.gift_code_claims
    where claim_id = '00000000-0000-4000-8000-000000357f01'),
  'key expired: link it again', 'and says what to do');
select is(
  (select enabled::text || '/' || consecutive_non_answers from internal.gift_runner),
  'true/0', 'the sender keeps going, and an answer resets the non-answer run');

-- Nothing is sent with an expired key: the only queued claim is that player's.
select is(internal.gift_send_next(), 0, 'a claim waiting on an expired key is not sent');
select is(internal.gift_fail_keyless(), 0, 'nor failed: it waits for a new key');

-- ------------------------------------------------------------- who sees it
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000357d02');
select is(
  (select key_expired from public.gift_member_status() where game_uid = 9355000000000001),
  true, 'officers see the expired key');
select is(
  (select key_expired from public.gift_member_status() where game_uid = 9355000000000002),
  false, 'and a working one as working');
select throws_ok(
  $$ select player_uuid from public.gift_player_keys $$,
  '42501', null, 'the key itself is still unreadable');

select pg_temp.act_as('00000000-0000-4000-8000-000000357d01');
select isnt(
  (select expired_at from public.my_gift_keys() where game_uid = 9355000000000001),
  null, 'the member sees their own key has expired');

-- ------------------------------------------------- a new key clears the mark
select lives_ok(
  $$ select public.save_my_gift_key(9355000000000001, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee') $$,
  'the member saves a new key');
select is(
  (select expired_at from public.my_gift_keys() where game_uid = 9355000000000001),
  null, 'and it is no longer expired');
reset role;

-- ------------- a second player refused right after the first, nothing between: stop
-- (0357 stopped here because this key was saved today; since 0406 it stops
-- because it is a different player's key refused right after 9355000000000001's.)
select internal.gift_apply_answer('00000000-0000-4000-8000-000000357f02', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');

select ok(
  (select not enabled and halted_reason like '%two different players in a row%'
     from internal.gift_runner),
  'a second player refused right after the first stops the sender: the Gift Center has changed');
select is(
  (select expired_at from public.gift_player_keys where game_uid = 9355000000000002),
  null, 'and the second key is not blamed');

select * from finish();
rollback;
