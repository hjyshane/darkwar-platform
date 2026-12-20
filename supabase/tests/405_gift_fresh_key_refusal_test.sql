-- 0405: a global key refused (10006) on the day it was saved stops the sender
-- only when no other character's key was taken (ok/E006) in the last 30
-- minutes. Otherwise it is that key's own problem: marked expired, sender on.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000405a01', 580, 'ext-fresh', 'FreshTest', true, 6);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000405a01"}');
select public.resolve_own_alliance();

insert into public.gift_codes (code_id, code, status) values
  ('00000000-0000-4000-8000-000000405e01', 'FRESHX', 'working'),
  ('00000000-0000-4000-8000-000000405e02', 'FRESHY', 'working'),
  ('00000000-0000-4000-8000-000000405e03', 'FRESHZ', 'unverified');

-- 01: an old key that works. 02..06: keys saved an hour ago, all global.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, updated_at)
select '00000000-0000-4000-8000-000000405a01', v.uid, v.key::uuid, v.saved
from (values
    (9405000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a01', now() - interval '3 days'),
    (9405000000000002, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a02', now() - interval '1 hour'),
    (9405000000000003, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a03', now() - interval '1 hour'),
    (9405000000000004, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a04', now() - interval '1 hour'),
    (9405000000000005, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a05', now() - interval '1 hour'),
    (9405000000000006, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a06', now() - interval '1 hour')
  ) as v(uid, key, saved);

-- Every claim has just been sent once and is waiting for its answer.
insert into public.gift_code_claims (claim_id, code_id, alliance_id, game_uid, status, attempt_count)
select v.claim::uuid, v.code::uuid, '00000000-0000-4000-8000-000000405a01', v.uid, 'running', 1
from (values
    ('00000000-0000-4000-8000-000000405f01', '00000000-0000-4000-8000-000000405e01', 9405000000000001),
    ('00000000-0000-4000-8000-000000405f02', '00000000-0000-4000-8000-000000405e01', 9405000000000002),
    ('00000000-0000-4000-8000-000000405f03', '00000000-0000-4000-8000-000000405e01', 9405000000000003),
    ('00000000-0000-4000-8000-000000405f04', '00000000-0000-4000-8000-000000405e01', 9405000000000004),
    ('00000000-0000-4000-8000-000000405f05', '00000000-0000-4000-8000-000000405e02', 9405000000000004),
    ('00000000-0000-4000-8000-000000405f06', '00000000-0000-4000-8000-000000405e02', 9405000000000001),
    ('00000000-0000-4000-8000-000000405f07', '00000000-0000-4000-8000-000000405e01', 9405000000000005),
    ('00000000-0000-4000-8000-000000405f08', '00000000-0000-4000-8000-000000405e03', 9405000000000001),
    ('00000000-0000-4000-8000-000000405f09', '00000000-0000-4000-8000-000000405e01', 9405000000000006)
  ) as v(claim, code, uid);

create function pg_temp.sender_on() returns void language sql as $$
  update internal.gift_runner set enabled = true, halted_reason = null where singleton;
$$;
-- Push every answer so far out of the 30-minute window.
create function pg_temp.answers_go_stale() returns void language sql as $$
  update public.gift_code_claims set finished_at = now() - interval '31 minutes'
   where finished_at is not null;
$$;

select pg_temp.sender_on();

-- ------------------------------ another key was just taken: the new key is bad
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f01', 'done',
  '{"errorCode":"ok","message":"ok"}', null);
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f02', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');

select is((select enabled from internal.gift_runner), true,
  'a fresh key refused right after another key was taken does not stop the sender');
select isnt(
  (select expired_at from public.gift_player_keys where game_uid = 9405000000000002),
  null, 'that key is marked expired, so its member is asked to link again');
select is(
  (select status || '/' || attempt_count from public.gift_code_claims
    where claim_id = '00000000-0000-4000-8000-000000405f02'),
  'queued/0', 'its claim waits in the queue, not counted as an attempt');
select is(
  (select last_error from public.gift_code_claims
    where claim_id = '00000000-0000-4000-8000-000000405f02'),
  'the Gift Center refused this new key while taking others: link it again',
  'and says why');

-- ------------------------------ nothing taken in the last 30 minutes: stop
select pg_temp.answers_go_stale();
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f03', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');

select ok(
  (select not enabled
          and halted_reason like '%less than a day ago%'
          and halted_reason like '%last 30 minutes%'
     from internal.gift_runner),
  'with the last taken answer 31 minutes old, a fresh key refused stops the sender (0357)');
select is(
  (select expired_at from public.gift_player_keys where game_uid = 9405000000000003),
  null, 'and that key is not marked expired: nobody is blamed for a Gift Center change');
select is(
  (select last_error from public.gift_code_claims
    where claim_id = '00000000-0000-4000-8000-000000405f03'),
  '10006: system fail', 'its claim keeps what the Gift Center said');

-- ------------------------------ the same character's own answer does not count
select pg_temp.sender_on();
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f04', 'done',
  '{"errorCode":"ok","message":"ok"}', null);
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f05', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');

select is((select enabled from internal.gift_runner), false,
  'a character whose own key was just taken and then refused still stops the sender');

-- ------------------------------ E006 from another key counts as taken
select pg_temp.answers_go_stale();
select pg_temp.sender_on();
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f06', 'already',
  '{"errorCode":"E006","message":"code already exchanged"}', null);
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f07', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');

select is((select enabled from internal.gift_runner), true,
  'an "already exchanged" answer from another key also shows the requests are taken');

-- ------------------------------ E004 from another key does not
select pg_temp.answers_go_stale();
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f08', 'invalid',
  '{"errorCode":"E004","message":"code not exist"}', null);
select internal.gift_apply_answer('00000000-0000-4000-8000-000000405f09', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');

select is((select enabled from internal.gift_runner), false,
  'a "code not exist" answer does not count: the key may not have been checked');

select * from finish();
rollback;
