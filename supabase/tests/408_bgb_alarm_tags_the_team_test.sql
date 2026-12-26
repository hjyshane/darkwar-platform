-- 0408: a Black Gold team battle's alarms in the last hour mention the
-- members picked for that team - starters, then substitutes - and name the
-- ones with no Discord identity under the alarm.
--
-- The team list is this alliance's (0332's majority rule) and this battle's
-- (0181's 7 days up to the start). The 12 h step, an entry told to ping
-- nobody, a manual entry and a board with the switch off mention nobody, and
-- a row with no team is posted exactly as before.
begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

-- ---------------------------------------------------------------- set-up

update public.alliances set is_own = false where is_own;
delete from public.app_settings where key = 'own_alliance';
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-0000004070a1', 580, 'ext-407', 'BgbTag407', true, 6),
  -- Only for the overflow case: a big team on another server.
  ('00000000-0000-4000-8000-0000004070a3', 581, 'ext-407-big', 'BgbBig407', false, 62);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000004070a1"}');
select public.resolve_own_alliance();

-- Ann, Ben, Dee start for A; Cal substitutes for A; Eli is on no team; Fox
-- starts for B. Xan and Yul are another alliance's.
insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-0000004070b1', 580, 9407000000000001, 'Ann', 90),
  ('00000000-0000-4000-8000-0000004070b2', 580, 9407000000000002, 'Ben', 80),
  ('00000000-0000-4000-8000-0000004070b3', 580, 9407000000000003, 'Cal', 95),
  ('00000000-0000-4000-8000-0000004070b4', 580, 9407000000000004, 'Dee', 70),
  ('00000000-0000-4000-8000-0000004070b5', 580, 9407000000000005, 'Eli', 60),
  ('00000000-0000-4000-8000-0000004070b6', 580, 9407000000000006, 'Fox', 50),
  ('00000000-0000-4000-8000-0000004070b7', 580, 9407000000000007, 'Xan', 40),
  ('00000000-0000-4000-8000-0000004070b8', 580, 9407000000000008, 'Yul', 30);

-- One captured_at per roster batch.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id, game_uid, name)
select '00000000-0000-4000-8000-00000000f407', 'al.rank', 'test', 't:407:roster:' || p.game_uid,
       now() - interval '2 days', '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000004070a1', 580, p.player_id, p.game_uid, p.current_name
  from public.players p
 where p.game_uid between 9407000000000001 and 9407000000000006;

create function pg_temp.reading(p_at timestamptz, p_server int, p_uid bigint, p_state int, p_team int)
returns void language sql as $$
  insert into public.black_money_signup_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, player_id, game_uid, name,
     power, state, team_index)
  select gen_random_uuid(), 'dragon.assign.player.info', 'test',
         't:407:' || extract(epoch from p_at) || ':' || p_uid,
         p_at, '00000000-0000-4000-8000-000000000c01', p_server, p_server,
         p.player_id, p.game_uid, p.current_name, p.power, p_state, p_team
    from public.players p where p.game_uid = p_uid;
$$;

-- Ours, a day ago.
select pg_temp.reading(now() - interval '1 day', 580, 9407000000000001, 1, 1);
select pg_temp.reading(now() - interval '1 day', 580, 9407000000000002, 1, 1);
select pg_temp.reading(now() - interval '1 day', 580, 9407000000000003, 2, 1);
select pg_temp.reading(now() - interval '1 day', 580, 9407000000000004, 1, 1);
select pg_temp.reading(now() - interval '1 day', 580, 9407000000000005, 0, null);
select pg_temp.reading(now() - interval '1 day', 580, 9407000000000006, 1, 2);
-- Another alliance's, newer: one of three is ours, not a majority.
select pg_temp.reading(now() - interval '1 hour', 580, 9407000000000007, 1, 1);
select pg_temp.reading(now() - interval '1 hour', 580, 9407000000000008, 1, 1);
select pg_temp.reading(now() - interval '1 hour', 580, 9407000000000005, 1, 1);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004070c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bgb407-ann@test.invalid'),
  ('00000000-0000-4000-8000-0000004070c2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bgb407-ben@test.invalid'),
  ('00000000-0000-4000-8000-0000004070c3', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bgb407-cal@test.invalid'),
  ('00000000-0000-4000-8000-0000004070c4', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bgb407-dee@test.invalid'),
  ('00000000-0000-4000-8000-0000004070c5', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bgb407-eli@test.invalid'),
  ('00000000-0000-4000-8000-0000004070c6', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bgb407-fox@test.invalid'),
  ('00000000-0000-4000-8000-0000004070c7', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bgb407-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000004070c1', 'member', 'ann'),
  ('00000000-0000-4000-8000-0000004070c2', 'member', 'ben'),
  ('00000000-0000-4000-8000-0000004070c3', 'member', 'cal'),
  ('00000000-0000-4000-8000-0000004070c4', 'member', 'dee'),
  ('00000000-0000-4000-8000-0000004070c5', 'member', 'eli'),
  ('00000000-0000-4000-8000-0000004070c6', 'member', 'fox'),
  ('00000000-0000-4000-8000-0000004070c7', 'officer', 'bgb officer');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-0000004070b1', '00000000-0000-4000-8000-0000004070c1'),
  ('00000000-0000-4000-8000-0000004070b2', '00000000-0000-4000-8000-0000004070c2'),
  ('00000000-0000-4000-8000-0000004070b3', '00000000-0000-4000-8000-0000004070c3'),
  ('00000000-0000-4000-8000-0000004070b4', '00000000-0000-4000-8000-0000004070c4'),
  ('00000000-0000-4000-8000-0000004070b5', '00000000-0000-4000-8000-0000004070c5'),
  ('00000000-0000-4000-8000-0000004070b6', '00000000-0000-4000-8000-0000004070c6');
-- Dee signed in by email only: no Discord identity.
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at) values
  ('111111111111111111', '00000000-0000-4000-8000-0000004070c1', '{}', 'discord', now()),
  ('222222222222222222', '00000000-0000-4000-8000-0000004070c2', '{}', 'discord', now()),
  ('333333333333333333', '00000000-0000-4000-8000-0000004070c3', '{}', 'discord', now()),
  ('00000000-0000-4000-8000-0000004070c4', '00000000-0000-4000-8000-0000004070c4', '{}', 'email', now()),
  ('555555555555555555', '00000000-0000-4000-8000-0000004070c5', '{}', 'discord', now()),
  ('666666666666666666', '00000000-0000-4000-8000-0000004070c6', '{}', 'discord', now());

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

insert into public.notification_channels (channel, webhook_url, alliance_id) values
  ('t407-ch', 'https://discord.invalid/407', '00000000-0000-4000-8000-0000004070a1');

insert into public.schedule_categories
  (alliance_id, category, label, channel, kind, start_reminders)
values ('00000000-0000-4000-8000-0000004070a1', 'game_black_gold', 'Black Gold', 't407-ch',
        'point', '{720,60,5}');

-- Each entry is timed so exactly one of its steps is due now.
insert into public.schedule_events
  (schedule_event_id, alliance_id, title, category, starts_at, source, source_key, ping)
values
  ('00000000-0000-4000-8000-0000004070e1', '00000000-0000-4000-8000-0000004070a1',
   'Black Gold, team A', 'game_black_gold', now() + interval '60 minutes',
   'captured', 'black_gold:1:2099-01-01', null),
  ('00000000-0000-4000-8000-0000004070e2', '00000000-0000-4000-8000-0000004070a1',
   'Black Gold, team A (12 h)', 'game_black_gold', now() + interval '720 minutes',
   'captured', 'black_gold:1:2099-01-02', null),
  ('00000000-0000-4000-8000-0000004070e3', '00000000-0000-4000-8000-0000004070a1',
   'Black Gold, team B', 'game_black_gold', now() + interval '5 minutes',
   'captured', 'black_gold:2:2099-01-01', null),
  ('00000000-0000-4000-8000-0000004070e4', '00000000-0000-4000-8000-0000004070a1',
   'Black Gold, team A (silenced)', 'game_black_gold', now() + interval '60 minutes',
   'captured', 'black_gold:1:2099-01-03', 'none'),
  ('00000000-0000-4000-8000-0000004070e5', '00000000-0000-4000-8000-0000004070a1',
   'Black Gold typed in', 'game_black_gold', now() + interval '60 minutes',
   'manual', null, null);

select internal.detect_schedule_reminders();

create function pg_temp.row_of(p_entry uuid, p_step text) returns public.notification_outbox
language sql as $$
  select o.* from public.notification_outbox o
   where o.schedule_event_id = p_entry and o.alarm_step = p_step
$$;

-- ------------------------------------------------------------ the switch

select is((select ping_roster from public.schedule_categories
            where alliance_id = '00000000-0000-4000-8000-0000004070a1'
              and category = 'game_black_gold'),
  true, 'a board mentions the team unless an officer switches it off');

-- ------------------------------------------------------------- the team

select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e1', 'start:60')).ping_user_ids,
  array['111111111111111111', '222222222222222222', '333333333333333333'],
  'the 1 h alarm mentions team A''s starters by power, then its substitute: '
  'not the unassigned member, not team B, not another alliance''s newer reading');
select matches((pg_temp.row_of('00000000-0000-4000-8000-0000004070e1', 'start:60')).body,
  E'^Starts <t:[0-9]+:F> \\(<t:[0-9]+:R>\\)\nNo Discord linked: Dee$',
  'the starter with no Discord identity is named under the time line');
select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e3', 'start:5')).ping_user_ids,
  array['666666666666666666'], 'the 5 min alarm of team B mentions team B');
select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e3', 'start:5')).body
            ~ 'No Discord linked',
  false, 'a team whose members are all on Discord names nobody');

select is((select count(*)::int from public.notification_outbox
            where schedule_event_id = '00000000-0000-4000-8000-0000004070e2'
              and alarm_step = 'start:720'), 1, 'the 12 h alarm went out');
select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e2', 'start:720')).ping_user_ids,
  '{}'::text[], 'but mentions nobody: only the last hour does');
select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e2', 'start:720')).body
            ~ 'No Discord linked',
  false, 'and names nobody');

select is((select count(*)::int from public.notification_outbox
            where schedule_event_id = '00000000-0000-4000-8000-0000004070e4'
              and alarm_step = 'start:60'), 1, 'the silenced entry''s alarm went out');
select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e4', 'start:60')).ping_user_ids,
  '{}'::text[], 'an entry told to ping nobody does not mention its team');
select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e5', 'start:60')).ping_user_ids,
  '{}'::text[], 'an entry typed in by hand has no team to mention');

-- -------------------------------------------------------- which reading

select is((select discord_ids from internal.bgb_battle_roster(
             '00000000-0000-4000-8000-0000004070a1', 1, now() + interval '8 days')),
  '{}'::text[], 'a reading more than 7 days before the battle is the previous event''s');
select is((select unlinked from internal.bgb_battle_roster(
             '00000000-0000-4000-8000-0000004070a1', 1, now() + interval '8 days')),
  '{}'::text[], 'and names nobody either');
select is((select discord_ids from internal.bgb_battle_roster(
             '00000000-0000-4000-8000-0000004070a1', 1, now() - interval '2 days')),
  '{}'::text[], 'a reading taken after the battle started is not its list');

-- ------------------------------------------------------------ the payload

select is((select n.payload from internal.next_alerts(100) n
            where n.notification_id =
                  (pg_temp.row_of('00000000-0000-4000-8000-0000004070e1', 'start:60')).notification_id)
          - 'embeds',
  jsonb_build_object(
    'content', E'Black Gold, team A\n<@111111111111111111> <@222222222222222222> <@333333333333333333>',
    'allowed_mentions', jsonb_build_object(
      'parse', '[]'::jsonb,
      'users', '["111111111111111111", "222222222222222222", "333333333333333333"]'::jsonb)),
  'the posted message mentions the team on a line of its own and lets exactly them notify');
select is(internal.alert_payload('T', 'b', '123456789012345678', null, true, '{}'),
  internal.alert_payload('T', 'b', '123456789012345678', null, true),
  'a row with no team is posted as the five-argument form posts it');
select is(internal.alert_payload('T', 'b', '123456789012345678', null, true, '{}') ->> 'content',
  '@everyone <@&123456789012345678> T', 'and that is still 0380''s content');
select is(internal.alert_payload('T', 'b', null, '111111111111111111', false,
                                 array['222222222222222222', '111111111111111111'])
            -> 'allowed_mentions' -> 'users',
  '["111111111111111111", "222222222222222222"]'::jsonb,
  'the row''s own user and the team are opened once each');
select is(internal.alert_payload('T', 'b', null, null, false, array['222222222222222222'])
            -> 'allowed_mentions',
  '{"parse": [], "users": ["222222222222222222"]}'::jsonb,
  '@everyone stays shut when only the team is mentioned');

-- ---------------------------------------------------------- the outbox

select throws_ok($$ insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_ids)
    values ('t407-ch', 'test', 't407-bad', 't', 'b', array['12345']) $$,
  '23514', null, 'a mention is a Discord user ID');
select throws_ok($$ insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_ids)
    values ('t407-ch', 'test', 't407-many', 't', 'b',
            array(select (100000000000000000 + i)::text from generate_series(1, 61) i)) $$,
  '23514', null, 'and there are at most 60');

-- ------------------------------------------------------------ overflow

-- 62 picked members with Discord on a team: 60 mentioned, the rest named.
insert into public.players (player_id, server_id, game_uid, current_name, power)
select ('00000000-0000-4000-8000-000000407' || lpad(i::text, 3, '0'))::uuid, 581,
       9407100000000000 + i, 'Big' || lpad(i::text, 2, '0'), 1000 - i
  from generate_series(1, 62) i;
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id, game_uid, name)
select '00000000-0000-4000-8000-00000000f408', 'al.rank', 'test', 't:407:big:' || p.game_uid,
       now() - interval '2 days', '00000000-0000-4000-8000-000000000c01', 581,
       '00000000-0000-4000-8000-0000004070a3', 581, p.player_id, p.game_uid, p.current_name
  from public.players p where p.server_id = 581 and p.game_uid > 9407100000000000;
select pg_temp.reading(now() - interval '1 day', 581, 9407100000000000 + i, 1, 1)
  from generate_series(1, 62) i;
insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000408' || lpad(i::text, 3, '0'))::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'bgb407-big' || i || '@test.invalid'
  from generate_series(1, 62) i;
insert into public.app_users (user_id, role, display_name)
select ('00000000-0000-4000-8000-000000408' || lpad(i::text, 3, '0'))::uuid, 'member', 'big' || i
  from generate_series(1, 62) i;
insert into public.user_players (player_id, user_id)
select ('00000000-0000-4000-8000-000000407' || lpad(i::text, 3, '0'))::uuid,
       ('00000000-0000-4000-8000-000000408' || lpad(i::text, 3, '0'))::uuid
  from generate_series(1, 62) i;
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at)
select (900000000000000000 + i)::text,
       ('00000000-0000-4000-8000-000000408' || lpad(i::text, 3, '0'))::uuid, '{}', 'discord', now()
  from generate_series(1, 62) i;

select is((select cardinality(discord_ids) from internal.bgb_battle_roster(
             '00000000-0000-4000-8000-0000004070a3', 1, now() + interval '1 hour')),
  60, 'a team past 60 mentions the first 60');
select is((select overflow from internal.bgb_battle_roster(
             '00000000-0000-4000-8000-0000004070a3', 1, now() + interval '1 hour')),
  array['Big61', 'Big62'], 'and names the rest instead of dropping them');
select ok(length(internal.alert_payload(repeat('x', 256), 'b', '123456789012345678',
                   '111111111111111111', true,
                   (select discord_ids from internal.bgb_battle_roster(
                      '00000000-0000-4000-8000-0000004070a3', 1, now() + interval '1 hour')))
                 ->> 'content') < 2000,
  'sixty mentions under the longest title still fit Discord''s 2,000 uncut');

-- --------------------------------------------------- who flips the switch

select pg_temp.act_as('00000000-0000-4000-8000-0000004070c1');
set local role authenticated;
select is_empty($$ update public.schedule_categories set ping_roster = false
                    where category = 'game_black_gold' returning 1 $$,
  'a member cannot switch the team mention off');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000004070c7');
set local role authenticated;
select results_eq($$ update public.schedule_categories set ping_roster = false
                      where category = 'game_black_gold' returning ping_roster $$,
  array[false], 'an officer can');
reset role;

insert into public.schedule_events
  (schedule_event_id, alliance_id, title, category, starts_at, source, source_key)
values ('00000000-0000-4000-8000-0000004070e6', '00000000-0000-4000-8000-0000004070a1',
        'Black Gold, team A (switched off)', 'game_black_gold', now() + interval '60 minutes',
        'captured', 'black_gold:1:2099-01-04');
select internal.detect_schedule_reminders();

select is((select count(*)::int from public.notification_outbox
            where schedule_event_id = '00000000-0000-4000-8000-0000004070e6'
              and alarm_step = 'start:60'), 1, 'with the switch off the alarm still goes out');
select is((pg_temp.row_of('00000000-0000-4000-8000-0000004070e6', 'start:60')).ping_user_ids,
  '{}'::text[], 'but mentions nobody by name');

-- ------------------------------------------- a member with no account (0440)

delete from public.user_players where player_id = '00000000-0000-4000-8000-0000004070b6';
select is((select unlinked from internal.bgb_battle_roster(
             '00000000-0000-4000-8000-0000004070a1', 2, now() + interval '1 hour')),
  array['Fox'], 'a starter with no account can only be named');
insert into internal.discord_character_links (player_id, discord_user_id) values
  ('00000000-0000-4000-8000-0000004070b6', '777777777777777777');
select results_eq($$ select discord_ids, unlinked from internal.bgb_battle_roster(
             '00000000-0000-4000-8000-0000004070a1', 2, now() + interval '1 hour') $$,
  $$ values (array['777777777777777777'], '{}'::text[]) $$,
  'until an admin says who they are on Discord');

select * from finish();
rollback;
