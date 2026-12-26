-- 0440: discord_tag_characters - tag a member who has no website account.
--
-- WHY. 0437 says which Discord user an ACCOUNT is. Many members play and are in
-- the Discord server but never signed in here, so there was nothing to hang the
-- tag on and alerts could only write their game name. The owner asked for them
-- too (2026-12-26).
--
-- WHAT. internal.discord_character_links: a character no account has, and the
-- Discord user behind it. A tag only, as 0437: no access, no sign-in.
--
-- WHICH ALERTS. The two that are about a character: a member's base under
-- attack (member_attacked) and a Black Gold team battle. NOT the shield alerts,
-- which a member turns on from their account, nor gift_key_expired, whose link
-- opens only signed in: a character without an account stays on the officers'
-- list, to be sent an invite.
--
-- THE ACCOUNT DECIDES ONCE THERE IS ONE. When a character gets an account its
-- tag moves to that account, unless the account has a Discord user already or
-- that Discord user is another account. So a character has a row here or an
-- account, never both.
--
-- ONE DISCORD USER, MANY CHARACTERS. Alts are common, so unlike 0437 an ID may
-- stand on several characters, and on a character and an account. A Black Gold
-- team mentions a person once however many of their characters are on it (0408).
--
-- Changed, each copied whole from its newest definition: bgb_battle_roster
-- (0408) and detect_member_attacks (0412) ask discord_player_id in place of the
-- account; discord_tag_board (0437) also lists the characters.

create table internal.discord_character_links (
  player_id uuid primary key references public.players (player_id) on delete cascade,
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{17,20}$'),
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now()
);

comment on table internal.discord_character_links is
  'Which Discord user an admin says a character with no website account is (0440), for '
  'mentions only. Read through internal.discord_player_id, written by '
  'set_discord_character_tag; moves to the account when the character gets one.';

revoke all on internal.discord_character_links from public, anon, authenticated;
alter table internal.discord_character_links enable row level security;

-- ------------------------------------------------------------- whom to mention

create function internal.discord_player_id(p_player uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select internal.discord_user_id(up.user_id)
       from public.user_players up where up.player_id = p_player),
    (select l.discord_user_id
       from internal.discord_character_links l where l.player_id = p_player));
$$;

comment on function internal.discord_player_id(uuid) is
  'The Discord user a character''s alerts mention (0440): its account''s '
  '(discord_user_id), else the one an admin gave the character itself.';

revoke execute on function internal.discord_player_id(uuid) from public, anon, authenticated;

-- ------------------------------------------------------ a character gets an account

create function internal.discord_character_link_joins_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l internal.discord_character_links;
begin
  -- set_discord_character_tag takes the same lock: a tag being given right now is
  -- waited for and moved, not left behind on a character nothing lists any more.
  perform pg_advisory_xact_lock(
    hashtextextended('internal.discord_character_links:' || new.player_id, 0));
  delete from internal.discord_character_links where player_id = new.player_id returning * into l;
  if l.discord_user_id is not null
     and not exists (select 1 from auth.identities i
                      where i.provider = 'discord'
                        and (i.user_id = new.user_id or i.provider_id = l.discord_user_id)) then
    -- Either key taken: the account has a tag, or that person is another account.
    insert into internal.discord_links (user_id, discord_user_id, linked_by, linked_at)
    values (new.user_id, l.discord_user_id, l.linked_by, l.linked_at)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

revoke execute on function internal.discord_character_link_joins_account()
  from public, anon, authenticated;

create trigger discord_character_link_joins_account
  after insert on public.user_players
  for each row execute function internal.discord_character_link_joins_account();

-- ------------------------------------------------------------- the two alerts

-- 0408's body, asking about the character.
create or replace function internal.bgb_battle_roster(p_alliance uuid, p_team int, p_starts_at timestamptz)
returns table (discord_ids text[], unlinked text[], overflow text[])
language sql
stable
security definer
set search_path = ''
as $$
  with srv as (
    select al.server_id from public.alliances al where al.alliance_id = p_alliance
  ),
  roster as (
    select m.player_id
      from public.alliance_member_snapshots m
     where m.alliance_id = p_alliance
       and m.captured_at = (select max(n.captured_at)
                              from public.alliance_member_snapshots n
                             where n.alliance_id = p_alliance)
       and m.player_id is not null
  ),
  reading as (
    select s.captured_at
      from public.black_money_signup_snapshots s
     where s.server_id = (select server_id from srv)
       and s.captured_at <= p_starts_at
       and s.captured_at > p_starts_at - interval '7 days'
       and s.player_id is not null
     group by s.captured_at
    having count(*) filter (where s.player_id in (select player_id from roster)) * 2 > count(*)
     order by s.captured_at desc
     limit 1
  ),
  picked as (
    select s.name,
           internal.discord_player_id(s.player_id) as discord_id,
           row_number() over (order by s.state, s.power desc nulls last, s.name) as n
      from public.black_money_signup_snapshots s
     where s.server_id = (select server_id from srv)
       and s.captured_at = (select captured_at from reading)
       and s.team_index = p_team
       and s.state in (1, 2)
       and s.player_id is not null
  ),
  -- Two characters of one account on one team are one mention.
  linked as (
    select discord_id, min(n) as n
      from picked
     where discord_id is not null
     group by discord_id
  ),
  ranked as (
    select discord_id, n, row_number() over (order by n) as k from linked
  )
  select
    coalesce((select array_agg(discord_id order by n) from ranked where k <= 60), '{}'),
    coalesce((select array_agg(name order by n) from picked where discord_id is null), '{}'),
    coalesce((select array_agg(p.name order by p.n)
                from picked p
                join ranked r on r.discord_id = p.discord_id and r.k > 60), '{}')
$$;

comment on function internal.bgb_battle_roster(uuid, int, timestamptz) is
  'A Black Gold team''s starters and substitutes for a battle starting at p_starts_at '
  '(0408): the newest reading that is the alliance''s (0332''s majority rule) taken in '
  'the 7 days up to the start (0181''s bound). discord_ids are the ones with a Discord '
  'user, by account or by character (0440), at most 60; unlinked the game names of those '
  'without, overflow the names past 60. All empty when no such reading exists.';

-- 0412's body, asking about the character.
create or replace function internal.detect_member_attacks(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  if not internal.is_kill_day(p_now) then
    return 0;
  end if;

  with routed as materialized (
    select a.alliance_id, a.current_code,
           internal.alert_channel('member_attacked', a.alliance_id) as channel
      from public.alliances a
     where a.is_own
  ),
  members as materialized (
    -- One alliance per player, the primary first (as shield_alert_alliance).
    select distinct on (r.player_id)
           r.alliance_id, ro.current_code as alliance_code, ro.channel,
           r.player_id, r.game_uid, r.name
      from routed ro
      join public.alliance_roster_latest r on r.alliance_id = ro.alliance_id
     where ro.channel is not null
       and r.player_id is not null
     order by r.player_id, (r.alliance_id = public.primary_own_alliance()) desc,
              r.captured_at desc
  ),
  cities as materialized (
    -- The base as the map last saw it: its object id and where it stands.
    select m.*, c.city_uuid, c.map_server, c.x, c.y
      from members m
      cross join lateral (
        select internal.city_object_id(w.raw) as city_uuid,
               coalesce(w.map_server_id, w.server_id) as map_server, w.x, w.y
          from public.world_city_snapshots w
         where w.game_uid = m.game_uid
         order by w.captured_at desc
         limit 1
      ) c
     where c.city_uuid is not null
  ),
  legs as materialized (
    select c.player_id, w.snapshot_id, w.kind, w.captured_at, w.ends_at,
           w.owner_game_uid, w.owner_name, w.owner_alliance_code, w.owner_server_id
      from cities c
      join public.world_attack_marches w
        on w.target_uuid = c.city_uuid
       and w.captured_at > p_now - interval '15 minutes'
       and w.captured_at <= p_now
     -- Not ours: a drill or a misclick by a member is not an attack.
     where w.owner_alliance_code is distinct from c.alliance_code
       and not exists (
         select 1 from members x
          where x.alliance_id = c.alliance_id and x.game_uid = w.owner_game_uid)
       and not exists (
         select 1 from internal.member_attack_notices n
          where n.player_id = c.player_id and n.snapshot_id = w.snapshot_id)
  ),
  per_member as materialized (
    select c.player_id, c.channel, c.name, c.map_server, c.x, c.y,
           count(*) filter (where l.kind = 'attack')::int as attacks,
           count(*) filter (where l.kind = 'scout')::int as scouts,
           count(*) filter (where l.kind = 'rally')::int as rallies,
           max(l.captured_at) filter (where l.kind = 'attack') as last_attack,
           max(l.captured_at) as newest_at,
           (array_agg(l.snapshot_id order by l.captured_at desc, l.snapshot_id))[1] as newest_id,
           (array_agg(l.ends_at order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_at,
           (array_agg(internal.member_attack_owner(l.owner_name, l.owner_game_uid,
                                                   l.owner_alliance_code, l.owner_server_id)
                      order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_by,
           count(distinct l.owner_game_uid) filter (where l.kind <> 'scout')::int as hitters
      from cities c
      join legs l on l.player_id = c.player_id
     group by c.player_id, c.channel, c.name, c.map_server, c.x, c.y
  ),
  ready as materialized (
    select p.*
      from per_member p
      left join lateral (
        select max(n.noticed_at) as last_at
          from internal.member_attack_notices n
         where n.player_id = p.player_id
      ) said on true
     where p.rallies > 0
        or (p.attacks > 0
            and p.last_attack > p_now - interval '5 minutes'
            and (said.last_at is null or said.last_at <= p_now - interval '10 minutes'))
  ),
  noted as (
    insert into internal.member_attack_notices (player_id, snapshot_id, noticed_at)
    select l.player_id, l.snapshot_id, p_now
      from legs l
      join ready r on r.player_id = l.player_id
    on conflict do nothing
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, vars, ping_user_id, player_id,
     anchor_at, expires_at)
  select r.channel,
         'member_attacked',
         'member_attacked:' || r.player_id || ':' || r.newest_id,
         internal.member_attack_title(r.name, r.rallies > 0),
         internal.member_attack_body(
           r.name, r.map_server, r.x, r.y,
           r.attacks, r.last_attack,
           r.rallies, r.rally_at, r.rally_by,
           r.scouts,
           a.by_list,
           greatest(r.hitters - 3, 0)),
         jsonb_build_object(
           'name', internal.shield_alert_name(r.name),
           'coords', internal.alert_coords(r.map_server, r.x, r.y),
           'attacks', r.attacks::text,
           'last_attack', internal.discord_time(r.last_attack, 'R'),
           'rallies', r.rallies::text,
           'rally_by', r.rally_by,
           'rally_at', internal.discord_time(r.rally_at, 'R'),
           'scouts', r.scouts::text,
           'attackers', a.by_list
             || case when r.hitters > 3 then ' and ' || (r.hitters - 3) || ' more' else '' end),
         internal.discord_player_id(r.player_id),
         r.player_id,
         r.newest_at,
         -- "Being hit" is noise ten minutes on; the next message says more.
         p_now + interval '10 minutes'
    from ready r
    -- The "By:" list, once, for the body and for {attackers}.
    cross join lateral (
      select string_agg(t.line, ', ' order by t.n desc, t.line) as by_list
        from (select internal.member_attack_owner(l.owner_name, l.owner_game_uid,
                                                  l.owner_alliance_code, l.owner_server_id)
                       || case when count(*) > 1 then ' ×' || count(*) else '' end as line,
                     count(*) as n
                from legs l
               where l.player_id = r.player_id and l.kind <> 'scout'
               group by l.owner_game_uid, l.owner_name, l.owner_alliance_code,
                        l.owner_server_id
               order by count(*) desc, l.owner_name
               limit 3) t
    ) a
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- ------------------------------------------------------- what the screen calls

-- 0437's body and the characters.
create or replace function public.discord_tag_board()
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
    -- The roster's characters no account has (0440).
    'characters', coalesce((
      select jsonb_agg(jsonb_build_object(
               'player_id', r.player_id,
               'name', coalesce(nullif(btrim(r.name), ''), 'UID ' || r.game_uid::text),
               'discord_id', l.discord_user_id,
               'discord_name', m.name)
             order by lower(r.name), r.player_id)
        from public.alliance_roster_latest r
        left join internal.discord_character_links l on l.player_id = r.player_id
        left join internal.discord_members m
          on m.alliance_id = v_alliance and m.discord_user_id = l.discord_user_id
       where r.alliance_id = v_alliance and r.player_id is not null
         and not exists (select 1 from public.user_players up
                          where up.player_id = r.player_id)), '[]'::jsonb),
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

comment on function public.discord_tag_board() is
  'The active alliance''s accounts, and its characters with no account (0440), with the '
  'Discord user each is mentioned as, and the server''s members to pick from (0437). '
  'members.manage.';

-- Say which Discord user a character without an account is; blank takes it back.
-- 'linked', 'cleared', or 'account' (it has an account now, which is tagged instead).
create function public.set_discord_character_tag(p_player uuid, p_discord_user_id text)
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
  if not exists (select 1 from public.alliance_roster_latest r
                  where r.alliance_id = public.active_alliance() and r.player_id = p_player) then
    raise exception 'that character is not in this alliance' using errcode = '42501';
  end if;
  if v_id is not null and v_id !~ '^[0-9]{17,20}$' then
    raise exception 'a Discord user ID is 17 to 20 digits' using errcode = '22023';
  end if;
  -- Before the look for an account: one being linked right now is waited for
  -- (discord_character_link_joins_account holds this until it commits).
  perform pg_advisory_xact_lock(
    hashtextextended('internal.discord_character_links:' || p_player, 0));
  if exists (select 1 from public.user_players up where up.player_id = p_player) then
    return 'account';
  end if;

  select l.discord_user_id into v_before
    from internal.discord_character_links l where l.player_id = p_player for update;
  if v_id is null then
    delete from internal.discord_character_links where player_id = p_player;
  else
    insert into internal.discord_character_links as l (player_id, discord_user_id, linked_by)
    values (p_player, v_id, auth.uid())
    on conflict (player_id) do update
       set discord_user_id = excluded.discord_user_id, linked_by = excluded.linked_by,
           linked_at = now();
  end if;

  if v_before is distinct from v_id then
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before, after)
    values (auth.uid(), 'players.discord_tag', 'players', p_player::text,
            jsonb_build_object('discord_user_id', v_before),
            jsonb_build_object('discord_user_id', v_id));
  end if;
  return case when v_id is null then 'cleared' else 'linked' end;
end;
$$;

revoke execute on function public.set_discord_character_tag(uuid, text) from public, anon;
grant execute on function public.set_discord_character_tag(uuid, text) to authenticated;

comment on function public.set_discord_character_tag(uuid, text) is
  'Says which Discord user a character with no website account is, for mentions only '
  '(0440); blank takes it back. members.manage. linked, cleared or account.';
