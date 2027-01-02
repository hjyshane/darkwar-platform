-- 0469. Two own alliances, past ticks and an officer's observation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(100);
update public.alliances set is_own=false where is_own;
insert into public.alliances (alliance_id,server_id,external_id,current_name,current_code,is_own)
select ('00000000-0000-4000-8000-000000469a0'||n)::uuid,580,'hist'||n,'History '||n,'H'||n,true
from generate_series(1,2) n;
delete from public.app_settings where key='own_alliance';
insert into public.app_settings (key,value)
values ('own_alliance','{"alliance_ids":["00000000-0000-4000-8000-000000469a01","00000000-0000-4000-8000-000000469a02"]}');
select public.resolve_own_alliance();
insert into auth.users(id,instance_id,aud,role,email)
select ('00000000-0000-4000-8000-000000469d0'||n)::uuid,
       '00000000-0000-0000-0000-000000000000','authenticated','authenticated','kdh'||n||'@test.invalid'
from generate_series(1,5) n;
insert into public.app_users(user_id,role,display_name)
select ('00000000-0000-4000-8000-000000469d0'||n)::uuid,
       (case n when 1 then 'officer' when 2 then 'member' when 3 then 'community'
        when 4 then 'viewer' else 'admin' end)::public.app_role,'KDH'||n
from generate_series(1,5) n;

create function pg_temp.login(n int) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub','00000000-0000-4000-8000-000000469d0'||n)::text,true)
$$;
create function pg_temp.at_kd(s int)
returns timestamptz language sql stable as $$
  select (date_trunc('week',now() at time zone 'UTC') - interval '46 hours') at time zone 'UTC'
   + s * interval '1 second'
$$;
create function pg_temp.uid(n int) returns bigint language sql as $$select 9399000000000100+n$$;
create function pg_temp.team(n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-000000469a0'||n)::uuid
$$;

insert into public.alliance_member_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,
   collector_id,collected_from_server_id,alliance_id,server_id,
   game_uid,name,member_rank,presence_redacted,online_state,offline_since)
select gen_random_uuid(), 'al.rank','test','469:r:'||n,pg_temp.at_kd(900),
       '00000000-0000-4000-8000-000000000c01',580,pg_temp.team(case when n=5 then 2 else 1 end),580,
       pg_temp.uid(n),'Member '||n,2,n=2,'offline',pg_temp.at_kd(case when n=3 then 800 else 30 end)
from generate_series(1,5) n;

-- Fixture varints, including a short string and an unknown fixed-width field.
create function pg_temp.varint(v bigint) returns text language plpgsql as $$
declare code text:='';
begin
  while v >= 128 loop
    code := code || to_hex(128+(v%128));
    v := v/128;
  end loop;
  return code || lpad(to_hex(v),2,'0');
end;
$$;
create function pg_temp.tile(hp int) returns jsonb language sql as $$
  select jsonb_build_object('100',jsonb_build_array(777),'3',jsonb_build_array(
    '0a01022d0000000050'||pg_temp.varint(extract(epoch from pg_temp.at_kd(100))::bigint)
     ||'68'||pg_temp.varint(hp)||'c001'||pg_temp.varint(extract(epoch from pg_temp.at_kd(1950))::bigint)))
$$;
select is(internal.kill_day_counters('{"3":["c0"]}'),null::bigint[],'truncated varint ignored');
select is(internal.kill_day_counters('{"3":["oops"]}'),null::bigint[],'bad hex ignored');
select is((internal.kill_day_counters(pg_temp.tile(12345)))[2],12345::bigint,'HP beside unknown fields');
insert into public.world_city_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,game_uid,point_id,x,y,name,alliance_id,shield_end_at,raw)
select gen_random_uuid(),'world.get.new','test','469:w:'||gen_random_uuid(),pg_temp.at_kd(s),
       '00000000-0000-4000-8000-000000000c01',580,580,pg_temp.uid(n),77002,1,77,
       'Member '||n,pg_temp.team(case when n=5 then 2 else 1 end),
       case when up then pg_temp.at_kd(86401) end,pg_temp.tile(hp)
from (values (1,-1,false,20000),(1,0,false,20000),(1,200,false,10000),
             (1,600,true,10000),(1,86400,false,10000),(2,40,true,20000),
             (2,200,false,20000),(2,200,false,20000),(2,205,true,20000),
             (3,50,true,20000),(3,400,false,15000),(3,450,false,15000),
             (5,5,false,20000),(5,6,false,20000)) t(n,s,up,hp);
select is((select count(*) from internal.kill_day_scans where game_uid=pg_temp.uid(1)),3::bigint,
 'opening reset included, previous day and closing reset excluded');

-- A legacy parser never supplied an alliance. Resolve on this game
-- day only, even if a player changed their alliance more recently.
insert into public.alliance_member_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,
   collector_id,collected_from_server_id,alliance_id,server_id,game_uid,name,member_rank)
select gen_random_uuid(),'al.rank','test','469:dup:'||n,pg_temp.at_kd(500+n),
       '00000000-0000-4000-8000-000000000c01',580,pg_temp.team(n),580,pg_temp.uid(6),'Changed',2
from generate_series(1,2) n;
insert into public.world_city_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,game_uid,point_id,x,y,name,map_server_id)
select gen_random_uuid(),'world.get.new',v,'469:legacy:'||s,pg_temp.at_kd(s),
       '00000000-0000-4000-8000-000000000c01',580,sv,pg_temp.uid(n),77002,1,77,'Member '||n,case when s=559 then 580 end
from (values (5,559,'1.6.0',581),(4,555,'1.6.0',580),(4,556,'1.7.0',580),(4,557,'1.6.0',581),
             (6,558,'1.6.0',580),(4,-604800,'1.6.0',580)) t(n,s,v,sv);
select internal.backfill_kill_day_scans();
select internal.backfill_kill_day_scans();
select is((select count(*) from internal.kill_day_scans where game_uid=pg_temp.uid(4)),1::bigint,
 'only legacy tiles from the right game day and server, idempotent');
select is((select seen_at from internal.kill_day_scans where game_uid=pg_temp.uid(4)
           and alliance_id=pg_temp.team(1)),pg_temp.at_kd(555),'legacy tile matched');
select is((select count(*) from internal.kill_day_scans where game_uid=pg_temp.uid(6)),0::bigint,
 'legacy tile with ambiguous same-day membership not inherited');
select is((select count(*) from internal.kill_day_scans where game_uid=pg_temp.uid(5)
           and seen_at=pg_temp.at_kd(559) and alliance_id=pg_temp.team(2)),1::bigint,
 'a transferred member matches on map server and their unique roster');
delete from internal.kill_day_scans where game_uid=pg_temp.uid(4);
delete from public.alliance_member_snapshots where game_uid=pg_temp.uid(6);

-- A single confirmed attack, another from a teammate, a scout and a
-- march on an earlier day. Only the first counts. None confirms a fire.
insert into public.world_city_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,game_uid,point_id,x,y,name,alliance_id,shield_end_at,raw)
values (gen_random_uuid(),'world.get.new','test','469:target',pg_temp.at_kd(690),
       '00000000-0000-4000-8000-000000000c01',580,580,pg_temp.uid(2),77002,1,77,
       'Member 2',pg_temp.team(1),pg_temp.at_kd(86401),'{"100":[999]}');
insert into public.world_attack_marches
  (snapshot_id,observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,kind,march_uuid,march_type,march_target,owner_game_uid,target_uuid)
select gen_random_uuid(),gen_random_uuid(),'world.march','test','469:hit:'||s,pg_temp.at_kd(s),
       '00000000-0000-4000-8000-000000000c01',580,580,k,'m'||s,0,11,pg_temp.uid(n),999
from (values (660,'attack',7),(670,'attack',1),(680,'scout',7),(-604800,'attack',7)) t(s,k,n);

-- The collector could read the map at 00:00 without retaining the
-- member's city. Viewport reads and member history are separate.
insert into public.world_viewport_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,center_x,center_y)
select gen_random_uuid(),'world.get.new','test','469:view:'||s,pg_temp.at_kd(s),
       '00000000-0000-4000-8000-000000000c01',580,sv,12,15
from (values (1,580),(4000,580),(6,581),(-1,580),(86400,580)) t(s,sv);
insert into public.world_city_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,game_uid,point_id,x,y,name,alliance_id,map_server_id)
values (gen_random_uuid(),'world.get.new','test','469:off-map',pg_temp.at_kd(720),
       '00000000-0000-4000-8000-000000000c01',580,580,pg_temp.uid(4),77002,1,77,
       'Member 4',pg_temp.team(1),581);
insert into public.players (server_id,game_uid,current_name)
select 580,pg_temp.uid(n),'Member '||n from generate_series(1,5) n
on conflict (game_uid) do nothing;
create function pg_temp.person(n int) returns uuid language sql as $$
  select player_id from public.players where game_uid=pg_temp.uid(n)
$$;
-- The first march was recorded by both notification systems. Two other
-- records (scout and foreign server) must never count as a direct hit.
insert into public.world_attack_marches
  (snapshot_id,observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,kind,march_uuid,march_type,march_target,owner_game_uid,target_uuid,ends_at)
select gen_random_uuid(),gen_random_uuid(),'world.march','test','469:notice:'||s,pg_temp.at_kd(s),
       '00000000-0000-4000-8000-000000000c01',580,sv,k,'m'||s,0,11,pg_temp.uid(7),case when s = 61 then 889 when s = 230 then 777 else 888 end,pg_temp.at_kd(e)
from (values (45,'attack',580,49),(61,'attack',580,950),(47,'scout',580,50),
             (201,'attack',580,204),(230,'attack',580,233),(48,'attack',581,52),(-8,'attack',580,2)) t(s,k,sv,e);
insert into internal.member_attack_notices(player_id,snapshot_id,noticed_at)
select pg_temp.person(4),snapshot_id,pg_temp.at_kd(59)
  from public.world_attack_marches where idempotency_key like '469:notice:%'
    and idempotency_key not in ('469:notice:61','469:notice:201','469:notice:230');
insert into internal.push_attack_notices(player_id,snapshot_id,noticed_at)
select pg_temp.person(4),snapshot_id,pg_temp.at_kd(90)
  from public.world_attack_marches where idempotency_key in ('469:notice:45','469:notice:61');

-- Trigger 0468 creates translated copies without a player or alarm step.
-- Simulate one language-only success without contacting any webhook.
insert into public.notification_channels(channel,webhook_url,enabled,alliance_id,language)
values ('t469a','https://discord.invalid/469a',true,pg_temp.team(1),null),
       ('t469b','https://discord.invalid/469b',true,pg_temp.team(2),null),
       ('t469ko','https://discord.invalid/469ko',true,pg_temp.team(1),'ko');
insert into public.notification_outbox
  (channel,event,idempotency_key,title,body,vars,player_id,alarm_step,created_at,delivered_at,anchor_at)
select chan,ev,'469:alert:'||k,'Kill day',body,vars,pg_temp.person(n),step,
       pg_temp.at_kd(s-1),case when k not in ('missed','translated') then pg_temp.at_kd(s) end,
       pg_temp.at_kd(120000)
from (values
 ('legacy','member_attacked','t469a',4,70,null::text,
   internal.member_attack_body('M4',580,10,9,1,pg_temp.at_kd(45),1,pg_temp.at_kd(100),'Raider #581',2,null,0),null::jsonb),
 ('direct','member_attacked','t469a',2,700,null,'',
   jsonb_build_object('coords','#580 X:1 Y:2','attacks','1','last_attack',internal.discord_time(pg_temp.at_kd(660),'R'))),
 ('translated','member_attacked','t469a',1,150,null,'',
   '{"coords":"#580 X:2 Y:4","rallies":"1","scouts":"1"}'::jsonb),
 ('down','shield_alert','t469a',4,140,'down',
   'M4''s base was seen without a shield '||internal.discord_time(pg_temp.at_kd(120),'R')||', on the kill day.'
     ||chr(10)||'Base: #580 X:10 Y:9',null),
 ('prior','shield_alert','t469a',2,4,'down','',
   internal.shield_alert_vars('M2','down',null,pg_temp.at_kd(-1800),580,10,9)),
 ('first','shield_alert','t469a',3,40,'down','',
   internal.shield_alert_vars('M3','down',null,pg_temp.at_kd(25),580,10,9)),
 ('unknown','shield_alert','t469a',5,130,'down','',
   internal.shield_alert_vars('M5','down',null,pg_temp.at_kd(100),580,10,9)),
 ('missed','shield_alert','t469a',2,130,'down','',
   internal.shield_alert_vars('M2','down',null,pg_temp.at_kd(105),580,10,9)),
 ('probe','shield_alert','t469a',2,130,'test','',
   internal.shield_alert_vars('M2','test',null,pg_temp.at_kd(102),580,10,9)),
 ('wrongTeam','shield_alert','t469b',2,155,'down','',
   internal.shield_alert_vars('M2','down',null,pg_temp.at_kd(150),580,10,9)),
 ('offMap','shield_alert','t469a',2,160,'down','',
   internal.shield_alert_vars('M2','down',null,pg_temp.at_kd(150),581,10,9)),
 ('otherBase','member_attacked','t469a',4,200,null,
   internal.member_attack_body('M4',581,10,9,2,pg_temp.at_kd(180),0,null,null,0,'Raider #580',0),null)
) v(k,ev,chan,n,s,step,body,vars);
update public.notification_outbox
   set delivered_at=created_at+interval '2 seconds'
 where channel='t469ko' and idempotency_key not like '%:missed';

select ok(not has_function_privilege('authenticated','internal.kill_day_discord(uuid)','execute'),'raw alert reader unavailable');
select ok(not has_function_privilege('authenticated','internal.backfill_kill_day_scans()','execute'),'no client backfill');
select ok(not has_function_privilege('anon','public.record_kill_day_fire(uuid,text,timestamptz,boolean)','execute'),'signed out cannot write');
select ok(not has_function_privilege('anon','public.kill_day_history()','execute'),'signed out denied');
select ok(not has_table_privilege('authenticated','internal.kill_day_scans','select'),'no direct map read');
select ok(not has_table_privilege('authenticated','internal.kill_day_fires','insert'),'no direct fire write');

select pg_temp.login(1);
set local role authenticated;
create function pg_temp.result(n int) returns jsonb language sql as $$
 select r from jsonb_array_elements(public.kill_day_history()->'records') r where r->>'uid'=pg_temp.uid(n)::text
$$;
create function pg_temp.summary() returns jsonb language sql as $$
 select d from jsonb_array_elements(public.kill_day_history()->'alerts') d
 where (d->>'day')::date=(pg_temp.at_kd(0) at time zone 'UTC')::date
$$;
select is((public.kill_day_history()->>'server')::integer,580,'only server 580');
select is(jsonb_array_length(public.kill_day_history()->'alerts'),12,'all days have totals');
select is((pg_temp.summary()->>'viewports')::integer,2,'only retained 580 viewport reads in this window');
select is((pg_temp.summary()->>'viewportFirst')::timestamptz,pg_temp.at_kd(1),'first viewport');
select is((pg_temp.summary()->>'viewportLast')::timestamptz,pg_temp.at_kd(4000),'last viewport');
select is((pg_temp.summary()->>'shield')::integer,4,'shield deliveries deduplicated, no failed, test or other team/server');
select is((pg_temp.summary()->>'attack')::integer,3,'only target server matters, translated success counted once');
select is((pg_temp.summary()->>'unmatched')::integer,1,'unmatched identity in channel counted only in summary');
select is((pg_temp.summary()->>'first')::timestamptz,pg_temp.at_kd(4),'first delivery, not stale shield expiry');
select is((pg_temp.summary()->>'last')::timestamptz,pg_temp.at_kd(700),'last delivery');
select is((pg_temp.result(4)->>'attacks')::integer,3,'notices recover throttled follow-up attacks without duplicates');
select is((pg_temp.result(4)->>'attacked')::timestamptz,pg_temp.at_kd(45),'attack before first retained map visible');
select is((pg_temp.result(4)->>'offlineAttacks')::integer,2,'only attacks with evidence through arrival');
select is((pg_temp.result(4)->>'firstOfflineAttack')::timestamptz,pg_temp.at_kd(45),'first attack while offline');
select is((pg_temp.result(4)->>'shieldAlert')::timestamptz,pg_temp.at_kd(120),'legacy shield down body survives tile loss');
select is(jsonb_array_length(pg_temp.result(4)->'fires'),0,'neither a direct attack nor an offline notice proves fire');
select is(jsonb_array_length(pg_temp.result(4)->'alerts'),2,'only own player deliveries, any language counted once');
select is(pg_temp.result(4)#>>'{alerts,1,kind}','attack','legacy attack alert');
select is(pg_temp.result(4)#>>'{alerts,1,attacks}','1','legacy direct hits');
select is(pg_temp.result(4)#>>'{alerts,1,scouts}','2','legacy scouts counted separately');
select is(pg_temp.result(4)#>>'{alerts,1,rallies}','1','legacy rally counted separately');
select is((pg_temp.result(4)#>>'{alerts,1,at}')::timestamptz,pg_temp.at_kd(45),'legacy direct timestamp');
select is(pg_temp.result(1)#>>'{alerts,0,rallies}','1','translated-only delivery uses source');
select is(pg_temp.result(1)#>'{alerts,0,at}','null'::jsonb,'a rally is not a direct attack');
select is((pg_temp.result(2)#>>'{alerts,0,at}')::timestamptz,pg_temp.at_kd(660),'modern direct sighting');
select is(pg_temp.result(2)#>>'{alerts,1,beforeReset}','true','prior day shield loss flagged');
select is(pg_temp.result(2)->'shieldAlert','null'::jsonb,'prior day shield does not count as an in-day sighting');
select is((pg_temp.result(3)->>'shieldAlert')::timestamptz,pg_temp.at_kd(25),'shield alarm can predate map');
select is((pg_temp.result(3)->>'first')::timestamptz,pg_temp.at_kd(50),'first retained map time kept separately');
select is((pg_temp.result(2)->>'offlineAttacks')::integer,0,'redacted status not interpreted as offline');
select is((pg_temp.result(1)->>'attacks')::integer,0,'ambiguous same-day city ID excluded');
select is(jsonb_array_length(public.kill_day_history()->'days'),12,'twelve kill days, no future ones');
select is(jsonb_array_length(public.kill_day_history()->'records'),4,'includes unscanned, not another alliance');
select is(pg_temp.result(1)->>'uid','9399000000000101','large uid is text');
select is((pg_temp.result(1)->>'open')::timestamptz,pg_temp.at_kd(0),'first scan confirmed without shield');
select is(pg_temp.result(2)->'open','null'::jsonb,'one missing shield on a repeated tile does not count');
select is((pg_temp.result(3)->>'open')::timestamptz,pg_temp.at_kd(400),'later confirmed without shield');
select is(pg_temp.result(4)->'first','null'::jsonb,'no map coverage stays unknown');
select is(jsonb_array_length(pg_temp.result(1)->'fires'),1,'repeated signal collapsed');
select is(pg_temp.result(1)#>>'{fires,0,offline}','true','continuous offline evidence covers estimate');
select is(pg_temp.result(3)#>'{fires,0,offline}','null'::jsonb,'later logout is not proof');
select is((pg_temp.result(2)->>'attacks')::integer,1,'only the same-day non-allied direct march');
select is(jsonb_array_length(pg_temp.result(2)->'fires'),0,'timer plus unrelated attack is insufficient');
select ok(public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(2)::text,pg_temp.at_kd(700),false),'officer logs observed fire');
select is(pg_temp.result(2)#>'{fires,0,offline}','null'::jsonb,'redacted presence stays unknown');
select ok(not public.record_kill_day_fire(pg_temp.team(2),pg_temp.uid(5)::text,pg_temp.at_kd(700),false),'no cross-alliance write');
select ok(not public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(5)::text,pg_temp.at_kd(700),false),'no outside member');
select ok(not public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(2)::text,pg_temp.at_kd(86400),false),'no other days');
select pg_temp.login(5);
select ok(not public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(2)::text,pg_temp.at_kd(700),true),'cannot remove another observer''s report');
select pg_temp.login(1);
select ok(public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(2)::text,pg_temp.at_kd(700),true),'own observation can be undone');
-- Opening answers vary with the selected interval; a whole-day observation
-- cannot be backdated to the reset. All offsets below are seconds from reset.
reset role;
insert into public.players (server_id,game_uid,current_name)
select 580,pg_temp.uid(n),'Opening '||n from generate_series(11,20) n;
insert into public.alliance_member_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,
   collector_id,collected_from_server_id,alliance_id,server_id,game_uid,name,member_rank)
select gen_random_uuid(),'al.rank','test','469:opening:'||n,pg_temp.at_kd(900),
       '00000000-0000-4000-8000-000000000c01',580,pg_temp.team(1),580,pg_temp.uid(n),
       'Opening '||n,2
from generate_series(11,20) n;
insert into public.world_city_snapshots
  (observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,game_uid,point_id,x,y,name,alliance_id,shield_end_at,raw)
select gen_random_uuid(),'world.get.new','test','469:opening:'||gen_random_uuid(),pg_temp.at_kd(s),
       '00000000-0000-4000-8000-000000000c01',580,580,pg_temp.uid(n),77002,1,77,
       'Opening '||n,pg_temp.team(1),case when up then pg_temp.at_kd(86401) end,
       jsonb_build_object('100',jsonb_build_array(3000+n))
from (values (11,299,false),(11,300,false),(12,300,true),(13,30,false),(13,60,true),
             (13,100,false),(13,110,false),(14,45000,true),(15,5,false),(15,5,true),
             (17,0,false),(17,60,false),(18,20,false),(19,20,true),(20,900,true)) t(n,s,up);
insert into public.world_attack_marches
  (snapshot_id,observation_id,source_command,parser_version,idempotency_key,captured_at,collector_id,
   collected_from_server_id,server_id,kind,march_uuid,march_type,march_target,owner_game_uid,target_uuid)
select gen_random_uuid(),gen_random_uuid(),'world.march','test','469:opening:'||n||':'||s,pg_temp.at_kd(s),
       '00000000-0000-4000-8000-000000000c01',580,580,'attack','m'||s,0,11,pg_temp.uid(7),3000+n
from (values (11,260),(11,299),(11,600),(11,920),(12,630),(16,10),(17,300)) t(n,s);
insert into internal.member_attack_notices(player_id,snapshot_id,noticed_at)
select pg_temp.person(16),snapshot_id,pg_temp.at_kd(45)
  from public.world_attack_marches where idempotency_key='469:opening:16:10';
insert into public.notification_outbox
  (channel,event,idempotency_key,title,body,vars,player_id,alarm_step,created_at,delivered_at)
select 't469a','shield_alert','469:open:'||n,'Down','',
       internal.shield_alert_vars('Member','down',null,pg_temp.at_kd(s),580,10,10),
       pg_temp.person(n),'down',pg_temp.at_kd(65),pg_temp.at_kd(67)
from (values (18,35),(19,20)) t(n,s);
set local role authenticated;
create function pg_temp.opening(n int,mins int) returns jsonb language sql as $$
  select op from jsonb_array_elements(pg_temp.result(n)->'opening') op where (op->>'minutes')::int=mins
$$;
select is(jsonb_array_length(pg_temp.result(1)->'opening'),3,'three selectable opening windows');
select is(pg_temp.opening(1,5)->>'status','down','confirmed open from the reset');
select is((pg_temp.opening(1,5)->>'at')::timestamptz,pg_temp.at_kd(0),'reset included');
select is(pg_temp.opening(2,5)->>'status','up','first shield up, pre-reset alert ignored');
select is(pg_temp.opening(3,5)->>'status','down','down alarm before the first shielded map');
select is((pg_temp.opening(4,5)->>'hit')::timestamptz,pg_temp.at_kd(201),'attack before the verified loss excluded');
select is(pg_temp.opening(11,5)->>'status','unknown','second open exactly at cutoff is too late');
select is(pg_temp.opening(11,5)->'hit','null'::jsonb,'no conditional attack without verified exposure');
select is(pg_temp.opening(11,10)->>'status','down','the second scan confirms a wider window');
select is((pg_temp.opening(11,10)->>'at')::timestamptz,pg_temp.at_kd(299),'time of first confirmed exposure');
select is((pg_temp.opening(11,10)->>'hit')::timestamptz,pg_temp.at_kd(299),'simultaneous direct attack counts');
select is((pg_temp.opening(11,10)->>'later')::timestamptz,pg_temp.at_kd(600),'later begins at the cutoff');
select is((pg_temp.opening(11,15)->>'later')::timestamptz,pg_temp.at_kd(920),'15-minute cutoff is independent');
select is(pg_temp.opening(12,5)->>'status','unknown','late first up is not opening evidence');
select is(pg_temp.opening(12,10)->>'status','up','shield observation falls inside ten minutes');
select is(pg_temp.opening(12,10)->'later','null'::jsonb,'shielded opening has no conditional attack');
select is((pg_temp.result(12)->>'attacks')::integer,1,'whole-day count remains independent');
select is(pg_temp.opening(13,15)->>'status','unknown','inconclusive first open not confirmed by a later pair');
select is(pg_temp.opening(14,15)->'at','null'::jsonb,'afternoon scan never shown as a reset observation');
select is(pg_temp.opening(15,15)->>'status','unknown','conflicting duplicate tiles cannot establish status');
select is(pg_temp.opening(16,15)->>'status','unknown','a direct attack alone does not prove no shield');
select is((pg_temp.result(16)->>'attacks')::integer,1,'attack still attributed on an unmapped day');
select is(pg_temp.opening(17,5)->'hit','null'::jsonb,'no attack inside first five minutes');
select is((pg_temp.opening(17,5)->>'later')::timestamptz,pg_temp.at_kd(300),'attack exactly at five minutes is later');
select is((pg_temp.opening(17,10)->>'hit')::timestamptz,pg_temp.at_kd(300),'same attack inside first ten minutes');
select is(pg_temp.opening(18,5)->>'status','down','an in-window down alert confirms a missing field');
select is(pg_temp.opening(19,5)->>'status','unknown','opposed simultaneous alert and tile');
select is(pg_temp.opening(20,15)->>'status','unknown','observation at fifteen minutes excluded');

select pg_temp.login(2);
select is(public.kill_day_history(),null::jsonb,'member cannot see presence');
select ok(not public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(2)::text,pg_temp.at_kd(700),false),'member cannot report');
select pg_temp.login(3);
select is(public.kill_day_history(),null::jsonb,'community cannot see presence');
select pg_temp.login(4);
select is(public.kill_day_history(),null::jsonb,'viewer cannot see presence');
reset role;
select pg_temp.login(1);
update public.alliances set server_id=581 where alliance_id=pg_temp.team(1);
set local role authenticated;
select is(public.kill_day_history(),null::jsonb,'an officer on another server cannot read');
select ok(not public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(1)::text,pg_temp.at_kd(400),false),'another server cannot write');
reset role;
update public.alliances set server_id=580 where alliance_id=pg_temp.team(1);
delete from public.alliance_memberships where user_id=auth.uid();
set local role authenticated;
select is(public.kill_day_history(),null::jsonb,'legacy officer role alone cannot read');
select ok(not public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(1)::text,pg_temp.at_kd(400),false),'legacy officer role alone cannot write');
select * from finish();
rollback;
