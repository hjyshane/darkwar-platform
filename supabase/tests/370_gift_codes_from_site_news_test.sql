-- 0370: the weekly code posted in the official site's news is found without
-- anyone typing it in, and a code already on the list in another case is not
-- added twice (by this feed or by Discord's).
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

-- --------------------------------------------------------------- fixtures
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000370d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'site-member@test.invalid'),
  ('00000000-0000-4000-8000-000000370d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'site-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000370d01', 'member', 'site member'),
  ('00000000-0000-4000-8000-000000370d02', 'officer', 'site officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- No network here: the request is recorded instead of sent (rolled back).
create or replace function internal.gift_site_http_post(p_endpoint text, p_body jsonb)
returns bigint language sql as $$
  select set_config('test.site_request', p_endpoint || ' ' || p_body::text, true);
  select 3700001::bigint;
$$;

-- The real post of 2026-12-05, in English.
create function pg_temp.post_text(code text) returns text language sql as $$
  select json_build_object(
    'title', 'Official Website Exclusive Redemption Code',
    'content', E'Here''s the surprise redemption code for this week!\n\nRedemption Code: ' || code
      || E'\n\nValid Period: 12/05, 00:00–12/12, 00:00 (Server Time)\n\nRedemption Code QTY: 30,000'
      || E'\n\nRequirement: Shelter ≥Lv.10\n\nHow to Redeem:\nTap the login button in the top-right corner.'
      || E'\nTap the [Official Mall].\nScroll down to the Gift Center and enter the redemption code to claim your reward.',
    'createTime', '2026-12-04 08:49:18')::text;
$$;

-- Already typed in by an officer, in another case.
insert into public.gift_codes (code, status) values ('Webcoupon', 'working');

-- ------------------------------------------------------------- the extractor
select is(
  array(select internal.gift_extract_codes((pg_temp.post_text('WEBSURPRISEII')::jsonb) ->> 'content')),
  array['WEBSURPRISEII'],
  'the real post gives its code and nothing from the instructions around it');

-- ------------------------------------------------ off until someone turns it on
select ok((select not enabled from internal.gift_site_feed),
  'the site feed starts off, so no test database asks the real site');
select internal.set_gift_site_feed_running(true);

-- ------------------------------------------------------------- the news list
-- The same post is in two lists; one is weeks old; one id is not an id.
select is(
  internal.gift_site_ingest_list(200, json_build_object(
    'version_announce', json_build_array(
      json_build_object('id', 'a81791f4eb7285bc8156f5e76d4caf85', 'title', 'Code',
                        'createTime', to_char(now() - interval '1 day', 'YYYY-MM-DD HH24:MI:SS'))),
    'latest_content', json_build_array(
      json_build_object('id', 'a81791f4eb7285bc8156f5e76d4caf85', 'title', 'Code',
                        'createTime', to_char(now() - interval '1 day', 'YYYY-MM-DD HH24:MI:SS')),
      json_build_object('id', 'ac2ebae3d379eac28350b041647f7055', 'title', 'Old code',
                        'createTime', to_char(now() - interval '20 days', 'YYYY-MM-DD HH24:MI:SS')),
      json_build_object('id', '../etc', 'title', 'Not an id', 'createTime', '2026-12-05 00:00:00')))::text,
    false, null),
  1, 'one new post to open, counted once though it is listed twice');
select is(
  (select array_agg(status order by post_id) from internal.gift_site_posts
    where post_id in ('a81791f4eb7285bc8156f5e76d4caf85', 'ac2ebae3d379eac28350b041647f7055')),
  array['pending', 'skipped'],
  'the recent post waits to be opened; one older than a week is never opened');
select is((select count(*)::int from internal.gift_site_posts where post_id = '../etc'), 0,
  'and something that is not a post id is not kept');
select is(
  (select coalesce(last_error, 'none') || '/' || failures from internal.gift_site_feed
    where last_ok_at is not null),
  'none/0', 'a good list is a good read');

-- ------------------------------------------------- the tick opens the new post
update internal.gift_site_feed
   set inflight_request = null, inflight_sent_at = null, inflight_post_id = null,
       last_polled_at = now()
 where singleton;
select internal.gift_site_tick();
select is(
  (select inflight_post_id from internal.gift_site_feed), 'a81791f4eb7285bc8156f5e76d4caf85',
  'the next tick opens the new post');
select is(
  current_setting('test.site_request', true),
  'getsite.php {"id": "a81791f4eb7285bc8156f5e76d4caf85", "uid": "", "lang": "en", "fromkoc": "detail"}',
  'asking the site for it the way its own page does');

-- ------------------------------------------------------------ reading the post
update internal.gift_site_feed
   set inflight_request = null, inflight_sent_at = null, inflight_post_id = null
 where singleton;
select is(
  internal.gift_site_ingest_post('a81791f4eb7285bc8156f5e76d4caf85', 200,
    pg_temp.post_text('WEBSURPRISEII'), false, null),
  1, 'the post gives one new code');
select is(
  (select source || '/' || note from public.gift_codes where code = 'WEBSURPRISEII'),
  'scan/Official site news a81791f4eb7285bc8156f5e76d4caf85',
  'filed as found on the site, naming the post');
select is(
  (select status || '/' || array_to_string(codes, ',') from internal.gift_site_posts
    where post_id = 'a81791f4eb7285bc8156f5e76d4caf85' and read_at is not null),
  'read/WEBSURPRISEII', 'the post is marked read with what it gave');
select is((select codes_found from internal.gift_site_feed), 1, 'and the feed counts it');

-- ------------------------------------------------- the same code in another case
insert into internal.gift_site_posts (post_id, posted_at) values ('b0000000000000000000000000000370', now());
select is(
  internal.gift_site_ingest_post('b0000000000000000000000000000370', 200,
    pg_temp.post_text('WEBCOUPON'), false, null),
  0, 'a code an officer already typed in another case is not new');
select is((select count(*)::int from public.gift_codes where lower(code) = 'webcoupon'), 1,
  'so it is on the list once');
select is(
  (select array_to_string(codes, ',') from internal.gift_site_posts
    where post_id = 'b0000000000000000000000000000370'),
  'WEBCOUPON', 'though the post still says what it gave');
select is(
  internal.gift_discord_ingest(200,
    '[{"id":"1370000000000000001","flags":2,"content":"Code: `websurpriseii`","embeds":[]}]',
    false, null),
  0, 'and the Discord feed does not add a code the site already found, in any case');
select ok(
  exists (select 1 from pg_locks
           where locktype = 'advisory' and pid = pg_backend_pid() and granted
             and classid = hashtext('gift_codes.code')::oid
             and objid = hashtext('websurpriseii')::oid and objsubid = 2),
  'checking holds a lock on the lower-cased code to commit, so the other feed waits for this one');

-- ------------------------------------- a post left waiting while the feed was off
insert into internal.gift_site_posts (post_id, posted_at)
values ('d0000000000000000000000000000370', now() - interval '10 days');
select internal.gift_site_tick();
select is(
  (select status from internal.gift_site_posts where post_id = 'd0000000000000000000000000000370'),
  'skipped', 'a post that waited past a week is skipped when the feed comes back');
select ok(
  (select inflight_request is null and inflight_post_id is null from internal.gift_site_feed),
  'and not opened: with the list not yet due, nothing is asked');

-- ----------------------------------------------- the list when nothing waits
update internal.gift_site_feed set last_polled_at = null where singleton;
select internal.gift_site_tick();
select is(
  coalesce((select inflight_post_id from internal.gift_site_feed), 'list') || ' '
    || current_setting('test.site_request', true),
  'list getsite_new.php {"lang": "en", "fromkoc": ""}',
  'with no post waiting, the tick asks for the list when it is due');

-- ------------------------------------------------------------------- failures
update internal.gift_site_feed
   set inflight_request = null, inflight_sent_at = null, inflight_post_id = null
 where singleton;
select internal.gift_site_ingest_list(200, '<html>Just a moment...</html>', false, null);
select ok(
  (select enabled and failures = 1 and last_error like '%not come back as JSON%Just a moment%'
     from internal.gift_site_feed),
  'a page that is not JSON is recorded with its start, and reading goes on');

insert into internal.gift_site_posts (post_id, posted_at) values ('c0000000000000000000000000000370', now());
select internal.gift_site_ingest_post('c0000000000000000000000000000370', 500, 'oops', false, null);
select internal.gift_site_ingest_post('c0000000000000000000000000000370', 500, 'oops', false, null);
select is(
  (select status from internal.gift_site_posts where post_id = 'c0000000000000000000000000000370'),
  'pending', 'a post that failed twice is tried again');
select internal.gift_site_ingest_post('c0000000000000000000000000000370', 500, 'oops', false, null);
select is(
  (select status from internal.gift_site_posts where post_id = 'c0000000000000000000000000000370'),
  'failed', 'and given up after three');

select internal.gift_site_failed('test');
select internal.gift_site_failed('test');
select internal.gift_site_failed('test');
select internal.gift_site_failed('test');
select ok(
  (select not enabled and halted_reason like 'Eight reads in a row failed%' from internal.gift_site_feed),
  'eight failed reads in a row stop the feed with the reason');

select internal.set_gift_site_feed_running(true);
select ok((select enabled and failures = 0 from internal.gift_site_feed),
  'turning it on again starts the count over');
select internal.gift_site_ingest_list(403, 'Forbidden', false, null);
select ok(
  (select not enabled and halted_reason like '%refused us (HTTP 403)%' from internal.gift_site_feed),
  'a refusal stops the feed at once');

-- ------------------------------------------------------- what officers see/do
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000370d01');
select throws_ok($$ select public.set_gift_site_feed_enabled(true) $$, '42501', null,
  'a member cannot turn the site feed on');
select throws_ok($$ select * from public.gift_feed_status() $$, '42501', null,
  'nor read its status');

select pg_temp.act_as('00000000-0000-4000-8000-000000370d02');
select lives_ok($$ select public.set_gift_site_feed_enabled(true) $$, 'an officer turns it on');
select is(
  (select site_enabled::text || '/' || site_codes_found || '/' || coalesce(site_halted_reason, 'none')
     from public.gift_feed_status()),
  'true/1/none', 'and sees it on, with what it found');
select lives_ok($$ select public.set_gift_site_feed_enabled(false) $$, 'and turns it off');
select throws_ok($$ select post_id from internal.gift_site_posts $$, '42501', null,
  'what the feed read cannot be read from the API');
reset role;

select is(
  (select coalesce(halted_reason, 'none') from internal.gift_site_feed where not enabled),
  'turned off by an officer', 'off by an officer says so');

-- Checked as the owner: `authenticated` cannot even resolve names in `internal`.
select ok(
  not has_function_privilege('authenticated', 'internal.gift_site_ingest_post(text, int, text, boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'internal.gift_code_add_found(text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'internal.set_gift_site_feed_running(boolean, text)', 'execute')
  and not has_function_privilege('anon', 'public.set_gift_site_feed_enabled(boolean)', 'execute')
  and not has_function_privilege('anon', 'public.gift_feed_status()', 'execute'),
  'nobody signed in runs the feed''s internals, and anon reaches none of it');

select * from finish();
rollback;
