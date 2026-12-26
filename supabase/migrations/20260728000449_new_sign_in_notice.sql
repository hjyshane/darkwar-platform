-- 0449: new_sign_in_notice - an account that is opened with the game says so to
-- its owner, in its messages and on the phones that have alerts on.
--
-- Signing in with the game (0365) asks for no password and sends no mail, so
-- until now nothing told the owner that it had happened. The message says which
-- character was used, and that Sign out ends the sign-in on every device.
--
-- WHEN. Each time a scan opens an account that already existed. Not when the
-- game makes one (its owner is looking at it), and not for a refused scan.
--
-- IT CANNOT BE SWITCHED OFF. The kind has no topic (push_topic gives null), so
-- push_mutes (0419) does not hold it back: whoever is signed in could mute it.
--
-- WHERE. A trigger on the ticket, so game_login_resolve (0438) stays as it is,
-- and the notice is written with the sign-in or not at all. Calling the push
-- function is not part of that: push_kick (0418) only warns when it fails, and
-- the next minute calls again.
--
-- The words are kept in English and the page translates them by the audience
-- 'sign_in', with the character as the sender's name.

alter table internal.messages drop constraint messages_audience_check;
alter table internal.messages add constraint messages_audience_check
  check (audience in ('alliance', 'ranks', 'players', 'site', 'reply', 'sign_in'));

-- 0425's list and sign_in.
alter table internal.push_messages drop constraint push_messages_kind_check;
alter table internal.push_messages add constraint push_messages_kind_check
  check (kind in ('rally', 'attack', 'shield_ending', 'shield_down', 'test', 'gift_key',
                  'notice', 'guide', 'message', 'news', 'enemy_ending', 'enemy_down',
                  'enemy_moved', 'enemy_scan',
                  'sign_in'));

create function internal.game_login_notice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_id uuid;
begin
  if new.user_id is null then
    return null;
  end if;
  v_name := coalesce(
    (select nullif(btrim(p.current_name), '') from public.players p
      where p.game_uid = new.game_uid limit 1),
    'UID ' || new.game_uid::text);

  insert into internal.messages (audience, title, body, link, sender_name)
  values ('sign_in', 'New sign-in with the game',
          'Your account was opened by scanning a QR in the game. Not you? Press Sign out: '
          'every device is signed out within the hour. Never scan a QR somebody sends you.',
          '#/account/sign-in', v_name)
  returning message_id into v_id;
  insert into internal.message_recipients (message_id, user_id) values (v_id, new.user_id);

  insert into internal.push_messages (user_id, kind, idempotency_key, data, expires_at)
  select new.user_id, 'sign_in', 'sign_in:' || v_id,
         jsonb_build_object('name', v_name, 'id', v_id, 'url', '#/messages'),
         now() + interval '1 day'
   where exists (select 1 from internal.push_subscriptions s where s.user_id = new.user_id);
  perform internal.push_kick();
  return null;
end;
$$;

revoke execute on function internal.game_login_notice() from public, anon, authenticated;

create trigger game_login_notice
  after update on internal.game_login_tickets
  for each row
  when (new.outcome = 'existing' and old.outcome is distinct from new.outcome)
  execute function internal.game_login_notice();

comment on function internal.game_login_notice() is
  'Tells an account''s owner that it was opened with the game (0449): a message, and a push '
  'to the devices with alerts on.';
