-- 0412: the database's alerts offer their values to templates. What each
-- detector writes to vars is pinned in that detector's own test (76, 77, 261,
-- 367, 379, 397, 398); this holds the catalogue to the same names, a saved
-- template to the values, and a member's own shield test to the look only.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

-- ---------------------------------------------------------------------------
-- Fixtures: one alliance of ours, its channel, and saved shield wording.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004120a1', 580, 'ext-412', 'Placeholders', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value) values
  ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004120a1"]}');
insert into public.notification_channels (channel, webhook_url, enabled, alliance_id) values
  ('t412', 'https://discord.test/api/webhooks/412/x', true, '00000000-0000-4000-8000-0000004120a1');

insert into public.discord_message_settings
  (alliance_id, event, title_template, body_template, mention_roles, mention_everyone, color)
values
  ('00000000-0000-4000-8000-0000004120a1', 'shield_alert', '🛡 {name}: shield {status}',
   E'Ends {ends_in} ({ends_at}) at {coords}.\nSeen {seen}.',
   array['412000000000000001'], true, 255),
  ('00000000-0000-4000-8000-0000004120a1', 'member_attacked', '{name} is being hit',
   'Rally by {rally_by} {rally_at} · {attackers}', '{}', false, null);

create function pg_temp.row_(
  p_event text, p_title text, p_body text, p_vars jsonb,
  p_user text default null, p_step text default null)
returns public.notification_outbox language plpgsql as $$
declare o public.notification_outbox;
begin
  o.channel := 't412'; o.event := p_event; o.idempotency_key := 'k412';
  o.title := p_title; o.body := p_body; o.vars := p_vars;
  o.ping_user_id := p_user; o.alarm_step := p_step;
  return o;
end $$;

-- ------------------------------------------------------------ the catalogue

select is(
  (select array_agg(c.event order by c.event)
     from internal.discord_message_catalog() c
    where c.sender = 'database'
      and (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(c.sample_vars) k)
          is distinct from
          (select coalesce(array_agg(p order by p), '{}')
             from unnest(c.placeholders) p where p not in ('title', 'body'))),
  null,
  'every database alert''s sample has a value for each placeholder it offers, and no other');

select ok(
  (select bool_and(cardinality(c.placeholders) > 2)
     from internal.discord_message_catalog() c where c.sender = 'database'),
  'and every one now offers more than {title} and {body}');

select is(
  (select placeholders from internal.discord_message_catalog() where event = 'shield_alert'),
  array['title', 'body', 'name', 'status', 'ends_in', 'ends_at', 'coords', 'seen'],
  'shield_alert lists the names its detectors write');

select is(
  (select placeholders from internal.discord_message_catalog() where event = 'departures'),
  array['title', 'body', 'name', 'alliance', 'last_seen', 'power'],
  'the collector''s rows are 0410''s');

-- ------------------------------------------------------------------ helpers

select is(internal.alert_coords(580, 12, 34), '#580 X:12 Y:34', 'coordinates with the server');
select is(internal.alert_coords(null, 12, 34), 'X:12 Y:34', 'and without it');
select is(internal.alert_coords(580, null, 34), null, 'nothing without both x and y');

-- --------------------------------------------------------- a saved template

select is(
  public.discord_payload(pg_temp.row_('shield_alert', 'Shield ending — Ann', 'sender text',
    internal.shield_alert_vars('Ann_x', 'ending', '2026-12-21 12:00+00',
                               '2026-12-21 10:00+00', 580, 456, 261),
    '412000000000000099', '60')) -> 'embeds' -> 0,
  jsonb_build_object(
    'title', '🛡 Ann\_x: shield ending',
    'description', 'Ends <t:1797854400:R> (<t:1797854400:F>) at #580 X:456 Y:261.' || chr(10)
                   || 'Seen <t:1797847200:R>.',
    'color', 255),
  'a template fills from the detector''s values, the name escaped as the body escapes it');

select is(
  public.discord_payload(pg_temp.row_('member_attacked', 'Under attack — Ann', 'sender text',
    jsonb_build_object('name', 'Ann', 'rally_by', null, 'rally_at', null,
                       'attackers', 'Raider [ENM] #585 ×2'))) -> 'embeds' -> 0 ->> 'description',
  'Rally by   · Raider [ENM] #585 ×2',
  'a value the detector did not have reads as nothing, not as {rally_by}');

-- ------------------------------------------------- a member's own shield test

select is(
  public.discord_payload(pg_temp.row_('shield_alert', 'Test: shield alert — Ann',
    'This is a test.', null, '412000000000000099', 'test')),
  jsonb_build_object(
    'content', '<@412000000000000099> Test: shield alert — Ann',
    'embeds', jsonb_build_array(jsonb_build_object(
      'title', 'Test: shield alert — Ann', 'description', 'This is a test.', 'color', 255)),
    'allowed_mentions', jsonb_build_object('parse', jsonb_build_array(),
                                           'users', jsonb_build_array('412000000000000099'))),
  'a member''s test keeps its own words, takes the colour, and mentions only that member');

select ok(
  public.discord_payload(pg_temp.row_('shield_alert', 'Shield ending — Ann', 'b', null,
    '412000000000000099', '60')) -> 'allowed_mentions' -> 'roles' ? '412000000000000001'
  and public.discord_payload(pg_temp.row_('shield_alert', 'Shield ending — Ann', 'b', null,
    '412000000000000099', '60')) -> 'allowed_mentions' -> 'parse' ? 'everyone',
  'while the real alert still mentions the saved role and @everyone');

-- ---------------------------------------------------------------- the grants

select ok(
  not has_function_privilege('authenticated',
    'internal.shield_alert_vars(text, text, timestamptz, timestamptz, int, int, int)', 'execute')
  and not has_function_privilege('anon', 'internal.alert_coords(int, int, int)', 'execute')
  and not has_function_privilege('authenticated', 'internal.discord_time(timestamptz, text)', 'execute'),
  'NEGATIVE: the helpers are the database''s own');

select * from finish();
rollback;
