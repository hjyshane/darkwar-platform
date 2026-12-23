-- 0421: city_war_times - our declarations of war on a city, at the hour they open
--
-- Owner, 2026-12-22: every alliance event's hour should fill itself in. The game
-- sends the open city declarations with every login (`alliance.declare.war.get`):
-- who declared, which city, when the attack opens and closes. One more event of
-- alliance_event_times (0249): `city_war`. Six of six declarations that could be
-- checked against the world news were that alliance taking that city 1-44 minutes
-- after the start (docs/runbooks/capture-sweep.md).
--
--   * WHOSE. The list is everybody's. Each row names the alliance that declared,
--     by the game's id, so the login is not asked. An id we do not know stays
--     unplaced; no alliance is created for it.
--   * ON A BOARD ONLY IF OURS (`alliances.is_own`). The others are kept as rows.
--   * THE SLOT IS THE CITY, so war on two cities is two entries and one never
--     moves the other. The same city declared on again moves its own entry while
--     that is still ahead, and only the newest reading of a city may.
--   * THE TITLE is "City attack: Lv 1 (501, 946)". The response has only the city's
--     number; its level and place are in the client's own `worldcity` table, which
--     the dump keeps in the database (0343). 64 of 64 cities seen on the map stand
--     where that table says. A number the dump does not have is "City attack" alone.
--   * NOT ITS NAME. `worldcity.name` is the name outside the seasons: a level 4 is
--     "Energy Center" there and Theater in Season 4 (owner, 2026-12-22). The season's
--     key is in `season_dialog`, but the dump does not keep the text of those keys.
--
-- DELIBERATELY NOT HERE: a city of ours being attacked (the response does not say
-- who holds the city), and a declaration that was withdrawn (never seen, so its
-- entry stays until an officer hides it).
--
-- APPLY BEFORE the collectors run the new parser: the old check refuses the row.

alter table public.alliance_event_times
  drop constraint alliance_event_times_event_key_check;
alter table public.alliance_event_times
  add constraint alliance_event_times_event_key_check
  check (event_key in ('zombie_siege', 'bio_mutant', 'black_gold', 'alliance_war', 'city_war'));

comment on column public.alliance_event_times.slot is
  'Black Gold: the team (1 = A, 2 = B). Frankie: the battle of the day (1, 2). '
  'City war: the city''s id (0421). Otherwise 1.';

-- 0420's body, with the declarer looked up for a city war.
create or replace function internal.event_time_alliance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.alliance_id is not null then
    return new;
  end if;
  -- A city declaration says who declared it, and most are somebody else's: the
  -- account that was logged in must never answer for it.
  if new.event_key = 'city_war' then
    select a.alliance_id into new.alliance_id
      from public.alliances a
     where a.external_id = new.alliance_external_id
     order by a.is_own desc, (a.server_id = new.collected_from_server_id) desc, a.alliance_id
     limit 1;
    return new;
  end if;
  -- The account that logged in just before this response came back.
  select m.alliance_id into new.alliance_id
    from public.account_state_snapshots a
    join public.alliance_member_snapshots m on m.player_id = a.player_id
   where a.collector_id = new.collector_id
     and a.player_id is not null
     and a.captured_at <= new.captured_at
     and a.captured_at > new.captured_at
         - case when new.event_key = 'alliance_war' then interval '1 minute'
                else interval '10 minutes' end
   order by a.captured_at desc, m.captured_at desc
   limit 1;
  if new.event_key <> 'alliance_war' or new.raw ->> 'avoid_set_at' is null then
    return new;
  end if;
  if new.alliance_id is null then
    select t.alliance_id into new.alliance_id
      from public.alliance_event_times t
     where t.event_key = 'alliance_war'
       and t.alliance_id is not null
       and t.raw ->> 'avoid_set_at' = new.raw ->> 'avoid_set_at'
     order by t.captured_at desc
     limit 1;
  end if;
  return new;
end;
$$;

revoke all on function internal.event_time_alliance() from public, anon, authenticated;

-- 0420's body, with the city war's board, title and gate.
create or replace function internal.apply_alliance_event_time()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_category text := 'game_' || new.event_key;
  v_key text;
  v_title text;
  v_label text;
  v_season int;
  v_city jsonb;
begin
  if new.alliance_id is null or new.starts_at < now() - interval '14 days' then
    return new;
  end if;
  -- Only our own alliances' declarations belong on a board.
  if new.event_key = 'city_war' and not exists (
    select 1 from public.alliances a
     where a.alliance_id = new.alliance_id and a.is_own
  ) then
    return new;
  end if;

  v_label := case new.event_key
    when 'zombie_siege' then 'Zombie Siege'
    when 'bio_mutant' then 'Frankie'
    when 'alliance_war' then 'Alliance war'
    when 'city_war' then 'City attack'
    else 'Black Gold'
  end;
  if new.event_key = 'alliance_war' then
    select s.season_id into v_season from public.seasons s
     where s.starts_at <= new.starts_at
       and (s.ends_at is null or new.starts_at < s.ends_at)
     order by s.starts_at desc limit 1;
  end if;
  if new.event_key = 'city_war' then
    -- The only slow read here (a 7 MB table), and only for our own declarations.
    select r.rows -> new.slot::text into v_city
      from public.game_datatable_rows r
     where r.table_name = 'worldcity' and r.rows ? new.slot::text;
    v_title := 'City attack'
      || coalesce(': Lv ' || (v_city ->> 'level')
                  || ' (' || (v_city #>> '{location,0}') || ', '
                  || (v_city #>> '{location,1}') || ')', '');
  else
    v_title := case new.event_key
      when 'zombie_siege' then 'Zombie Siege'
      when 'bio_mutant' then 'Frankie ' || new.slot
      when 'alliance_war' then case v_season
        when 3 then 'Furnace Fury'
        when 4 then 'Soulstone Scramble'
        else 'Alliance war' end
      else 'Black Gold, team ' || case new.slot when 1 then 'A' when 2 then 'B' else new.slot::text end
    end;
  end if;
  v_key := new.event_key || ':' || new.slot || ':'
           || to_char((new.starts_at - interval '2 hours') at time zone 'UTC', 'YYYY-MM-DD');

  if exists (
    select 1 from public.alliance_event_times t
     where t.alliance_id = new.alliance_id
       and t.event_key = new.event_key
       and t.slot = new.slot
       and t.snapshot_id <> new.snapshot_id
       and (new.event_key in ('alliance_war', 'city_war')
            or to_char((t.starts_at - interval '2 hours') at time zone 'UTC', 'YYYY-MM-DD')
             = to_char((new.starts_at - interval '2 hours') at time zone 'UTC', 'YYYY-MM-DD'))
       and t.captured_at > new.captured_at
  ) then
    return new;
  end if;

  insert into public.schedule_categories (alliance_id, category, label, sort_order)
  values (new.alliance_id, v_category, v_label, 100)
  on conflict (alliance_id, category) do nothing;

  -- A moved pick moves the soonest future entry of that event and slot, keeping
  -- its id, message, steps and history. A locked entry is the officer's now.
  if not exists (
    select 1 from public.schedule_events e
     where e.alliance_id = new.alliance_id and e.source_key = v_key
  ) then
    update public.schedule_events e
       set source_key = v_key,
           starts_at = new.starts_at,
           ends_at = new.ends_at,
           updated_at = now()
     where e.schedule_event_id = (
       select o.schedule_event_id from public.schedule_events o
        where o.alliance_id = new.alliance_id
          and o.source = 'captured'
          and not o.times_locked
          and o.source_key like new.event_key || ':' || new.slot || ':%'
          and o.source_key <> v_key
          and o.starts_at > now()
        order by o.starts_at
        limit 1);
  end if;

  delete from public.schedule_events e
   where e.alliance_id = new.alliance_id
     and e.source = 'captured'
     and not e.times_locked
     and e.source_key like new.event_key || ':' || new.slot || ':%'
     and e.source_key <> v_key
     and e.starts_at > now();

  insert into public.schedule_events
    (alliance_id, title, body, category, starts_at, ends_at, source, source_key)
  values (
    new.alliance_id, v_title, null, v_category,
    new.starts_at, new.ends_at, 'captured', v_key)
  on conflict (alliance_id, source_key) where source_key is not null do update
    set starts_at = excluded.starts_at,
        ends_at = excluded.ends_at,
        updated_at = now()
   where not schedule_events.times_locked;
  return new;
exception when others then
  raise warning 'apply_alliance_event_time: % (%)', sqlerrm, sqlstate;
  return new;
end;
$$;

revoke all on function internal.apply_alliance_event_time() from public, anon, authenticated;

-- An alliance that turns out to be ours after its declarations were read (its
-- roster arrives, or an admin pins it). The same declaration read again is the
-- same row, so nothing else would ever put it on the board. Placing the rows that
-- are still open afresh runs alliance_event_times_apply_placed (0420), and also
-- ties the ones that came in before the alliance was known at all.
create function internal.place_own_city_wars()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.alliance_event_times t
     set alliance_id = null
   where t.event_key = 'city_war'
     and t.alliance_external_id = new.external_id
     and coalesce(t.ends_at, t.starts_at) > now();
  update public.alliance_event_times t
     set alliance_id = new.alliance_id
   where t.event_key = 'city_war'
     and t.alliance_id is null
     and t.alliance_external_id = new.external_id
     and coalesce(t.ends_at, t.starts_at) > now();
  return new;
end;
$$;

revoke all on function internal.place_own_city_wars() from public, anon, authenticated;

create trigger alliances_place_own_city_wars
  after update of is_own on public.alliances
  for each row
  when (new.is_own and not old.is_own)
  execute function internal.place_own_city_wars();
