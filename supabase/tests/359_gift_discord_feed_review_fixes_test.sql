-- 0359: the Discord code feed keeps its place when posts arrive with no text,
-- and saving a channel or token drops the read still in the air.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

update internal.gift_discord_feed
   set last_message_id = '100000000000000000', last_error = null,
       inflight_request = null, inflight_sent_at = null
 where singleton;

-- ------------------------------------------ posts with no text: stay put
select is(
  internal.gift_discord_ingest(200,
    '[{"id":"200000000000000000","flags":2,"content":"","embeds":[]}]', false, null),
  0, 'an official post with no text gives nothing');
select is(
  (select last_message_id from internal.gift_discord_feed), '100000000000000000',
  'and the place is not moved past it');
select ok(
  (select last_error like '%Message Content Intent%' from internal.gift_discord_feed),
  'and the warning says why');

-- Intent turned on: the same post comes back with its text.
select is(
  internal.gift_discord_ingest(200,
    '[{"id":"200000000000000000","flags":2,"content":"Code: `REREAD2026`","embeds":[]}]',
    false, null),
  1, 'read again, it gives its code');
select is(
  (select coalesce(last_error, 'none') || '/' || last_message_id from internal.gift_discord_feed),
  'none/200000000000000000', 'and reading moves on, the warning gone');

-- ------------------------------- saving settings drops a read in the air
update internal.gift_discord_feed
   set inflight_request = 4242, inflight_sent_at = now(), last_polled_at = now()
 where singleton;
select lives_ok(
  $$ select internal.set_gift_discord_feed('123456789012345678', 'not-a-real-token') $$,
  'an admin saves a channel and token');
select is(
  (select coalesce(inflight_request::text, 'none') || '/' || coalesce(last_polled_at::text, 'none')
     from internal.gift_discord_feed),
  'none/none', 'and the read asked with the old settings is dropped, the next one due now');

select * from finish();
rollback;
