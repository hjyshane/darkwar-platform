-- 0406: one player's refused key (10006) is that player's own and never stops
-- the sender. A different player refused next, within an hour and with no key
-- taken between, does. Turning the sender on forgets the refusal.
--
-- The whole file is one transaction, so now() never moves: "before" and
-- "after" are made by moving the runner's updated_at and refused_at back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000406a01', 580, 'ext-refused', 'RefusedTest', true, 6);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000406a01"}');
select public.resolve_own_alliance();

insert into public.gift_codes (code_id, code, status) values
  ('00000000-0000-4000-8000-000000406e01', 'REFUSEX', 'working'),
  ('00000000-0000-4000-8000-000000406e02', 'REFUSEY', 'unverified');

-- 01: an old key that works. 02..07: keys saved an hour ago, global except 05.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, updated_at, store)
select '00000000-0000-4000-8000-000000406a01', v.uid, v.key::uuid, v.saved, v.store
from (values
    (9406000000000001, '4a3c9d2f-6b58-4e0a-9c7b-1d2e3f4a5b01', now() - interval '3 days', 'global'),
    (9406000000000002, '4a3c9d2f-6b58-4e0a-9c7b-1d2e3f4a5b02', now() - interval '1 hour', 'global'),
    (9406000000000003, '4a3c9d2f-6b58-4e0a-9c7b-1d2e3f4a5b03', now() - interval '1 hour', 'global'),
    (9406000000000004, '4a3c9d2f-6b58-4e0a-9c7b-1d2e3f4a5b04', now() - interval '1 hour', 'global'),
    (9406000000000005, '4a3c9d2f-6b58-4e0a-9c7b-1d2e3f4a5b05', now() - interval '1 hour', 'vn'),
    (9406000000000006, '4a3c9d2f-6b58-4e0a-9c7b-1d2e3f4a5b06', now() - interval '1 hour', 'global'),
    (9406000000000007, '4a3c9d2f-6b58-4e0a-9c7b-1d2e3f4a5b07', now() - interval '1 hour', 'global')
  ) as v(uid, key, saved, store);

-- Every claim has just been sent once and is waiting for its answer.
insert into public.gift_code_claims (claim_id, code_id, alliance_id, game_uid, status, attempt_count)
select v.claim::uuid, v.code::uuid, '00000000-0000-4000-8000-000000406a01', v.uid, 'running', 1
from (values
    ('00000000-0000-4000-8000-000000406f01', '00000000-0000-4000-8000-000000406e01', 9406000000000002),
    ('00000000-0000-4000-8000-000000406f02', '00000000-0000-4000-8000-000000406e01', 9406000000000001),
    ('00000000-0000-4000-8000-000000406f03', '00000000-0000-4000-8000-000000406e01', 9406000000000003),
    ('00000000-0000-4000-8000-000000406f04', '00000000-0000-4000-8000-000000406e01', 9406000000000005),
    ('00000000-0000-4000-8000-000000406f05', '00000000-0000-4000-8000-000000406e01', 9406000000000004),
    ('00000000-0000-4000-8000-000000406f06', '00000000-0000-4000-8000-000000406e01', 9406000000000006),
    ('00000000-0000-4000-8000-000000406f07', '00000000-0000-4000-8000-000000406e02', 9406000000000001),
    ('00000000-0000-4000-8000-000000406f08', '00000000-0000-4000-8000-000000406e01', 9406000000000007)
  ) as v(claim, code, uid);

-- On since a minute ago, with nothing refused.
create function pg_temp.sender_on() returns void language sql as $$
  update internal.gift_runner
     set enabled = true, halted_reason = null, updated_at = now() - interval '1 minute',
         refused_game_uid = null, refused_at = null
   where singleton;
$$;
create function pg_temp.refuse(p_claim uuid) returns void language sql as $$
  select internal.gift_apply_answer(p_claim, 'key_expired',
    '{"code": 10006, "message": "system fail"}'::jsonb, '10006: system fail');
$$;
create function pg_temp.key_expired(p_uid bigint) returns boolean language sql as $$
  select expired_at is not null from public.gift_player_keys
   where alliance_id = '00000000-0000-4000-8000-000000406a01' and game_uid = p_uid;
$$;

select pg_temp.sender_on();

-- -------------------------------------------- one refused key: the sender goes on
select pg_temp.refuse('00000000-0000-4000-8000-000000406f01');

select is((select enabled from internal.gift_runner where singleton), true,
  'a new key refused with nothing else answered yet does not stop the sender');
select ok(pg_temp.key_expired(9406000000000002),
  'that key is marked expired, so its other claims wait and the member is told');
select is((select last_error from public.gift_code_claims
            where claim_id = '00000000-0000-4000-8000-000000406f01'),
  'the Gift Center refused this new key: link it again',
  'the claim waits for a new key, saying so');

-- ------------------------- someone else taken next: the refusal is forgotten
select internal.gift_apply_answer('00000000-0000-4000-8000-000000406f02', 'already',
  '{"errorCode": "E006", "message": "code already exchanged"}'::jsonb, null);

select is((select refused_game_uid from internal.gift_runner where singleton), null::bigint,
  'another key taken (E006) clears the refusal');

select pg_temp.refuse('00000000-0000-4000-8000-000000406f03');

select is((select enabled from internal.gift_runner where singleton), true,
  'a second refusal after a key was taken is again that player''s own');
select ok(pg_temp.key_expired(9406000000000003), 'and that key is marked expired');

-- ----------------- a different player refused next, nothing between: it stops
select pg_temp.refuse('00000000-0000-4000-8000-000000406f04');

select is((select enabled from internal.gift_runner where singleton), false,
  'two different players refused in a row stops the sender (a VN key counts too)');
select ok((select halted_reason like '%two different players in a row%'
             from internal.gift_runner where singleton),
  'and says why');
select ok(not pg_temp.key_expired(9406000000000005),
  'the second key is left alone: the Gift Center is the suspect, not it');
select is((select status || '/' || attempt_count || '/' || last_error
             from public.gift_code_claims
            where claim_id = '00000000-0000-4000-8000-000000406f04'),
  'queued/0/10006: system fail',
  'its claim goes back untouched, to be sent first after Turn on');

-- ------------------------------ Turn on forgets: the same claim cannot loop
select internal.set_gift_runner(true);
select pg_temp.refuse('00000000-0000-4000-8000-000000406f05');

select is((select enabled from internal.gift_runner where singleton), true,
  'after Turn on, the next refusal is one player''s again, not a second in a row');

-- -------------------- E004 for someone else does not clear a refusal
select pg_temp.sender_on();
select pg_temp.refuse('00000000-0000-4000-8000-000000406f06');
select internal.gift_apply_answer('00000000-0000-4000-8000-000000406f07', 'invalid',
  '{"errorCode": "E004", "message": "code not exist"}'::jsonb, null);

select is((select refused_game_uid from internal.gift_runner where singleton),
  9406000000000006::bigint,
  'E004 says nothing about keys: the refusal is still remembered');

-- --------------------------- a refusal over an hour old does not count
update internal.gift_runner
   set updated_at = now() - interval '2 hours', refused_at = now() - interval '61 minutes'
 where singleton;
select pg_temp.refuse('00000000-0000-4000-8000-000000406f08');

select is((select enabled from internal.gift_runner where singleton), true,
  'two bad keys more than an hour apart are two players, not the Gift Center');
select is((select refused_game_uid from internal.gift_runner where singleton),
  9406000000000007::bigint,
  'and the newer one is the one remembered');

select * from finish();
rollback;
