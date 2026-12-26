-- 0437: discord_tag_links - an admin says which Discord user an account is, so
-- the bot can mention people who never signed in with Discord.
--
-- WHY. Every mention (shield, attack, gift key, Black Gold team) goes through
-- internal.discord_user_id (0367), which knew only an identity Discord's OAuth
-- proved. Members who sign in with the game, an email or Google have none, so
-- alerts name them in plain text or skip them. The owner knows who is who
-- (2026-12-25) and wants to set it by hand. The design (2026-12-04, 4.2.2)
-- foresaw it as "PR 2"; this is its manual part.
--
-- IT IS A TAG, NOT A SIGN-IN. A row here changes whom a message mentions and
-- nothing else: no auth.identities row, no access, no way in.
--
-- WHOSE WORD WINS. The person's own Discord identity, then the admin's link.
-- An ID that some account proved is never used for another account's link.
-- One Discord user is one account.
--
-- PICKING BY NAME. The bot reads the member list of the alliance's own server
-- (0411's: learned from its webhooks, never typed) through 0411's pg_net
-- queue, a page of 1,000 at a time. Discord gives that list only to a bot with
-- Server Members Intent on (Developer Portal). Without it the ID can still be
-- pasted. Kept: user id, the name shown in the server, username. Bots are not.
--
-- WHO. members.manage, for the accounts app_user_directory (0201) shows them.
--
-- NOT HERE, from the design: name-matching suggestions, the role filter and
-- the member's "not me" button.
--
-- merge_game_account (0404) deletes the merged account's app_users row and
-- records it in internal.merged_accounts; a trigger there moves the link, so
-- its long body is not copied for one line. That is also why the link hangs
-- off auth.users: by then the app_users row is gone.
--
-- Changed, copied whole from 0411 with one branch added: discord_take.
-- Every UPDATE and DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------------- tables

create table internal.discord_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  discord_user_id text not null unique check (discord_user_id ~ '^[0-9]{17,20}$'),
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now()
);

comment on table internal.discord_links is
  'Which Discord user an admin says an account is (0437), for mentions only. '
  'Read through internal.discord_user_id, written by set_discord_tag.';

create table internal.discord_members (
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade,
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{17,20}$'),
  -- As the server shows them: nickname, else display name, else username.
  name text not null,
  username text,
  -- The asked_at of the read that last listed them.
  seen_at timestamptz not null,
  primary key (alliance_id, discord_user_id)
);

comment on table internal.discord_members is
  'The people in an alliance''s Discord server as the bot last read them (0437), '
  'for picking by name.';

create table internal.discord_member_reads (
  alliance_id uuid primary key references public.alliances (alliance_id) on delete cascade,
  asked_at timestamptz not null,
  read_at timestamptz,
  last_error text
);

comment on table internal.discord_member_reads is
  'When an alliance''s Discord member list was asked for and read (0437).';

revoke all on internal.discord_links, internal.discord_members, internal.discord_member_reads
  from public, anon, authenticated;
alter table internal.discord_links enable row level security;
alter table internal.discord_members enable row level security;
alter table internal.discord_member_reads enable row level security;

alter table internal.discord_requests drop constraint discord_requests_kind_check;
alter table internal.discord_requests add constraint discord_requests_kind_check
  check (kind in ('webhook', 'application', 'guild', 'roles', 'channels', 'create', 'members'));

-- ------------------------------------------------------------- whom to mention

create or replace function internal.discord_user_id(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select i.provider_id
       from auth.identities i
      where i.user_id = p_user
        and i.provider = 'discord'
        and i.provider_id ~ '^[0-9]{17,20}$'
      order by i.last_sign_in_at desc nulls last, i.created_at desc
      limit 1),
    (select l.discord_user_id
       from internal.discord_links l
      where l.user_id = p_user
        and not exists (select 1 from auth.identities i
                         where i.provider = 'discord'
                           and i.provider_id = l.discord_user_id)));
$$;

comment on function internal.discord_user_id(uuid) is
  'The Discord user an account''s alerts mention: its own Discord identity, proved by '
  'Discord''s OAuth (0367), else the one an admin linked (0437). The one place that decides it.';

-- ------------------------------------------------------- reading the members

create function internal.discord_ask_members(
  p_alliance uuid, p_guild text, p_token text, p_after text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.discord_send(
    p_alliance, 'members', 'GET',
    'https://discord.com/api/v10/guilds/' || p_guild || '/members?limit=1000&after=' || p_after,
    null, p_token, jsonb_build_object('guild', p_guild));
end;
$$;

-- One page of members, or why there is none. A full page asks for the next;
-- the last one drops whoever this read no longer listed.
create function internal.discord_members_take(
  q internal.discord_requests, p_guild text, p_err text, p_status int, p_json jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_asked timestamptz;
  v_last text;
begin
  select r.asked_at into v_asked
    from internal.discord_member_reads r where r.alliance_id = q.alliance_id for update;
  -- An answer about a server the alliance no longer uses is stale.
  if not found or p_guild is distinct from q.detail ->> 'guild' then
    return;
  end if;

  if p_err is not null or jsonb_typeof(p_json) is distinct from 'array' then
    update internal.discord_member_reads
       set last_error = case
             when p_status = 403 then
               'Discord did not give the bot the member list (403). Turn on Server Members '
               || 'Intent for it (Discord Developer Portal, Bot, Privileged Gateway Intents) '
               || 'and check that it is in this server.'
             else coalesce(p_err, 'Discord''s answer was not a member list.') end
     where alliance_id = q.alliance_id;
    return;
  end if;

  insert into internal.discord_members as m
    (alliance_id, discord_user_id, name, username, seen_at)
  select distinct on (x.id) q.alliance_id, x.id, x.name, x.username, v_asked
    from (select e -> 'user' ->> 'id' as id,
                 coalesce(nullif(e ->> 'nick', ''), nullif(e -> 'user' ->> 'global_name', ''),
                          nullif(e -> 'user' ->> 'username', ''), e -> 'user' ->> 'id') as name,
                 e -> 'user' ->> 'username' as username
            from jsonb_array_elements(p_json) e
           where e -> 'user' ->> 'id' ~ '^[0-9]{17,20}$'
             and e -> 'user' ->> 'bot' is distinct from 'true') x
   order by x.id
  on conflict (alliance_id, discord_user_id) do update
     set name = excluded.name, username = excluded.username, seen_at = excluded.seen_at;

  if jsonb_array_length(p_json) >= 1000 and internal.discord_bot_token() is not null then
    select e -> 'user' ->> 'id' into v_last
      from jsonb_array_elements(p_json) e
     where e -> 'user' ->> 'id' ~ '^[0-9]{17,20}$'
     order by (e -> 'user' ->> 'id')::numeric desc
     limit 1;
    if v_last is not null then
      perform internal.discord_ask_members(q.alliance_id, p_guild,
                                           internal.discord_bot_token(), v_last);
      return;
    end if;
  end if;

  delete from internal.discord_members
   where alliance_id = q.alliance_id and seen_at < v_asked;
  update internal.discord_member_reads
     set read_at = now(), last_error = null
   where alliance_id = q.alliance_id;
end;
$$;

create or replace function internal.discord_take(
  p_request bigint, p_status int, p_content text, p_timed_out boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  q internal.discord_requests;
  d internal.discord_directory;
  v_json jsonb;
  v_err text;
  v_url text;
  v_kept int;
begin
  select * into q from internal.discord_requests where request_id = p_request for update;
  if not found or q.answered_at is not null then
    return;
  end if;
  begin
    v_json := p_content::jsonb;
  exception when others then
    v_json := null;
  end;
  v_err := internal.discord_error_text(p_status, v_json, p_timed_out, p_error);
  select * into d from internal.discord_directory where alliance_id = q.alliance_id for update;

  if q.kind = 'webhook' then
    update internal.discord_requests
       set answered_at = now(),
           result = case
             when v_err is null and v_json ->> 'guild_id' ~ '^[0-9]{15,25}$' then
               jsonb_build_object('guild', v_json ->> 'guild_id',
                                  'channel_id', v_json ->> 'channel_id')
             else jsonb_build_object('error', coalesce(v_err, 'no server in the answer'))
           end
     where request_id = p_request;
    perform internal.discord_webhooks_done(q.alliance_id);
    return;
  end if;

  if q.kind = 'create' then
    if v_err is null and v_json ->> 'id' ~ '^[0-9]+$' and v_json ->> 'token' is not null then
      v_url := 'https://discord.com/api/webhooks/' || (v_json ->> 'id') || '/'
               || (v_json ->> 'token');
      insert into public.notification_channels as n
        (channel, webhook_url, enabled, alliance_id, updated_by)
      values (q.detail ->> 'channel', v_url, true, q.alliance_id,
              (select u.id from auth.users u where u.id = (q.detail ->> 'by')::uuid))
      on conflict (channel) do update
         set webhook_url = excluded.webhook_url, enabled = true, last_error = null,
             updated_at = now(), updated_by = excluded.updated_by
       where coalesce(n.alliance_id, public.primary_own_alliance()) = excluded.alliance_id;
      get diagnostics v_kept = row_count;
      if v_kept = 0 then
        v_err := 'Another alliance took the name "' || (q.detail ->> 'channel')
                 || '" meanwhile. The webhook was made in Discord but is not used: '
                 || 'delete it there and pick another name.';
      else
        update internal.discord_directory
           set webhooks = webhooks || jsonb_build_object(q.detail ->> 'channel',
                                                         q.detail ->> 'discord_channel'),
               updated_at = now()
         where alliance_id = q.alliance_id;
      end if;
    end if;
    update internal.discord_requests
       set answered_at = now(),
           result = case when v_err is null then '{"ok": true}'::jsonb
                         else jsonb_build_object('error', v_err) end
     where request_id = p_request;
    return;
  end if;

  -- The rest are read and forgotten.
  delete from internal.discord_requests where request_id = p_request;

  -- 0437: the member list keeps its own state, so a refusal there says nothing
  -- about the roles and channels.
  if q.kind = 'members' then
    perform internal.discord_members_take(q, d.guild_id, v_err, p_status, v_json);
    return;
  end if;

  if q.kind = 'application' then
    if v_err is null and v_json ->> 'id' ~ '^[0-9]{15,25}$' then
      update internal.discord_directory
         set application_id = v_json ->> 'id', updated_at = now()
       where alliance_id = q.alliance_id;
    end if;
    return;
  end if;

  -- guild, roles, channels: an answer about a server this alliance no longer
  -- uses is stale.
  if d.guild_id is distinct from q.detail ->> 'guild' then
    return;
  end if;

  if v_err is not null then
    update internal.discord_directory
       set problem = case
             when p_status in (403, 404) then 'not-in-server'
             when p_status = 401 then 'no-bot'
             else 'error' end,
           last_error = case
             when p_status in (403, 404) then
               'The bot is not in this alliance''s Discord server, or cannot see it. '
               || 'Invite it with the link below.'
             else v_err end,
           roles = case when p_status in (401, 403, 404) then '[]'::jsonb else roles end,
           channels = case when p_status in (401, 403, 404) then '[]'::jsonb else channels end,
           updated_at = now()
     where alliance_id = q.alliance_id;
    return;
  end if;

  if q.kind = 'guild' then
    update internal.discord_directory
       set guild_name = v_json ->> 'name',
           problem = case when problem in ('not-in-server', 'no-bot', 'error') then null
                          else problem end,
           last_error = case when problem in ('not-in-server', 'no-bot', 'error') then null
                             else last_error end,
           updated_at = now()
     where alliance_id = q.alliance_id;
  elsif q.kind = 'roles' and jsonb_typeof(v_json) = 'array' then
    update internal.discord_directory
       set roles = coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', r ->> 'id', 'name', r ->> 'name',
                      'color', coalesce((r ->> 'color')::int, 0),
                      'position', coalesce((r ->> 'position')::int, 0),
                      'managed', coalesce((r ->> 'managed')::boolean, false),
                      'mentionable', coalesce((r ->> 'mentionable')::boolean, false))
                    order by coalesce((r ->> 'position')::int, 0) desc, r ->> 'name')
               from jsonb_array_elements(v_json) r
              -- The @everyone role has the server's own id; it is a checkbox.
              where r ->> 'id' is distinct from d.guild_id
                and r ->> 'id' ~ '^[0-9]{15,25}$'), '[]'::jsonb),
           read_at = now(), updated_at = now()
     where alliance_id = q.alliance_id;
  elsif q.kind = 'channels' and jsonb_typeof(v_json) = 'array' then
    update internal.discord_directory
       set channels = coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', c ->> 'id', 'name', c ->> 'name',
                      'type', (c ->> 'type')::int,
                      'parent_id', c ->> 'parent_id',
                      'position', coalesce((c ->> 'position')::int, 0))
                    order by coalesce((c ->> 'position')::int, 0), c ->> 'name')
               from jsonb_array_elements(v_json) c
              where (c ->> 'type') in ('0', '4', '5')
                and c ->> 'id' ~ '^[0-9]{15,25}$'), '[]'::jsonb),
           read_at = now(), updated_at = now()
     where alliance_id = q.alliance_id;
  end if;
end;
$$;

-- ------------------------------------------------------- what the screen calls

create function internal.discord_tag_gate()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not coalesce(public.has_permission('members.manage'), false) then
    raise exception 'linking accounts to Discord needs "Manage members"' using errcode = '42501';
  end if;
end;
$$;

-- The accounts app_user_directory (0201) lists to the caller, less the services.
create function internal.discord_tag_accounts()
returns setof public.app_users
language sql
stable
security definer
set search_path = ''
as $$
  select u.*
    from public.app_users u
   where u.role not in ('collector_service', 'analyst_service')
     and ((u.role = 'admin' and public.current_app_role() = 'admin')
          or public.account_in_view(u.user_id));
$$;

-- Ask the bot for the member list. 'sent', 'wait' (one is out, or was asked
-- for in the last 15 seconds), 'no-bot', 'no-server' (0411 has not learned it).
create function public.refresh_discord_members()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_token text := internal.discord_bot_token();
  v_guild text;
begin
  perform internal.discord_tag_gate();
  if v_token is null then
    return 'no-bot';
  end if;
  select d.guild_id into v_guild
    from internal.discord_directory d where d.alliance_id = v_alliance for update;
  if v_guild is null then
    return 'no-server';
  end if;
  if exists (select 1 from internal.discord_requests r
              where r.alliance_id = v_alliance and r.kind = 'members' and r.answered_at is null)
     or exists (select 1 from internal.discord_member_reads r
                 where r.alliance_id = v_alliance
                   and r.asked_at > now() - interval '15 seconds') then
    return 'wait';
  end if;
  insert into internal.discord_member_reads as r (alliance_id, asked_at)
  values (v_alliance, now())
  on conflict (alliance_id) do update set asked_at = excluded.asked_at, last_error = null;
  perform internal.discord_ask_members(v_alliance, v_guild, v_token, '0');
  return 'sent';
end;
$$;

-- Everything the screen shows, after settling what has come back: each account
-- with whom it is mentioned as, and the server's members to pick from. One
-- json value, so no row cap applies to either list.
create function public.discord_tag_board()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
begin
  perform internal.discord_tag_gate();
  perform internal.discord_settle(v_alliance);

  return jsonb_build_object(
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', a.user_id,
               'name', a.display_name,
               'email', au.email,
               'characters', coalesce((
                 select jsonb_agg(p.current_name
                                  order by up.player_id is distinct from a.player_id,
                                           p.current_name)
                   from public.user_players up
                   join public.players p on p.player_id = up.player_id
                  where up.user_id = a.user_id and p.current_name is not null), '[]'::jsonb),
               'discord_id', t.id,
               'discord_name', coalesce(m.name, own.name),
               'source', case when t.id is null then null
                              when own.id is not null then 'own' else 'admin' end)
             order by lower(coalesce(a.display_name, au.email::text, '')), a.user_id)
        from internal.discord_tag_accounts() a
        join auth.users au on au.id = a.user_id
        cross join lateral (select internal.discord_user_id(a.user_id) as id) t
        left join lateral (
          select i.provider_id as id,
                 coalesce(i.identity_data ->> 'full_name', i.identity_data ->> 'name') as name
            from auth.identities i
           where i.user_id = a.user_id and i.provider = 'discord' and i.provider_id = t.id
           limit 1) own on true
        left join internal.discord_members m
          on m.alliance_id = v_alliance and m.discord_user_id = t.id), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.discord_user_id, 'name', m.name,
                                          'username', m.username)
                       order by lower(m.name), m.discord_user_id)
        from internal.discord_members m where m.alliance_id = v_alliance), '[]'::jsonb),
    'read_at', (select r.read_at from internal.discord_member_reads r
                 where r.alliance_id = v_alliance),
    'error', (select r.last_error from internal.discord_member_reads r
               where r.alliance_id = v_alliance),
    'pending', exists (select 1 from internal.discord_requests r
                        where r.alliance_id = v_alliance and r.kind = 'members'
                          and r.answered_at is null));
end;
$$;

-- Say which Discord user an account is; null or blank takes it back.
-- 'linked', 'cleared', 'own' (it has its own Discord identity, which wins) or
-- 'taken' (that Discord user is another account). A link made for an account
-- that has since connected its own Discord is not in use, and gives way.
create function public.set_discord_tag(p_user uuid, p_discord_user_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text := nullif(btrim(coalesce(p_discord_user_id, '')), '');
  v_before text;
begin
  perform internal.discord_tag_gate();
  if not exists (select 1 from internal.discord_tag_accounts() a where a.user_id = p_user) then
    raise exception 'that account is not in this alliance' using errcode = '42501';
  end if;
  if v_id is not null and v_id !~ '^[0-9]{17,20}$' then
    raise exception 'a Discord user ID is 17 to 20 digits' using errcode = '22023';
  end if;

  -- Two admins at once: one at a time, so "taken" is answered, not raised.
  perform pg_advisory_xact_lock(hashtextextended('internal.discord_links', 0));
  select l.discord_user_id into v_before from internal.discord_links l where l.user_id = p_user;

  if v_id is null then
    delete from internal.discord_links where user_id = p_user;
  else
    if exists (select 1 from auth.identities i
                where i.user_id = p_user and i.provider = 'discord'
                  and i.provider_id ~ '^[0-9]{17,20}$') then
      return 'own';
    end if;
    if exists (select 1 from auth.identities i
                where i.provider = 'discord' and i.provider_id = v_id)
       or exists (select 1 from internal.discord_links l
                    join public.app_users u on u.user_id = l.user_id
                   where l.discord_user_id = v_id and l.user_id <> p_user
                     and not exists (select 1 from auth.identities i
                                      where i.user_id = l.user_id and i.provider = 'discord'
                                        and i.provider_id ~ '^[0-9]{17,20}$')) then
      return 'taken';
    end if;
    -- What is left is not in use: its account was removed, or connected its own
    -- Discord. Recorded, since the second would count again if they disconnected.
    with released as (
      delete from internal.discord_links
       where discord_user_id = v_id and user_id <> p_user
      returning user_id)
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before, after)
    select auth.uid(), 'app_users.discord_tag', 'app_users', r.user_id::text,
           jsonb_build_object('discord_user_id', v_id),
           jsonb_build_object('discord_user_id', null)
      from released r;
    insert into internal.discord_links as l (user_id, discord_user_id, linked_by)
    values (p_user, v_id, auth.uid())
    on conflict (user_id) do update
       set discord_user_id = excluded.discord_user_id, linked_by = excluded.linked_by,
           linked_at = now();
  end if;

  if v_before is distinct from v_id then
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before, after)
    values (auth.uid(), 'app_users.discord_tag', 'app_users', p_user::text,
            jsonb_build_object('discord_user_id', v_before),
            jsonb_build_object('discord_user_id', v_id));
  end if;
  return case when v_id is null then 'cleared' else 'linked' end;
end;
$$;

-- ------------------------------------------------------------ merged accounts

create function internal.discord_link_follows_merge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update internal.discord_links
     set user_id = new.merged_into
   where user_id = new.user_id and new.merged_into is not null
     and not exists (select 1 from internal.discord_links k where k.user_id = new.merged_into);
  delete from internal.discord_links where user_id = new.user_id;
  return null;
end;
$$;

create trigger discord_link_follows_merge
  after insert on internal.merged_accounts
  for each row execute function internal.discord_link_follows_merge();

-- ------------------------------------------------------------------- grants

revoke execute on function internal.discord_ask_members(uuid, text, text, text)
  from public, anon, authenticated;
revoke execute on function internal.discord_members_take(
  internal.discord_requests, text, text, int, jsonb) from public, anon, authenticated;
revoke execute on function internal.discord_tag_gate() from public, anon, authenticated;
revoke execute on function internal.discord_tag_accounts() from public, anon, authenticated;
revoke execute on function internal.discord_link_follows_merge() from public, anon, authenticated;

revoke execute on function public.refresh_discord_members() from public, anon;
revoke execute on function public.discord_tag_board() from public, anon;
revoke execute on function public.set_discord_tag(uuid, text) from public, anon;
grant execute on function public.refresh_discord_members() to authenticated;
grant execute on function public.discord_tag_board() to authenticated;
grant execute on function public.set_discord_tag(uuid, text) to authenticated;

comment on function public.refresh_discord_members() is
  'Asks the bot for the member list of the active alliance''s Discord server (0437). '
  'members.manage. sent, wait, no-bot or no-server.';
comment on function public.discord_tag_board() is
  'The active alliance''s accounts with the Discord user each is mentioned as, and the '
  'server''s members to pick from (0437). members.manage.';
comment on function public.set_discord_tag(uuid, text) is
  'Says which Discord user an account is, for mentions only (0437); blank takes it back. '
  'members.manage. linked, cleared, own or taken.';
