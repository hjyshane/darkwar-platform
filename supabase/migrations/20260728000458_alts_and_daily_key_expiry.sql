-- 0458: two things about a member's characters and their Gift Center keys.
--
-- 1. The daily store run says when a login has run out. The store answers a dead
--    login with HTTP 200 and a refusal in the body, which site_daily_settle (0375)
--    took for a success: the run claimed nothing, the key was not marked expired,
--    and so neither the banner (0357) nor the Discord alert (0379) said anything
--    until the next gift code went out.
-- 2. game_login_add(): a member adds another of their characters to the account
--    they are signed in to, by scanning the login QR with it.

-- ---------------------------------------------------------------------------
-- 1. A refused login

-- The scan lookup (getuser.php) answers -1 for a login that is no longer one, and
-- everything else 10006 "system fail". Of 168 character-runs up to 2026-12-27, 16
-- had the first and each had the second too. 10006 alone is not enough: it names no
-- cause, and a store in trouble would take every member's key with it. Both, asked
-- with the key held now: one linked again meanwhile was not the one refused.
create function internal.site_daily_mark_dead_key(p_step_id bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.gift_player_keys k
     set expired_at = now()
    from internal.site_daily_steps s
   where s.step_id = p_step_id
     and k.alliance_id = s.alliance_id
     and k.game_uid = s.game_uid
     and k.expired_at is null
     and (select count(distinct (x.answer ->> 'code'))
            from internal.site_daily_steps x
           where x.run_at = s.run_at
             and x.alliance_id = s.alliance_id
             and x.game_uid = s.game_uid
             and coalesce(x.sent_at, x.run_at) >= k.updated_at
             and ((x.endpoint = 'getuser.php' and x.answer ->> 'code' = '-1')
                  or x.answer ->> 'code' = '10006')) = 2;
$$;

revoke execute on function internal.site_daily_mark_dead_key(bigint)
  from public, anon, authenticated;

comment on function internal.site_daily_mark_dead_key(bigint) is
  'Marks a character''s Gift Center key expired once one daily run has both of the '
  'store''s answers to a dead login (0458). The rest of the run is then skipped.';

-- 0375's body; a refusal is now a failed request, not a success.
create or replace function internal.site_daily_settle(
  p_step_id bigint, p_status int, p_content text, p_timed_out boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key uuid;
  v_endpoint text;
  v_text text;
  v_json jsonb;
  v_refused text;
begin
  select s.endpoint, k.player_uuid into v_endpoint, v_key
    from internal.site_daily_steps s
    left join public.gift_player_keys k
      on k.alliance_id = s.alliance_id and k.game_uid = s.game_uid
   where s.step_id = p_step_id;

  if p_timed_out or p_status is null then
    update internal.site_daily_steps
       set status = 'failed', done_at = now(),
           error = coalesce(p_error, 'no answer from the store')
     where step_id = p_step_id;
    update internal.site_daily
       set last_error = coalesce(p_error, 'no answer from the store'), updated_at = now()
     where singleton;
    return;
  end if;

  v_text := internal.site_daily_scrub(p_content, v_key);
  begin
    v_json := v_text::jsonb;
  exception when others then
    v_json := null;
  end;

  if p_status = 200 and (v_json ->> 'code' = '10006'
                         or (v_endpoint = 'getuser.php' and v_json ->> 'code' = '-1')) then
    v_refused := 'the store refused this login (' || (v_json ->> 'code') || ')';
  end if;

  update internal.site_daily_steps
     set status = 'done', done_at = now(), http_status = p_status, error = v_refused,
         answer = v_json,
         answer_text = case when v_json is null then left(v_text, 2000) end
   where step_id = p_step_id;

  if p_status in (403, 429) then
    perform internal.set_site_daily_running(false,
      'The store refused us (HTTP ' || p_status || '). Check that the store opens in a '
      || 'browser before turning this on again.');
  elsif v_refused is not null then
    update internal.site_daily
       set last_error = v_refused, updated_at = now()
     where singleton;
    perform internal.site_daily_mark_dead_key(p_step_id);
    -- Planned before the step is called failed: when only the run's last read was
    -- refused, what the earlier ones found ready is still claimed. For a dead key
    -- the tick skips whatever this queues.
    perform internal.site_daily_plan_claims(p_step_id);
    update internal.site_daily_steps set status = 'failed' where step_id = p_step_id;
  elsif p_status = 200 then
    update internal.site_daily
       set last_ok_at = now(), last_error = null, updated_at = now()
     where singleton;
    perform internal.site_daily_plan_claims(p_step_id);
  else
    update internal.site_daily
       set last_error = 'the store answered HTTP ' || p_status, updated_at = now()
     where singleton;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Another character on the same account

alter table internal.game_login_tickets
  drop constraint game_login_tickets_outcome_check;
alter table internal.game_login_tickets
  add constraint game_login_tickets_outcome_check
  check (outcome is null or outcome in ('existing', 'new', 'taken', 'added', 'refused'));

-- The Edge Function's sixth: p_user_id is who it verified is signed in, p_game_uid
-- who the store says scanned. The scan is the proof claim_player (0283) never asks
-- for; what is asked here besides is that the character is one of ours.
--
--   added          linked to this account now
--   already        it was; its key is the scanned one now
--   taken          another account has it, and only an admin merges accounts (0404)
--   not_on_roster  on none of our alliances' newest rosters
--   not_member     this account is in none of our alliances
--   expired        not a ticket still waiting for its scan
--
-- No role or membership comes with a character. An admin's own characters may be
-- anywhere.
create function public.game_login_add(
  p_token uuid, p_game_uid bigint, p_key uuid, p_user_id uuid)
returns table (outcome text, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  t internal.game_login_tickets;
  v_role public.app_role;
  v_alliance uuid;
  v_player uuid;
  v_outcome text;
  v_home uuid;
begin
  select * into t from internal.game_login_tickets x
   where x.token = p_token and x.used_at is null and x.moved_to is null
     and x.created_at > now() - interval '6 minutes'
   for update;
  if t.token is null or p_game_uid is null or p_game_uid < 1000000000
     or p_key is null or p_user_id is null then
    return query select 'expired'::text, null::text;
    return;
  end if;
  perform internal.game_login_lock(p_game_uid);

  select u.role into v_role from public.app_users u where u.user_id = p_user_id;
  select r.alliance_id, r.player_id into v_alliance, v_player
    from internal.game_login_roster(p_game_uid) r;
  if v_player is null then
    select p.player_id into v_player from public.players p where p.game_uid = p_game_uid limit 1;
  end if;

  if v_role is null
     or (v_role not in ('member', 'officer', 'admin')
         and not exists (select 1 from public.alliance_memberships m
                           join public.alliances a on a.alliance_id = m.alliance_id and a.is_own
                          where m.user_id = p_user_id)) then
    v_outcome := 'not_member';
  elsif exists (select 1 from public.user_players up
                 where up.player_id = v_player and up.user_id = p_user_id) then
    v_outcome := 'already';
  elsif exists (select 1 from public.user_players up where up.player_id = v_player)
     or exists (select 1 from public.app_users u
                 where u.player_id = v_player and u.user_id <> p_user_id)
     or exists (select 1 from internal.game_logins g
                 where g.game_uid = p_game_uid and g.made_account
                   and g.user_id <> p_user_id) then
    v_outcome := 'taken';
  elsif v_player is null or (v_alliance is null and v_role <> 'admin') then
    v_outcome := 'not_on_roster';
  else
    v_outcome := 'added';
    insert into public.user_players (player_id, user_id) values (v_player, p_user_id);
    update public.app_users set player_id = v_player
     where user_id = p_user_id and player_id is null;
    delete from internal.game_logins g
     where g.game_uid = p_game_uid and g.user_id <> p_user_id;
  end if;

  if v_outcome in ('added', 'already') then
    -- The scan confirms the character (0453), and has to be written down: saving
    -- its key below replaces the one that may have been the confirmation. For the
    -- main character that is what a sign-in scan writes too (0438). For any other,
    -- signing in stays off until its owner turns it on (0365): a farm somebody else
    -- plays too must not open the account. Off already stays off.
    if exists (select 1 from public.app_users u
                where u.user_id = p_user_id and u.player_id = v_player)
       and not exists (select 1 from internal.game_login_opt_outs o
                        where o.game_uid = p_game_uid and o.user_id = p_user_id) then
      insert into internal.game_logins (game_uid, user_id, made_account, confirmed)
      values (p_game_uid, p_user_id, false, true)
      on conflict (game_uid) do update set confirmed = true
        where internal.game_logins.user_id = excluded.user_id;
    elsif not exists (select 1 from internal.game_logins g where g.game_uid = p_game_uid) then
      insert into internal.game_login_opt_outs (game_uid, user_id, confirmed)
      values (p_game_uid, p_user_id, true)
      on conflict (game_uid) do update
        set user_id = excluded.user_id, created_at = now(), confirmed = true;
    end if;

    perform internal.game_login_save_key(p_game_uid, p_key, t.store);
    -- On no roster of ours and with no key yet, that saved nothing: keep it as a
    -- saved ID, as save_my_gift_key does (0368).
    if not exists (select 1 from public.gift_player_keys k where k.game_uid = p_game_uid) then
      v_home := internal.gift_key_home(p_game_uid, public.primary_own_alliance());
      if v_home is not null then
        insert into public.gift_extra_players (alliance_id, game_uid, label, added_by)
        select v_home, p_game_uid, left(p.current_name, 40), p_user_id
          from public.players p where p.player_id = v_player
        on conflict (alliance_id, game_uid) do nothing;
        insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, store)
        values (v_home, p_game_uid, p_key, p_user_id, t.store);
      end if;
    end if;
  end if;

  update internal.game_login_tickets x
     set used_at = now(), game_uid = p_game_uid, user_id = p_user_id,
         outcome = case v_outcome when 'added' then 'added' when 'already' then 'added'
                                  when 'taken' then 'taken' else 'refused' end
   where x.token = p_token;
  return query
    select v_outcome, (select p.current_name from public.players p where p.player_id = v_player);
end;
$$;

revoke all on function public.game_login_add(uuid, bigint, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.game_login_add(uuid, bigint, uuid, uuid) to service_role;

comment on function public.game_login_add(uuid, bigint, uuid, uuid) is
  'Links a scanned character to an account already signed in (0458), for the game-login '
  'Edge Function: members only, and only characters on our own rosters unless an admin''s.';
