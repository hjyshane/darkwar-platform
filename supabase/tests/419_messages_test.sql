-- 0419: messages. An officer reaches the alliance, a rank or chosen members: every
-- account's box, and the phones that have not said no. A member may only reply,
-- an officer cannot send site news, nobody reaches another alliance or reads a
-- message not theirs, and after 30 days it is gone. A post is pushed once, a draft never. An expired key is told once.
begin;
create extension if not exists pgtap with schema extensions;

select plan(62);

update public.alliances set is_own = false where is_own;
delete from public.app_settings where key in ('own_alliance', 'discord_notifications');
insert into public.alliances
  (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000419a01', 580, 'ext-419-ours', 'Ours', 'O19', true, 9),
  ('00000000-0000-4000-8000-000000419a02', 580, 'ext-419-second', 'Second', 'S19', true, 1);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000419a01"}');
select public.resolve_own_alliance();
update public.alliances set is_own = true
 where alliance_id = '00000000-0000-4000-8000-000000419a02';

-- 1 officer (R4), 2 member (R3), 3 member with no device (R4), 4 in the second alliance,
-- 5 admin with no character.
insert into public.players (player_id, server_id, game_uid, current_name)
select ('00000000-0000-4000-8000-000000419b0' || n)::uuid, 580, 9419000000000000 + n, 'P' || n
from generate_series(1, 4) n;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000419c01', 'push 419 probe');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000419c02', 'al.rank', 'test', 'test:419:' || n,
       '2026-12-04T10:00:00Z', '00000000-0000-4000-8000-000000419c01', 580,
       ('00000000-0000-4000-8000-000000419a0' || case when n = 4 then 2 else 1 end)::uuid,
       580, ('00000000-0000-4000-8000-000000419b0' || n)::uuid,
       9419000000000000 + n, 'P' || n, case when n = 2 then 3 else 4 end, 30, 10, false
from generate_series(1, 4) n;

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000419d0' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'push419-' || n || '@test.invalid'
from generate_series(1, 5) n;
insert into public.app_users (user_id, role, display_name)
select ('00000000-0000-4000-8000-000000419d0' || n)::uuid,
       (case n when 1 then 'officer' when 5 then 'admin' else 'member' end)::public.app_role,
       'U' || n
from generate_series(1, 5) n;
insert into public.user_players (player_id, user_id)
select ('00000000-0000-4000-8000-000000419b0' || n)::uuid,
       ('00000000-0000-4000-8000-000000419d0' || n)::uuid
from generate_series(1, 4) n;
delete from public.alliance_memberships m
 where m.user_id::text like '00000000-0000-4000-8000-000000419d%';
insert into public.alliance_memberships (user_id, alliance_id, role)
select ('00000000-0000-4000-8000-000000419d0' || n)::uuid,
       ('00000000-0000-4000-8000-000000419a0' || case when n = 4 then 2 else 1 end)::uuid,
       (case n when 1 then 'officer' else 'member' end)::public.app_role
from generate_series(1, 4) n;
insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth)
select ('00000000-0000-4000-8000-000000419d0' || n)::uuid, 'https://web.push.apple.com/' || n, 'k', 'a'
from unnest(array[1, 2, 4, 5]) n;

create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000419d0' || n)::text, true);
$$;
-- Who has a message with this title, as the digits of their ids.
create function pg_temp.got(p_title text) returns text language sql security definer as $$
  select coalesce(string_agg(right(m.user_id::text, 1), '' order by m.user_id), '')
    from internal.push_messages m where m.data ->> 'name' = p_title
$$;

-- Who has it in their box.
create function pg_temp.box(p_title text) returns text language sql security definer as $$
  select coalesce(string_agg(right(r.user_id::text, 1), '' order by r.user_id), '')
    from internal.message_recipients r join internal.messages m using (message_id)
   where m.title = p_title
$$;

-- ------------------------------------------------------------------ messages

set local role authenticated;
select pg_temp.act_as(1);
select is(public.send_message('alliance', 'All', 'Hello'), '{"people": 3, "alerts": 2}'::jsonb,
  'an officer reaches the alliance: every account, and the phones that are on');
select is(public.send_message('ranks', 'R4s', 'Hello', null, '{4}') ->> 'people', '2', 'or a rank');
select is(public.send_message('players', 'One', 'Hello', '#/hive', null,
  '{00000000-0000-4000-8000-000000419b02,00000000-0000-4000-8000-000000419b04}') ->> 'people',
  '1', 'or chosen members');
select throws_ok($$ select public.send_message('alliance', 'All', 'Hello') $$, '23505', null,
  'a double tap is refused');
select throws_ok($$ select public.send_message('ranks', 'NoRank', 'Hello') $$, '22023', null,
  'no rank chosen is refused');
select throws_ok($$ select public.send_message('site', 'News', 'x') $$, '42501', null,
  'an officer cannot send site news');
select throws_ok($$ select public.send_message('nowhere', 'a', 'x') $$, '22023', null,
  'an unknown audience is refused');
select throws_ok($$ select public.send_message('reply', 'a', 'x') $$, '22023', null,
  'nor can a reply be faked');
select throws_ok($$ select public.send_message('alliance', ' ', 'x') $$, '22023', null,
  'so is an empty title');
select throws_ok($$ select public.send_message('alliance', 'a', repeat('x', 301)) $$, '22023',
  null, 'and a text too long');
select throws_ok(format('select public.send_message(%L, %L, %L, %L)', 'alliance', 'a', 'x', u),
  '22023', null, 'refused link: ' || u)
from unnest(array['https://evil.example', '//evil.example', 'javascript:alert(1)', '#/a b']) u;
select is((select string_agg(r.name || ':' || r.has_account || ':' || r.alerts, ' ' order by r.name)
             from public.push_roster() r), 'P1:true:true P2:true:true P3:true:false',
  'the roster is one row a member, and says who has alerts on');
select is(public.push_reach(), '{"posts": 2, "alliance": 3, "alliance_alerts": 2,
  "site": null, "site_alerts": null}'::jsonb, 'the numbers; not the site''s for an officer');
select throws_ok('select * from internal.messages', '42501', null, 'the table itself is closed');
select throws_ok('select * from internal.message_recipients', '42501', null, 'and who got what');
reset role;

select is(pg_temp.box('All'), '123', 'the box: the alliance, with or without a device, and no other');
select is(pg_temp.got('All'), '12', 'the push: only with a device');
select is(pg_temp.box('R4s'), '13', 'the rank');
select is(pg_temp.box('One'), '2', 'the chosen: a member of the other alliance is not reached');
select is((select m.data - 'name' - 'id' from internal.push_messages m where m.data ->> 'name' = 'One'),
  '{"by": "Hello", "url": "#/hive?alliance=00000000-0000-4000-8000-000000419a01", "from": "U1"}'::jsonb, 'with the words, the link and who wrote it');

-- --------------------------------------------------------------------- the box

set local role authenticated;
select pg_temp.act_as(2);
select is((select string_agg(m.title, ',' order by m.title) from public.my_messages('in') m), 'All,One',
  'a member finds what they were sent, and nothing else');
select is((select count(*) from public.my_messages('out')), 0::bigint, 'and has sent nothing');
select is(public.my_unread_messages(), 2, 'both unread');
select public.read_messages(array(select m.message_id from public.my_messages('in') m where m.title = 'One'));
select is(public.my_unread_messages(), 1, 'one opened');
select is(public.reply_message((select m.message_id from public.my_messages('in') m where m.title = 'One'),
  'On my way') ->> 'people', '1', 'a member may reply');
select is((select m.to_names from public.my_messages('out') m), '{U1}'::text[], 'and sees it as sent');
select throws_ok($$ select public.send_message('alliance', 'a', 'x') $$, '42501', null,
  'but not start one');
select throws_ok('select * from public.push_roster()', '42501', null, 'nor read who is reachable');
select throws_ok('select public.push_reach()', '42501', null, 'nor how many');
select pg_temp.act_as(1);
select is((select m.title || '|' || m.body || '|' || m.sender_name from public.my_messages('in') m
            where m.audience = 'reply'), 'Re: One|On my way|U2', 'the sender gets the reply');
select is((select m.people_read from public.my_messages('out') m where m.title = 'One'), 1,
  'and sees how many opened it');
select set_config('test.one', (select m.message_id::text from public.my_messages('out') m
                                where m.title = 'One'), true);
select pg_temp.act_as(3);
select throws_ok($$ select public.reply_message(current_setting('test.one')::uuid, 'x') $$,
  'P0002', null, 'one who did not receive it cannot reply to it');
select public.read_messages(array[current_setting('test.one')::uuid]);
reset role;
set local role anon;
select throws_ok($$ select public.send_message('alliance', 'a', 'x') $$, '42501', null,
  'signed out: cannot send');
select throws_ok($$ select * from public.my_messages() $$, '42501', null, 'nor read');
select throws_ok($$ select public.reply_message(gen_random_uuid(), 'x') $$, '42501', null, 'nor reply');
select throws_ok($$ select public.set_push_topic('news', false) $$, '42501', null, 'nor set a topic');
reset role;

update internal.messages set sent_at = now() - interval '31 days' where title = 'R4s';
select internal.push_tick();
select is((select count(*) from internal.messages m where m.title = 'R4s'), 0::bigint,
  'after 30 days it is gone');
select is(pg_temp.box('R4s'), '', 'from every box');

-- -------------------------------------------------------------------- topics

set local role authenticated;
select pg_temp.act_as(2);
select lives_ok($$ select public.set_push_topic('news', false) $$, 'a member turns news off');
select is(public.my_push_status() -> 'muted', '["news"]'::jsonb, 'and it reads so');
select throws_ok($$ select public.set_push_topic('nonsense', false) $$, '23514', null,
  'an unknown topic is refused');
select pg_temp.act_as(5);
select is(public.send_message('site', 'Feature', 'New') ->> 'alerts', '3',
  'an admin''s news is pushed in every alliance, except to who said no');
reset role;
select is(pg_temp.got('Feature'), '145', 'exactly those');
select is(pg_temp.box('Feature') like '12345%', true, 'and is in every box all the same');
insert into internal.push_messages (user_id, kind, idempotency_key, data, expires_at) values
  ('00000000-0000-4000-8000-000000419d02', 'news', 'x419-1', '{}', now() + interval '1 hour'),
  ('00000000-0000-4000-8000-000000419d02', 'attack', 'x419-2', '{}', now() + interval '1 hour');
select is((select string_agg(m.kind, ',') from internal.push_messages m
            where m.idempotency_key like 'x419-%'), 'attack',
  'a muted topic is never written, whoever writes it; the others are');

-- --------------------------------------------------------------------- posts

insert into public.guides (guide_id, title, alliance_id, published_at) values
  ('00000000-0000-4000-8000-000000419e01', 'Up', '00000000-0000-4000-8000-000000419a01', now()),
  ('00000000-0000-4000-8000-000000419e02', 'Draft', '00000000-0000-4000-8000-000000419a01', null),
  ('00000000-0000-4000-8000-000000419e03', 'Theirs', '00000000-0000-4000-8000-000000419a02', now());
set local role authenticated;
select pg_temp.act_as(1);
select is(public.push_post('guides', '00000000-0000-4000-8000-000000419e01'), 2, 'a guide is pushed');
select is(public.push_post('guides', '00000000-0000-4000-8000-000000419e01'), 0, 'once');
select throws_ok($$ select public.push_post('guides', '00000000-0000-4000-8000-000000419e02') $$,
  'P0002', null, 'a draft is not');
select throws_ok($$ select public.push_post('guides', '00000000-0000-4000-8000-000000419e03') $$,
  'P0002', null, 'nor another alliance''s');
select pg_temp.act_as(2);
select throws_ok($$ select public.push_post('guides', '00000000-0000-4000-8000-000000419e01') $$,
  '42501', null, 'nor by a member');
reset role;
select is((select count(distinct m.data ->> 'url') || min(m.data ->> 'url')
             from internal.push_messages m where m.kind = 'guide'),
  '1#/guides/00000000-0000-4000-8000-000000419e01?alliance=00000000-0000-4000-8000-000000419a01',
  'it opens in the alliance it is from');
delete from internal.push_messages where kind = 'guide';
set local role authenticated;
select pg_temp.act_as(1);
select is(public.push_post('guides', '00000000-0000-4000-8000-000000419e01'), 0,
  'still once after the queue has been emptied');
select throws_ok('select * from internal.post_pushes', '42501', null, 'who was pushed is closed');
reset role;

-- An officer who may only edit guides may push one, so must see the numbers.
update public.role_permissions set allowed = (capability = 'guide.edit')
 where role = 'officer'
   and capability in ('push.send', 'announcement.write', 'announcement.edit', 'guide.write', 'guide.edit');
set local role authenticated;
select pg_temp.act_as(1);
select is(public.has_permission('guide.edit') and not public.has_permission('guide.write'), true,
  'a guide editor, and no more');
select lives_ok('select public.push_reach()', 'reads how many a push would reach');
reset role;

-- ------------------------------------------------------------- a very full box

insert into internal.messages (message_id, audience, title, body, sender_name, sent_at)
select ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'site', 'Bulk', 'x', 'x',
       now() - n * interval '1 minute'
  from generate_series(1, 201) n;
insert into internal.message_recipients (message_id, user_id, read_at)
select m.message_id, '00000000-0000-4000-8000-000000419d04',
       case when m.sent_at > now() - interval '201 minutes' then now() end
  from internal.messages m where m.title = 'Bulk';
set local role authenticated;
select pg_temp.act_as(4);
select is((select count(*) from public.my_messages('in')), 200::bigint, 'the box shows 200');
select is((select count(*) from public.my_messages('in') m where m.title = 'Bulk' and m.read_at is null),
  1::bigint, 'the unread one among them, though it is the oldest');
reset role;

-- ------------------------------------------------------------------ gift keys

insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store, updated_at, expired_at)
values ('00000000-0000-4000-8000-000000419a01', 9419000000000002, gen_random_uuid(), 'global', now() - interval '7 days', now()),
       ('00000000-0000-4000-8000-000000419a01', 9419000000000003, gen_random_uuid(), 'global', now() - interval '7 days', now());
select is(internal.detect_push_gift_keys(), 1, 'an expired key is told to its member with a device');
select is(internal.detect_push_gift_keys(), 0, 'once');

select * from finish();
rollback;
