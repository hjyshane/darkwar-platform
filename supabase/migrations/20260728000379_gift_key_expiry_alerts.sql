-- 0379: gift key expiry alerts - when a member's Gift Center key stops
-- working, Discord says so: the member is mentioned, or the officers are told.
--
-- Owner, 2026-12-10: "gift code expire되면 디스코드로 알림". The expiry meant is
-- the member's KEY (the store login the Gift Center takes, about a week), not a
-- code's: an expired key holds that member's codes back until they link again,
-- and the only signal so far was a banner on the site (GiftKeyAlert) - which a
-- member who linked through an invite link, with no site account, never sees.
-- Owner's pick of the two ways to tell: mention the member when we can, and
-- list the rest for the officers.
--
-- WHEN A KEY HAS EXPIRED. gift_player_keys.expired_at, set by the sender when
-- the Gift Center answers 10006 for that key (0357, 0361). Nothing counts
-- days: a key is expired once it has been refused, so it surfaces while a code
-- is going out - usually many keys within the few minutes one code takes to
-- reach the alliance.
--
-- WHICH EXPIRIES ARE ANNOUNCED (internal.gift_expired_keys_unannounced):
--   * a key whose alliance still sends codes to the character - on that
--     alliance's latest roster or its saved IDs (the sender's own targets);
--   * not Left out (gift_claim_exclusions): their codes are not sent anyway;
--   * expired in the last day. Switching an alert on, or this migration
--     landing, does not post every key that ever ran out;
--   * not a VN-store key refused within a day of being saved. That is the
--     Gift Center not taking VN keys (0361), and linking again cannot help;
--   * once per expiry: internal.gift_key_expiry_notices remembers each one
--     announced, by its expired_at. A key saved again clears expired_at
--     (every save path does), so its next expiry is a new one.
--
-- WHO IS TOLD, each minute in alerts-detect:
--   1. 'gift_key_expired': the member, mentioned in the key's alliance's
--      channel for it, when the character is linked to an account with a
--      Discord id (internal.discord_user_id, 0367: proved by Discord's OAuth).
--      Straight away.
--   2. 'gift_key_expired_officers': every expiry step 1 did not mention - no
--      site account (an invite-link key), no Discord linked, or step 1
--      switched off - as one list per alliance with the reason beside each
--      name. It waits for 15 quiet minutes after the newest expiry, so one
--      code going out makes one message, not one per key; an expiry an hour
--      old goes out regardless, so a steady trickle cannot hold it forever.
--      An expiry with this switched off is left unannounced, so it is still
--      listed if the switch comes on within the day.
--
-- Both are database-owned (pg_net, 0324): added to database_owned_events and
-- to DATABASE_OWNED in notify/worker.py. An older dw-notify still running
-- would send them a second time, so it is restarted before either is switched
-- on (docs/runbooks/gift-codes.md). Both are off until an admin picks a
-- channel under Settings › Notifications.
--
-- Not here: a reminder the day BEFORE a key expires (nothing knows the date -
-- the store does not say how long a login lasts, and we have not measured it),
-- repeating while a key stays expired, direct messages, and a per-member
-- opt-out.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253); there are none here.

-- --------------------------------------------------------- what was announced

create table internal.gift_key_expiry_notices (
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade,
  game_uid bigint not null,
  -- The expiry this was about: gift_player_keys.expired_at at the time.
  expired_at timestamptz not null,
  how text not null check (how in ('mentioned', 'listed')),
  noticed_at timestamptz not null default now(),
  primary key (alliance_id, game_uid, expired_at)
);

comment on table internal.gift_key_expiry_notices is
  'Each Gift Center key expiry already announced in Discord (0379): the member '
  'mentioned, or listed for the officers. One row per expiry, so none is said twice.';

-- --------------------------------------------------------------- the candidates

-- Expired keys not announced yet, one row per key, with the name the alliance
-- knows the character by and the account it is linked to (if any).
create function internal.gift_expired_keys_unannounced()
returns table (
  alliance_id uuid, game_uid bigint, expired_at timestamptz, name text,
  player_id uuid, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select k.alliance_id,
         k.game_uid,
         k.expired_at,
         coalesce(nullif(btrim(r.name), ''), nullif(btrim(e.label), ''),
                  nullif(btrim(p.current_name), ''), 'UID ' || k.game_uid::text),
         p.player_id,
         up.user_id
    from public.gift_player_keys k
    join public.alliances a on a.alliance_id = k.alliance_id and a.is_own
    left join public.alliance_roster_latest r
      on r.alliance_id = k.alliance_id and r.game_uid = k.game_uid
    left join public.gift_extra_players e
      on e.alliance_id = k.alliance_id and e.game_uid = k.game_uid
    left join public.players p on p.game_uid = k.game_uid
    left join public.user_players up on up.player_id = p.player_id
   where k.expired_at is not null
     and k.expired_at > now() - interval '1 day'
     -- Somebody this alliance still sends codes to.
     and (r.game_uid is not null or e.game_uid is not null)
     and not exists (
       select 1 from public.gift_claim_exclusions x
        where x.alliance_id = k.alliance_id and x.game_uid = k.game_uid)
     -- A VN key refused on its first day: the Gift Center may not take VN keys
     -- at all (0361). Linking again would not help, so nobody is asked to.
     and not (k.store = 'vn' and k.expired_at < k.updated_at + interval '1 day')
     and not exists (
       select 1 from internal.gift_key_expiry_notices n
        where n.alliance_id = k.alliance_id
          and n.game_uid = k.game_uid
          and n.expired_at = k.expired_at);
$$;

-- ------------------------------------------------------------------ the words

-- Where a member links a key again. The site's address is fixed (the deploy job
-- checks it); the route is ACCOUNT_GIFT_KEY in apps/dashboard/src/lib/route.ts.
create function internal.gift_key_link()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'https://cbfw.us/#/account/gift-key'
$$;

-- shield_alert_name (0367) escapes Discord markdown; its fallback never shows
-- here, because a candidate's name is never null.
create function internal.gift_key_expired_title(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select left('Gift Center key expired — ' || internal.shield_alert_name(p_name), 256)
$$;

create function internal.gift_key_expired_body(p_name text, p_expired_at timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select internal.shield_alert_name(p_name) || '''s Gift Center key stopped working <t:'
    || extract(epoch from p_expired_at)::bigint || ':R>, so gift codes for this '
    || 'character are waiting.' || chr(10)
    || '[Link it again](' || internal.gift_key_link() || '): show the QR there and '
    || 'scan it in the game (Settings › Scan). Codes that are still live go out by '
    || 'themselves once it is linked.'
$$;

-- One line of the officers' list.
create function internal.gift_key_expired_line(p_name text, p_user_id uuid, p_discord_id text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '• ' || internal.shield_alert_name(p_name)
    || case
         when p_user_id is null then ' — no site account'
         when p_discord_id is null then ' — Discord not linked'
         else ''
       end
$$;

-- -------------------------------------------------------------- the detector

create function internal.detect_gift_key_expiry()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mentioned int := 0;
  v_listed int := 0;
begin
  -- 1. The member, mentioned, wherever the alliance routes it.
  with due as materialized (
    select x.*,
           internal.alert_channel('gift_key_expired', x.alliance_id) as channel,
           internal.discord_user_id(x.user_id) as discord_id
      from internal.gift_expired_keys_unannounced() x
  ),
  ready as materialized (
    select * from due d where d.channel is not null and d.discord_id is not null
  ),
  noted as (
    insert into internal.gift_key_expiry_notices (alliance_id, game_uid, expired_at, how)
    select r.alliance_id, r.game_uid, r.expired_at, 'mentioned' from ready r
    on conflict do nothing
    returning alliance_id, game_uid, expired_at
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_id, player_id,
     anchor_at, expires_at)
  select r.channel,
         'gift_key_expired',
         'gift_key_expired:' || r.alliance_id || ':' || r.game_uid || ':'
           || extract(epoch from r.expired_at)::bigint,
         internal.gift_key_expired_title(r.name),
         internal.gift_key_expired_body(r.name, r.expired_at),
         r.discord_id,
         r.player_id,
         r.expired_at,
         now() + interval '1 day'
    from ready r
    join noted n
      on n.alliance_id = r.alliance_id and n.game_uid = r.game_uid
     and n.expired_at = r.expired_at
  on conflict (idempotency_key) do nothing;

  get diagnostics v_mentioned = row_count;

  -- 2. Everything step 1 left, as one list per alliance, once it is quiet.
  -- A separate statement, so step 1's notices are already visible here.
  with pending as materialized (
    select x.*,
           internal.alert_channel('gift_key_expired_officers', x.alliance_id) as channel,
           internal.discord_user_id(x.user_id) as discord_id
      from internal.gift_expired_keys_unannounced() x
  ),
  settled as materialized (
    select p.alliance_id
      from pending p
     group by p.alliance_id
    having max(p.expired_at) <= now() - interval '15 minutes'
        or min(p.expired_at) <= now() - interval '1 hour'
  ),
  batch as materialized (
    select p.*
      from pending p
      join settled s on s.alliance_id = p.alliance_id
     where p.channel is not null
  ),
  noted as (
    insert into internal.gift_key_expiry_notices (alliance_id, game_uid, expired_at, how)
    select b.alliance_id, b.game_uid, b.expired_at, 'listed' from batch b
    on conflict do nothing
    returning alliance_id, game_uid, expired_at
  ),
  lists as (
    select b.alliance_id,
           min(b.channel) as channel,
           count(*) as people,
           max(b.expired_at) as newest,
           (array_agg(internal.gift_key_expired_line(b.name, b.user_id, b.discord_id)
                      order by lower(b.name), b.game_uid))[1:30] as lines
      from batch b
      join noted n
        on n.alliance_id = b.alliance_id and n.game_uid = b.game_uid
       and n.expired_at = b.expired_at
     group by b.alliance_id
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, anchor_at, expires_at)
  select l.channel,
         'gift_key_expired_officers',
         'gift_key_expired_officers:' || l.alliance_id || ':'
           || extract(epoch from l.newest)::bigint || ':' || l.people,
         'Gift Center keys expired — ' || l.people
           || case when l.people = 1 then ' member' else ' members' end || ' to remind',
         'These keys stopped working and nobody was mentioned for them, so their gift '
           || 'codes are waiting:' || chr(10)
           || array_to_string(l.lines, chr(10))
           || case when l.people > 30
                   then chr(10) || '…and ' || (l.people - 30) || ' more.' else '' end
           || chr(10) || chr(10)
           || 'Send each a new invite link (Gift codes › Members), or ask them to scan '
           || 'the QR again at ' || internal.gift_key_link() || '.',
         l.newest,
         now() + interval '1 day'
    from lists l
  on conflict (idempotency_key) do nothing;

  get diagnostics v_listed = row_count;
  return v_mentioned + v_listed;
end;
$$;

comment on function internal.detect_gift_key_expiry() is
  'Announces Gift Center key expiries from the last day (0379): the member mentioned '
  '(gift_key_expired) when Discord is linked, the rest listed for the officers '
  '(gift_key_expired_officers) after 15 quiet minutes. Each expiry once.';

-- ------------------------------------------------------------- the deliverer

-- 0367's list, two longer. The same list as DATABASE_OWNED in
-- services/collector/.../notify/worker.py.
create or replace function internal.database_owned_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['sync_stalled', 'player_claim', 'new_signup', 'schedule_reminder',
               'disk_high', 'shield_alert', 'gift_key_expired',
               'gift_key_expired_officers']::text[]
$$;

-- ------------------------------------------------------------------ grants

revoke all on internal.gift_key_expiry_notices from public, anon, authenticated;
grant all on internal.gift_key_expiry_notices to service_role;

revoke execute on function internal.gift_expired_keys_unannounced() from public, anon, authenticated;
revoke execute on function internal.gift_key_link() from public, anon, authenticated;
revoke execute on function internal.gift_key_expired_title(text) from public, anon, authenticated;
revoke execute on function internal.gift_key_expired_body(text, timestamptz)
  from public, anon, authenticated;
revoke execute on function internal.gift_key_expired_line(text, uuid, text)
  from public, anon, authenticated;
revoke execute on function internal.detect_gift_key_expiry() from public, anon, authenticated;

-- ------------------------------------------------------------------- clock
-- 0367's minute tick, one detector longer, delivery still last so a row queued
-- this tick leaves this tick.
select cron.unschedule('alerts-detect');

select cron.schedule(
  'alerts-detect',
  '* * * * *',
  $$ select internal.detect_sync_stalled(),
            internal.detect_player_claims(),
            internal.detect_new_signups(),
            internal.detect_schedule_reminders(),
            internal.detect_shield_alerts(),
            internal.detect_gift_key_expiry(),
            internal.deliver_owned_alerts(); $$);
