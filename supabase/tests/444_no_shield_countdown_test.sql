-- 0444: the end time a map tile carries is said to nobody. The detectors that went by it
-- are gone from the database and from the ticks; what is left tells a loss that was seen.
-- The kept ones are tested where they were: 367, 398, 412, 418, 423, 426.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

select hasnt_function('internal', 'detect_shield_alerts', 'no Discord alert before a shield''s end');
select hasnt_function('internal', 'detect_push_shield_ending', 'nor a push');
select hasnt_function('internal', 'shield_alert_body', 'nor the text that named the end');

-- A tick that names a dropped step would only write a failure: look for one.
select internal.alerts_tick(), internal.kill_day_tick(), internal.push_tick();
select is_empty(
  $$ select step from internal.step_failures where step like '%shield%' $$,
  'the ticks call none of them');
select is_empty(
  $$ select p.proname from pg_proc p
      where p.pronamespace = 'internal'::regnamespace
        and p.prosrc ~ 'enemy_ending|enemy_ended|told_ending_at'
        and p.proname <> 'push_topic' $$,
  'nothing writes a warning for an enemy shield''s end');

select ok(
  (select c.sample_body not like '%:F>%' and c.sample_title = 'Shield down — Ann'
          and not c.sample_vars ?| array['ends_in', 'ends_at']
     from internal.discord_message_catalog() c where c.event = 'shield_alert'),
  'the sample an officer edits against names no end');
select cmp_ok((select count(*) from internal.discord_message_catalog()), '>=', 17::bigint,
  'and the other messages are all still there');

select ok(
  not has_function_privilege('anon',
    'internal.shield_test_body(text, timestamptz, integer, integer, integer)', 'execute')
  and not has_function_privilege('authenticated',
    'internal.shield_test_body(text, timestamptz, integer, integer, integer)', 'execute'),
  'NEGATIVE: the test message''s text helper is the database''s own');

select * from finish();
rollback;
