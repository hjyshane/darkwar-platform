-- 0469. Two own alliances, past ticks and an officer's observation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);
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
select pg_temp.login(2);
select is(public.kill_day_history(),null::jsonb,'member cannot see presence');
select ok(not public.record_kill_day_fire(pg_temp.team(1),pg_temp.uid(2)::text,pg_temp.at_kd(700),false),'member cannot report');
select pg_temp.login(3);
select is(public.kill_day_history(),null::jsonb,'community cannot see presence');
select pg_temp.login(4);
select is(public.kill_day_history(),null::jsonb,'viewer cannot see presence');
select * from finish();
rollback;
