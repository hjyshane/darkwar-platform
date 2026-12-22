-- 0419: messages - every account gets a box of messages received and sent, and
-- each one is pushed to the phone; a notice or guide can be pushed as it is
-- posted, and an expired Gift Center key says so.
--
-- Owner, 2026-12-22, on top of 0418 (web push). In-game messages raise no
-- notification on a phone; these do. And a notification is gone once swiped away,
-- so the words are kept in the box for 30 days.
--
-- WHAT IS NEW, by kind of push:
--   * gift_key  the member's own key stopped working (0379's rule for which
--               expiries count), once per expiry, whether or not Discord said so;
--   * notice, guide  a post, once per account, when its writer ticks it;
--   * message   an officer's words to the alliance, to some ranks, or to chosen
--               members (`push.send`: officers and admins by default), and a
--               reply to one, which anybody who received it may write;
--   * news      an admin's words to every account in every alliance: the site
--               belongs to all of them.
--
-- THE BOX AND THE PUSH ARE TWO THINGS. A message goes to every account it is
-- for; the push only to those with a device on. So a member who never turned
-- alerts on still finds it on the site, and the writer is told both numbers.
--
-- WHO MAY SAY NO. Every kind has a topic, and a member can switch a topic's
-- PUSH off (push_mutes) without losing the others: a member tired of news must
-- not have to give up the attack alarm to be rid of it. One trigger applies it,
-- so a kind added later cannot forget to. The box still gets the message.
--
-- WHO IS "THE ALLIANCE": accounts with a membership in it, and accounts whose
-- character is on its latest roster.
--
-- WHO READS WHAT: the sender and the people it went to, nobody else. Not other
-- officers and not admins; the tables are in `internal`, which the API does not
-- serve, and the functions answer about the caller only.
--
-- Not here: a member starting a conversation (they may reply), pictures,
-- scheduling, group threads.
--
-- Every UPDATE and DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------- the capability

insert into public.capabilities (capability, label, description, sort_order) values
  ('push.send', 'Send messages',
   'Write to the alliance''s members, or some of them. It is pushed to their phones.', 160);

insert into public.role_permissions (role, capability, allowed)
select r.role, 'push.send', r.role in ('officer', 'admin')
from (values ('viewer'::public.app_role), ('member'), ('officer'), ('admin')) as r(role);

-- ------------------------------------------------------------------ tables

alter table internal.push_messages drop constraint push_messages_kind_check;
alter table internal.push_messages add constraint push_messages_kind_check
  check (kind in ('rally', 'attack', 'shield_ending', 'shield_down', 'test',
                  'gift_key', 'notice', 'guide', 'message', 'news'));

create table internal.push_mutes (
  user_id uuid not null references auth.users (id) on delete cascade,
  topic text not null check (topic in ('base', 'gift_key', 'posts', 'messages', 'news')),
  primary key (user_id, topic)
);

create table internal.messages (
  message_id uuid primary key default gen_random_uuid(),
  -- Null: everybody on the site (news).
  alliance_id uuid references public.alliances (alliance_id) on delete cascade,
  audience text not null check (audience in ('alliance', 'ranks', 'players', 'site', 'reply')),
  ranks int[],
  -- Whom it names, for the sender's own list: chosen members, or the one replied to.
  to_names text[],
  title text not null,
  body text not null,
  link text,
  sent_by uuid references auth.users (id) on delete set null,
  sender_name text not null,
  sent_at timestamptz not null default now()
);
create index messages_sender_idx on internal.messages (sent_by, sent_at desc);
create index messages_alliance_idx on internal.messages (alliance_id);
create index messages_sent_idx on internal.messages (sent_at);

create table internal.message_recipients (
  message_id uuid not null references internal.messages (message_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  read_at timestamptz,
  primary key (message_id, user_id)
);
create index message_recipients_user_idx on internal.message_recipients (user_id, read_at);

-- Which posts an account was pushed, for good: push_messages is a queue, emptied
-- after 14 days, and "once" has no such end.
create table internal.post_pushes (
  board text not null,
  post_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  pushed_at timestamptz not null default now(),
  primary key (board, post_id, user_id)
);
create index post_pushes_user_idx on internal.post_pushes (user_id);

alter table internal.post_pushes enable row level security;
alter table internal.push_mutes enable row level security;
alter table internal.messages enable row level security;
alter table internal.message_recipients enable row level security;
revoke all on internal.push_mutes, internal.messages, internal.message_recipients,
  internal.post_pushes
  from public, anon, authenticated;

-- ------------------------------------------------------------------- topics

create function internal.push_topic(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_kind in ('rally', 'attack', 'shield_ending', 'shield_down') then 'base'
    when p_kind in ('notice', 'guide') then 'posts'
    when p_kind = 'gift_key' then 'gift_key'
    when p_kind = 'message' then 'messages'
    when p_kind = 'news' then 'news'
  end
$$;

-- A muted topic is not written at all. A test has no topic and always goes.
create function internal.push_respect_mute()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from internal.push_mutes x
              where x.user_id = new.user_id and x.topic = internal.push_topic(new.kind)) then
    return null;
  end if;
  return new;
end;
$$;

create trigger push_messages_respect_mute
  before insert on internal.push_messages
  for each row execute function internal.push_respect_mute();

-- -------------------------------------------------------- an expired gift key

-- 0379's candidates without "not announced yet", so Discord and push agree on
-- which expiries count and each keeps its own record of having said it.
create function internal.gift_expired_keys()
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
     and (r.game_uid is not null or e.game_uid is not null)
     and not exists (
       select 1 from public.gift_claim_exclusions x
        where x.alliance_id = k.alliance_id and x.game_uid = k.game_uid)
     and not (k.store = 'vn' and k.expired_at < k.updated_at + interval '1 day')
$$;

create or replace function internal.gift_expired_keys_unannounced()
returns table (
  alliance_id uuid, game_uid bigint, expired_at timestamptz, name text,
  player_id uuid, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select k.alliance_id, k.game_uid, k.expired_at, k.name, k.player_id, k.user_id
    from internal.gift_expired_keys() k
   where not exists (
     select 1 from internal.gift_key_expiry_notices n
      where n.alliance_id = k.alliance_id
        and n.game_uid = k.game_uid
        and n.expired_at = k.expired_at)
$$;

create function internal.detect_push_gift_keys()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  insert into internal.push_messages
    (user_id, player_id, kind, idempotency_key, data, anchor_at, expires_at)
  select k.user_id, k.player_id, 'gift_key',
         'gift_key:' || k.alliance_id || ':' || k.game_uid || ':'
           || extract(epoch from k.expired_at)::bigint,
         jsonb_build_object('name', k.name, 'url', internal.page_of('#/account/gift-key', k.alliance_id)),
         k.expired_at, now() + interval '1 day'
    from internal.gift_expired_keys() k
   where exists (select 1 from internal.push_subscriptions s where s.user_id = k.user_id)
  on conflict (idempotency_key) do nothing;
  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

create or replace function internal.push_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Kept 30 days (owner, 2026-12-22), devices or not.
  delete from internal.messages x where x.sent_at < now() - interval '30 days';
  if not exists (select 1 from internal.push_subscriptions) then
    return;
  end if;
  delete from internal.push_messages m where m.created_at < now() - interval '14 days';
  perform internal.detect_push_attacks();
  perform internal.detect_push_shield_ending();
  perform internal.detect_push_shield_down();
  perform internal.detect_push_gift_keys();
  perform internal.push_kick();
end;
$$;

-- ---------------------------------------------------------------- audiences

-- Whether a push of this topic would reach the account.
create function internal.push_listens(p_user uuid, p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from internal.push_subscriptions s where s.user_id = p_user)
     and not exists (select 1 from internal.push_mutes x
                      where x.user_id = p_user and x.topic = p_topic)
$$;

create function internal.alliance_accounts(p_alliance uuid)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id from public.alliance_memberships m where m.alliance_id = p_alliance
  union
  select up.user_id
    from public.alliance_roster_latest r
    join public.user_players up on up.player_id = r.player_id
   where r.alliance_id = p_alliance
$$;

-- A page's address, with the alliance it is a page OF. Somebody in two alliances
-- may have the other one open, and its rows are hidden from there (0194); the
-- site switches to this one first (allianceLink.ts).
create function internal.page_of(p_url text, p_alliance uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_url || case when p_alliance is null then ''
                       when p_url like '%?%' then '&alliance=' || p_alliance
                       else '?alliance=' || p_alliance end
$$;

-- Everybody somebody has let in: a role, or a membership.
create function internal.site_accounts()
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select u.user_id from public.app_users u
   where u.role in ('community', 'member', 'officer', 'admin')
      or exists (select 1 from public.alliance_memberships m where m.user_id = u.user_id)
$$;

-- How many it is for and how many phones will say so, for the labels.
create function public.push_reach()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
begin
  -- Everybody push_post or send_message would let in.
  if not (public.has_permission('push.send')
          or public.has_permission('announcement.write')
          or public.has_permission('announcement.edit')
          or public.has_permission('guide.write')
          or public.has_permission('guide.edit')) then
    raise exception 'sending a push needs an officer' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'posts', count(*) filter (where internal.push_listens(a.user_id, 'posts')),
      'alliance', count(*),
      'alliance_alerts', count(*) filter (where internal.push_listens(a.user_id, 'messages')))
      from internal.alliance_accounts(v_alliance) a)
    || case when public.current_app_role() = 'admin' then (
         select jsonb_build_object(
           'site', count(*),
           'site_alerts', count(*) filter (where internal.push_listens(a.user_id, 'news')))
           from internal.site_accounts() a)
       else '{"site": null, "site_alerts": null}'::jsonb end;
end;
$$;

-- The roster to choose from: one row per member, whether they have an account
-- here to receive it, and whether their phone will say so.
create function public.push_roster()
returns table (player_id uuid, name text, member_rank int, has_account boolean, alerts boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('push.send') then
    raise exception 'sending a message needs an officer' using errcode = '42501';
  end if;
  return query
    select r.player_id, coalesce(r.name, r.game_uid::text)::text, r.member_rank::int,
           up.user_id is not null, coalesce(internal.push_listens(up.user_id, 'messages'), false)
      from public.alliance_roster_latest r
      left join public.user_players up on up.player_id = r.player_id
     where r.alliance_id = public.active_alliance() and r.player_id is not null
     order by r.member_rank desc nulls last, r.name;
end;
$$;

-- ------------------------------------------------------------------ sending

-- A post that is up, once: pressed again it reaches only those who turned
-- alerts on since. Returns how many it went to.
create function public.push_post(p_board text, p_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_title text;
  v_written int;
begin
  if p_board = 'notices' then
    if not (public.has_permission('announcement.write')
            or public.has_permission('announcement.edit')) then
      raise exception 'pushing a notice needs the notice capability' using errcode = '42501';
    end if;
    select a.title into v_title from public.announcements a
     where a.announcement_id = p_id and a.published_at is not null and a.archived_at is null
       and coalesce(a.alliance_id, public.primary_own_alliance()) = v_alliance;
  elsif p_board = 'guides' then
    if not (public.has_permission('guide.write') or public.has_permission('guide.edit')) then
      raise exception 'pushing a guide needs the guide capability' using errcode = '42501';
    end if;
    select g.title into v_title from public.guides g
     where g.guide_id = p_id and g.published_at is not null and g.archived_at is null
       and coalesce(g.alliance_id, public.primary_own_alliance()) = v_alliance;
  else
    raise exception 'no such board' using errcode = '22023';
  end if;
  if v_title is null then
    raise exception 'that post is not up' using errcode = 'P0002';
  end if;

  with told as (
    insert into internal.post_pushes (board, post_id, user_id)
    select p_board, p_id, p.user_id
      from internal.alliance_accounts(v_alliance) p
     where internal.push_listens(p.user_id, 'posts')
    on conflict do nothing
    returning user_id)
  insert into internal.push_messages (user_id, kind, idempotency_key, data, expires_at)
  select p.user_id,
         case p_board when 'notices' then 'notice' else 'guide' end,
         p_board || ':' || p_id || ':' || p.user_id,
         jsonb_build_object('name', left(v_title, 200), 'url', internal.page_of('#/' || p_board || '/' || p_id, v_alliance)),
         now() + interval '1 day'
    from told p
  on conflict (idempotency_key) do nothing;
  get diagnostics v_written = row_count;
  perform internal.push_kick();
  return v_written;
end;
$$;

-- Write one message down for its people and push it to those who take pushes.
-- The callers below have checked who may send what to whom.
create function internal.post_message(
  p_audience text, p_alliance uuid, p_title text, p_body text, p_link text,
  p_ranks int[], p_to_names text[], p_users uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_name text;
  v_id uuid;
  v_people int;
  v_alerts int;
begin
  if length(v_title) not between 1 and 80 or length(v_body) not between 1 and 300 then
    raise exception 'a title of up to 80 letters and a text of up to 300' using errcode = '22023';
  end if;
  -- A page of this site only: a push that opens somewhere else is a phishing tool.
  if v_link is not null and v_link !~ '^#/[A-Za-z0-9/_?=&.-]{0,200}$' then
    raise exception 'the link must be a page of this site' using errcode = '22023';
  end if;
  v_link := internal.page_of(v_link, p_alliance);
  if coalesce(cardinality(p_users), 0) = 0 then
    raise exception 'nobody there has an account' using errcode = '22023';
  end if;
  -- The same words twice in two minutes is a double tap.
  if exists (select 1 from internal.messages m
              where m.sent_by = v_uid and m.title = v_title and m.body = v_body
                and m.sent_at > now() - interval '2 minutes') then
    raise exception 'this message was just sent' using errcode = '23505';
  end if;

  select coalesce(nullif(btrim(p.current_name), ''), nullif(btrim(u.display_name), ''))
    into v_name
    from public.app_users u
    left join public.players p on p.player_id = u.player_id
   where u.user_id = v_uid;
  v_name := coalesce(v_name, 'Officer');

  insert into internal.messages
    (alliance_id, audience, ranks, to_names, title, body, link, sent_by, sender_name)
  values (p_alliance, p_audience, p_ranks, p_to_names, v_title, v_body, v_link, v_uid, v_name)
  returning message_id into v_id;

  insert into internal.message_recipients (message_id, user_id)
  select v_id, u from unnest(p_users) u
  on conflict do nothing;
  get diagnostics v_people = row_count;

  insert into internal.push_messages (user_id, kind, idempotency_key, data, expires_at)
  select r.user_id,
         case when p_audience = 'site' then 'news' else 'message' end,
         'message:' || v_id || ':' || r.user_id,
         jsonb_build_object('name', v_title, 'by', v_body, 'from', v_name,
                            'id', v_id, 'url', coalesce(v_link, '#/messages')),
         now() + interval '1 day'
    from internal.message_recipients r
   where r.message_id = v_id
     and exists (select 1 from internal.push_subscriptions s where s.user_id = r.user_id);
  get diagnostics v_alerts = row_count;

  perform internal.push_kick();
  return jsonb_build_object('people', v_people, 'alerts', v_alerts);
end;
$$;

-- p_to: alliance, ranks (p_ranks), players (p_players), or site (admins: news to
-- everybody). Returns {people, alerts}.
create function public.send_message(
  p_to text, p_title text, p_body text, p_link text default null,
  p_ranks int[] default null, p_players uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_users uuid[];
  v_names text[];
begin
  if p_to = 'site' then
    if public.current_app_role() <> 'admin' then
      raise exception 'news to everybody needs an admin' using errcode = '42501';
    end if;
    select array_agg(a.user_id) into v_users from internal.site_accounts() a;
  elsif p_to in ('alliance', 'ranks', 'players') then
    if not public.has_permission('push.send') then
      raise exception 'sending a message needs an officer' using errcode = '42501';
    end if;
    if p_to = 'alliance' then
      select array_agg(a.user_id) into v_users from internal.alliance_accounts(v_alliance) a;
    else
      select array_agg(distinct up.user_id),
             case when p_to = 'players'
                  then array_agg(coalesce(r.name, r.game_uid::text) order by r.name) end
        into v_users, v_names
        from public.alliance_roster_latest r
        join public.user_players up on up.player_id = r.player_id
       where r.alliance_id = v_alliance
         and ((p_to = 'ranks' and r.member_rank = any (p_ranks))
           or (p_to = 'players' and r.player_id = any (p_players)));
    end if;
  else
    raise exception 'no such audience' using errcode = '22023';
  end if;
  return internal.post_message(
    p_to, case when p_to = 'site' then null else v_alliance end,
    p_title, p_body, p_link, case when p_to = 'ranks' then p_ranks end, v_names, v_users);
end;
$$;

-- Answer a message the caller received. It goes to its sender alone.
create function public.reply_message(p_message_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from internal.messages;
begin
  select m.* into v_from
    from internal.messages m
    join internal.message_recipients r on r.message_id = m.message_id
   where m.message_id = p_message_id and r.user_id = auth.uid()
     and m.sent_by is not null and m.sent_by <> auth.uid();
  if v_from.message_id is null then
    raise exception 'there is nobody to reply to' using errcode = 'P0002';
  end if;
  return internal.post_message(
    'reply', v_from.alliance_id,
    case when v_from.title like 'Re: %' then v_from.title
         else left('Re: ' || v_from.title, 80) end,
    p_body, null, null, array[v_from.sender_name], array[v_from.sent_by]);
end;
$$;

-- ------------------------------------------------------------------ the box

-- p_box: 'in' or 'out'. 200 at most, one row per message. Unread ones come before
-- the cut, so opening the box always clears some of what the badge counts.
create function public.my_messages(p_box text default 'in')
returns table (
  message_id uuid, title text, body text, link text, sender_name text, audience text,
  ranks int[], to_names text[], sent_at timestamptz, read_at timestamptz,
  may_reply boolean, people int, people_read int)
language sql
stable
security definer
set search_path = ''
as $$
  select * from (select * from (
    select m.message_id, m.title, m.body, m.link, m.sender_name, m.audience,
           null::int[], null::text[], m.sent_at, r.read_at,
           m.sent_by is not null and m.sent_by <> auth.uid(), null::int, null::int
      from internal.message_recipients r
      join internal.messages m on m.message_id = r.message_id
     where p_box = 'in' and r.user_id = auth.uid()
       and m.sent_at > now() - interval '30 days'
    union all
    select m.message_id, m.title, m.body, m.link, m.sender_name, m.audience,
           m.ranks, m.to_names, m.sent_at, null::timestamptz, false, c.people, c.people_read
      from internal.messages m
      cross join lateral (
        select count(*)::int as people, count(r.read_at)::int as people_read
          from internal.message_recipients r where r.message_id = m.message_id) c
     where p_box = 'out' and m.sent_by = auth.uid()
       and m.sent_at > now() - interval '30 days'
  ) box
  order by (box.read_at is null) desc, box.sent_at desc
  limit 200) shown
  order by shown.sent_at desc
$$;

create function public.my_unread_messages()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
    from internal.message_recipients r
    join internal.messages m on m.message_id = r.message_id
   where r.user_id = auth.uid() and r.read_at is null
     and m.sent_at > now() - interval '30 days'
$$;

create function public.read_messages(p_message_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update internal.message_recipients r set read_at = now()
   where r.user_id = auth.uid() and r.read_at is null and r.message_id = any (p_message_ids);
$$;

-- -------------------------------------------------------------- the member

create function public.set_push_topic(p_topic text, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_on then
    delete from internal.push_mutes x where x.user_id = auth.uid() and x.topic = p_topic;
  else
    insert into internal.push_mutes (user_id, topic) values (auth.uid(), p_topic)
    on conflict do nothing;
  end if;
end;
$$;

create or replace function public.my_push_status(p_endpoint text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'on', exists (select 1 from internal.push_subscriptions s
                   where s.user_id = auth.uid() and s.endpoint = p_endpoint),
    'last_error', (select s.last_error from internal.push_subscriptions s
                    where s.user_id = auth.uid() and s.endpoint = p_endpoint),
    'muted', coalesce((select jsonb_agg(x.topic order by x.topic) from internal.push_mutes x
                        where x.user_id = auth.uid()), '[]'::jsonb),
    'characters', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', coalesce(p.current_name, p.game_uid::text),
               'on_roster', internal.shield_alert_alliance(p.player_id) is not null)
             order by p.current_name, p.player_id)
        from public.user_players up
        join public.players p on p.player_id = up.player_id
       where up.user_id = auth.uid()), '[]'::jsonb))
$$;

comment on function public.push_reach() is
  'How many accounts a message is for and how many phones will say so (0419).';
comment on function public.push_roster() is
  'The alliance''s members, whether each has an account and has alerts on (0419).';
comment on function public.push_post(text, uuid) is
  'Pushes a posted notice or guide to the alliance, once per account (0419).';
comment on function public.send_message(text, text, text, text, int[], uuid[]) is
  'Sends a message to the alliance, some ranks, chosen members, or (admins) the site (0419).';
comment on function public.reply_message(uuid, text) is
  'Replies to a message the caller received, to its sender alone (0419).';
comment on function public.my_messages(text) is
  'The caller''s messages of the last 30 days: received (in) or sent (out) (0419).';
comment on function public.my_unread_messages() is
  'How many received messages the caller has not opened (0419).';
comment on function public.read_messages(uuid[]) is
  'Marks the caller''s received messages read (0419).';
comment on function public.set_push_topic(text, boolean) is
  'Turns one topic of push alerts on or off for the caller, on every device (0419).';

-- ------------------------------------------------------------------ grants

revoke execute on function internal.push_topic(text) from public, anon, authenticated;
revoke execute on function internal.push_respect_mute() from public, anon, authenticated;
revoke execute on function internal.gift_expired_keys() from public, anon, authenticated;
revoke execute on function internal.detect_push_gift_keys() from public, anon, authenticated;
revoke execute on function internal.push_listens(uuid, text) from public, anon, authenticated;
revoke execute on function internal.alliance_accounts(uuid) from public, anon, authenticated;
revoke execute on function internal.site_accounts() from public, anon, authenticated;
revoke execute on function internal.page_of(text, uuid) from public, anon, authenticated;
revoke execute on function internal.post_message(
  text, uuid, text, text, text, int[], text[], uuid[]) from public, anon, authenticated;

revoke all on function public.push_reach() from public, anon, authenticated;
grant execute on function public.push_reach() to authenticated, service_role;
revoke all on function public.push_roster() from public, anon, authenticated;
grant execute on function public.push_roster() to authenticated, service_role;
revoke all on function public.push_post(text, uuid) from public, anon, authenticated;
grant execute on function public.push_post(text, uuid) to authenticated, service_role;
revoke all on function public.send_message(text, text, text, text, int[], uuid[]) from public, anon, authenticated;
grant execute on function public.send_message(text, text, text, text, int[], uuid[]) to authenticated, service_role;
revoke all on function public.reply_message(uuid, text) from public, anon, authenticated;
grant execute on function public.reply_message(uuid, text) to authenticated, service_role;
revoke all on function public.my_messages(text) from public, anon, authenticated;
grant execute on function public.my_messages(text) to authenticated, service_role;
revoke all on function public.my_unread_messages() from public, anon, authenticated;
grant execute on function public.my_unread_messages() to authenticated, service_role;
revoke all on function public.read_messages(uuid[]) from public, anon, authenticated;
grant execute on function public.read_messages(uuid[]) to authenticated, service_role;
revoke all on function public.set_push_topic(text, boolean) from public, anon, authenticated;
grant execute on function public.set_push_topic(text, boolean) to authenticated, service_role;
