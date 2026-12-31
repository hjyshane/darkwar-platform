-- 0467: the built-in Discord wording in eight more languages. Every phrase is
-- there in every language, each message type comes out whole, and no text a
-- player or an officer wrote is changed on the way.
begin;
create extension if not exists pgtap with schema extensions;

select plan(46);

-- ------------------------------------------------------------- the phrases

select is(
  (select count(*)::int from internal.discord_phrases),
  (select count(distinct phrase)::int * 8 from internal.discord_phrases),
  'every phrase is in all eight languages');
select cmp_ok((select count(distinct phrase)::int from internal.discord_phrases), '>', 40,
  'and there are phrases');
select is(
  array(select p.phrase || ' ' || p.language
          from internal.discord_phrases p
          join internal.discord_phrases ko on ko.phrase = p.phrase and ko.language = 'ko'
         where array(select k[1] from regexp_matches(p.body, '\{([a-z_]+)\}', 'g') k order by 1)
               is distinct from
               array(select k[1] from regexp_matches(ko.body, '\{([a-z_]+)\}', 'g') k order by 1)
         order by 1),
  array[]::text[],
  'each takes the same values in every language');
select is(
  array(select distinct language from internal.discord_phrases order by 1),
  array(select l from unnest(internal.discord_languages()) l order by 1),
  'discord_languages names the languages the phrases have');
select throws_ok(
  $$ select internal.discord_phrase('attack_by', 'ko', '{}') $$, 'P0001',
  'the Discord phrase attack_by needs a value for {by}',
  'a phrase missing its value raises rather than posting {by}');

set local role authenticated;
select throws_ok('select * from internal.discord_phrases', '42501', null,
  'a signed-in user cannot read the phrases');
reset role;

-- --------------------------------------------------- each message, in Korean

create function pg_temp.tr(p_event text, p_vars jsonb default '{}', p_language text default 'ko')
returns public.notification_outbox language plpgsql as $$
declare o public.notification_outbox := internal.discord_sample(p_event, 'c');
begin
  o.vars := o.vars || p_vars;
  return internal.discord_translate(o, p_language);
end $$;

select is((pg_temp.tr('rank_period')).title, '랭크 기간 결과', 'rank period: title');
select is((pg_temp.tr('rank_period', '{"ungraded": "12"}')).body,
  E'**2026-12-01 → 2026-12-14**  ·  점수 기준 v7\n\nR3 12  R4 30  R5 40\n등급 없음: 12\n\n'
    || E'**랭크 변경**\n· Ann: R3 → R4\n· Ben: R4 → R3',
  'rank period: body, with the ungraded count');
select unalike((pg_temp.tr('rank_period')).body, '%등급 없음%',
  'rank period: no ungraded line from a collector that sends no count');
select unalike((pg_temp.tr('rank_period', '{"ungraded": ""}')).body, '%등급 없음%',
  'rank period: nor when nobody is ungraded');
select alike(
  (pg_temp.tr('rank_period', jsonb_build_object('changes', E'· Ann: R3 → R4\n… and 3 more'))).body,
  E'%· Ann: R3 → R4\n… 외 3명', 'rank period: the "more" line');
select unalike(
  (pg_temp.tr('rank_period', '{"changes": "Nobody changed rank."}')).body, '%바뀐 멤버%',
  'rank period: a first period is not said to have no changes');

create function pg_temp.rank_same() returns text language plpgsql as $$
declare o public.notification_outbox := internal.discord_sample('rank_period', 'c');
begin
  o.body := E'x\n\nNobody changed rank.';
  o.vars := o.vars || '{"changes": "Nobody changed rank."}';
  return (internal.discord_translate(o, 'ko')).body;
end $$;
select alike(pg_temp.rank_same(), '%랭크가 바뀐 멤버가 없어요.', 'rank period: nobody moved');

select is((pg_temp.tr('departures')).body,
  E'**Ann** 님이 연맹 명단에 더 이상 없어요.\n\nAlpha에서 마지막으로 확인: 2026-12-20 18:04Z\n당시 전투력: 41,200,000',
  'departures: body');
select unalike((pg_temp.tr('departures', '{"power": ""}')).body, '%전투력%',
  'departures: no power line without a power');

select is((pg_temp.tr('treasure_spots')).title, '대형 보물 위치 · #580 · 2', 'treasure: title');
select is((pg_temp.tr('treasure_spots')).vars ->> 'spots',
  E'`#580[X:456 Y:261]` · 꺼진 랜턴 · 41m 남음\n`#580[X:470 Y:233]` · 열림 · 3명 탐사 중',
  'treasure: each line');
select is(internal.discord_translate_spots(
    E'`#580[X:1 Y:2]` · being lit · 1h 05m left\n`#580[X:3 Y:4]` · open · 0 exploring · under a minute left\nsomething else',
    'ko'),
  E'`#580[X:1 Y:2]` · 점화 중 · 1h 05m 남음\n`#580[X:3 Y:4]` · 열림 · 0명 탐사 중 · 1분 미만 남음\nsomething else',
  'treasure: every state, and a line it does not know stays');

select is((pg_temp.tr('member_attacked')).title, '공격받는 중: Ann', 'attack: title');
select is((pg_temp.tr('member_attacked')).body,
  E'Ann: 공격 ×2, 마지막 <t:1766340000:R>\n정찰 ×1\n공격자: Raider [ENM] #585 ×2\n기지: #580 X:456 Y:261',
  'attack: body');
select is((pg_temp.tr('member_attacked',
    '{"attacks": "0", "scouts": "0", "rallies": "2", "rally_by": "Bo", "rally_at": "<t:1:R>", "attackers": null, "coords": null}')).body,
  'Ann 대상 집결 ×2 · 첫 집결장: Bo · 출발 <t:1:R>', 'rally: body');
select is((pg_temp.tr('member_attacked', '{"rallies": "1"}')).title, '집결 접근: Ann', 'rally: title');
select is((pg_temp.tr('member_attacked', '{"attackers": "A #1, B #2, C #3 and 2 more"}')).vars ->> 'attackers',
  'A #1, B #2, C #3 외 2명', 'attack: the attackers left out');
select is((pg_temp.tr('member_attacked', '{"attackers": "Bob and 3 more"}')).vars ->> 'attackers',
  'Bob and 3 more', 'attack: a player named like that keeps the name');
select alike((pg_temp.tr('member_attacked', '{"name": "{attackers} Nobody changed rank."}')).body,
  '{attackers} Nobody changed rank.: 공격 ×2%', 'a name is printed as it is, never filled in');

select is((pg_temp.tr('shield_alert')).body,
  E'킬데이에 Ann 님의 기지가 쉴드 없이 보였어요(<t:1766340000:R>).\n기지: #580 X:456 Y:261\n'
    || '직접 공격해서 쉴드가 풀린 거라면 무시해도 돼요.', 'shield: body');
select throws_ok($$ select pg_temp.tr('shield_alert', '{"status": "ending"}') $$, 'P0001', null,
  'shield: a status it has no words for raises');
select alike((pg_temp.tr('gift_key_expired')).body,
  '%[다시 연결하기](https://cbfw.us/#/account/gift-key):%', 'gift key: body, with the link');

select is(
  array(select e || ' ' || l
          from unnest(internal.discord_language_events()) e
          cross join unnest(internal.discord_languages()) l
         where e <> 'schedule_reminder'
           and ((pg_temp.tr(e, '{}', l)).body ~ '\{[a-z_]+\}'
                or (pg_temp.tr(e, '{}', l)).language is distinct from l)),
  array[]::text[],
  'every message comes out filled, in every language');

-- ------------------------------------------------------- notices and guides

create function pg_temp.post(p_event text, p_body text) returns text language plpgsql as $$
declare o public.notification_outbox;
begin
  o.event := p_event; o.title := 'Bear hunt'; o.body := p_body;
  return (internal.discord_translate(o, 'ko')).body;
end $$;

select is(pg_temp.post('notices',
    E'_Notice_\n\nBring _Notice_ boards.\n\n_3 pictures — the rest are on the dashboard._\n\n'
      || '[Read it on the dashboard](https://cbfw.us/#/notices/1)'),
  E'_공지_\n\nBring _Notice_ boards.\n\n_사진 3장. 나머지는 대시보드에 있어요._\n\n'
    || '[대시보드에서 보기](https://cbfw.us/#/notices/1)',
  'a notice: our lines translated, the officer''s text as written');
select is(pg_temp.post('guides',
    E'_Events_\n\n[Read it on the dashboard](https://x.test) first.\n\n[Read it on the dashboard](https://cbfw.us/#/guides/1)'),
  E'_Events_\n\n[Read it on the dashboard](https://x.test) first.\n\n[대시보드에서 보기](https://cbfw.us/#/guides/1)',
  'a guide: only its last line');
select is(pg_temp.post('guides', 'Just text.'), 'Just text.', 'a post with none of our lines');
select is(
  (select length(b) || ' ' || (b like '%…' || E'\n\n' || '[Đọc trên trang web](https://cbfw.us/#/notices/1)')
     from (select internal.discord_translate_post('notices',
             E'_Notice_\n\n' || repeat('x', 4060) || E'\n\n[Read it on the dashboard](https://cbfw.us/#/notices/1)',
             'vi') as b) t),
  '4096 true', 'a notice at Discord''s limit keeps its link');

-- ------------------------------------------------------- calendar reminders

select is(
  array(
    select k from (
      select internal.alarm_line_key(kind, anchor, mins, send_at, s, e) as k,
             internal.alarm_line(kind, anchor, mins, send_at, s, e) as line,
             e
        from (values ('point'), ('window'), (null)) a (kind)
        cross join (values ('start'), ('end')) b (anchor)
        cross join (values (0, null::timestamptz), (60, null), (null, '2027-01-01 00:00Z'),
                           (null, '2027-01-03 00:00Z')) c (mins, send_at)
        cross join (values ('2027-01-02 00:00Z'::timestamptz)) d (s)
        cross join (values ('2027-01-04 00:00Z'::timestamptz), (null)) f (e)) x
     where not case k
       when 'alarm_starts' then line like 'Starts %'
       when 'alarm_opens' then line like 'Opens %'
       when 'alarm_open' then line = 'Open now'
       when 'alarm_open_closes' then line like 'Open now — closes %'
       when 'alarm_closes' then line like 'Closes %'
       else false end),
  array[]::text[],
  'alarm_line_key names the line alarm_line writes, in every case');

select is(internal.discord_translate_title('Black Gold time selection', 'ko'), 'Black Gold 시간 선택',
  'a title of the game''s own entry');
select is(internal.discord_translate_title('Black Gold, team A', 'ko'), 'Black Gold, A팀', 'with its team');
select is(internal.discord_translate_title('City attack: Lv 5 (120, 340)', 'ko'),
  '도시 공격: Lv 5 (120, 340)', 'with its level and place');
select is(internal.discord_translate_title('Black Gold, team A - be early', 'ko'),
  'Black Gold, team A - be early', 'a title an officer changed stays');

insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004670a1', 580, 'ext-467', 'Words', true);
insert into public.schedule_categories (alliance_id, category, label, message_template, message_translations)
values ('00000000-0000-4000-8000-0000004670a1', 'b467', 'Board', 'Vote before {start}',
        '{"ko": "{start} 전에 투표하세요", "fr": "  "}');
insert into public.schedule_events (schedule_event_id, alliance_id, title, category, starts_at)
values ('00000000-0000-4000-8000-0000004670e1', '00000000-0000-4000-8000-0000004670a1',
        'Alliance war', 'b467', '2027-01-02 00:00Z');

create function pg_temp.alarm(p_vars jsonb, p_language text)
returns public.notification_outbox language plpgsql as $$
declare o public.notification_outbox;
begin
  o.event := 'schedule_reminder'; o.title := 'Alliance war'; o.body := 'x';
  o.schedule_event_id := '00000000-0000-4000-8000-0000004670e1';
  o.vars := '{"line": "alarm_starts", "message": "Vote before <t:1798848000:F>", "own": "", "at": "AT", "in": "IN", "end": null, "end_in": null, "unlinked": "", "also": ""}'::jsonb || p_vars;
  return internal.discord_translate(o, p_language);
end $$;

select is((pg_temp.alarm('{}', 'ko')).body, E'<t:1798848000:F> 전에 투표하세요\n\n시작: AT (IN)',
  'a reminder: the board''s Korean message, its times filled');
select is((pg_temp.alarm('{}', 'ko')).title, '연맹전', 'and the title');
select is((pg_temp.alarm('{}', 'fr')).body, E'Vote before <t:1798848000:F>\n\nDébut : AT (IN)',
  'a blank translation posts the original message');
select is((pg_temp.alarm('{}', 'de')).body, E'Vote before <t:1798848000:F>\n\nBeginn: AT (IN)',
  'so does one never written');
select is((pg_temp.alarm('{"own": "yes", "message": "Tonight only"}', 'ko')).body,
  E'Tonight only\n\n시작: AT (IN)', 'an entry''s own message wins over the board''s translation');
select is((pg_temp.alarm('{"line": "alarm_moved", "unlinked": "Bo"}', 'ko')).body,
  '**시간 변경: 연맹전** → AT (IN)', 'a moved entry');

select throws_ok(
  $$ update public.schedule_categories set message_translations = '{"en": "x"}' where category = 'b467' $$,
  '23514', null, 'a language the site does not have is refused');
select throws_ok(
  $$ update public.schedule_categories set message_translations = '{"ko": 5}' where category = 'b467' $$,
  '23514', null, 'and so is a message that is not text');

select * from finish();
rollback;
