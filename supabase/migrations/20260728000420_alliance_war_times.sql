-- 0420: alliance_war_times - the season's alliance war, at the hour the game gives
--
-- Owner, 2026-12-22: the Soulstone Scramble's hour should fill itself in, and so
-- should whatever next season calls it. The game sends the latest war with every
-- login (`get.declare.war.info`), with no name on it, so it is one more event of
-- alliance_event_times (0249): `alliance_war`.
--
--   * THE NAME comes from the season the war is in. A season nobody has named
--     here reads "Alliance war"; an officer can rename the entry, and a later
--     reading does not undo that (0249).
--   * WHOSE WAR. The response names no alliance. The login just before it does,
--     within a minute: the two arrive together, and the ten minutes the other
--     events allow would cross an account switch whose login was not captured.
--     Without that login, `raw.avoid_set_at` decides: the instant the alliance
--     last set the hours it will not fight. An earlier war row with the same
--     stamp that was tied to an alliance ties this one too. No match leaves it
--     unplaced, as before, until another reading can tell; the rows it answers
--     go on the board then (alliance_event_times_apply_placed).
--   * ONE WAR AT A TIME. The game names only the latest, so only the newest
--     reading of an alliance's war touches its board, whatever day it is for. An
--     older one synced late must not move the entry back to last week.
--
-- DELIBERATELY NOT HERE: city declarations and fortress wars. They are other
-- commands, whose fields have not been judged.
--
-- APPLY BEFORE the collectors run the new parser: the old check refuses the row.

alter table public.alliance_event_times
  drop constraint alliance_event_times_event_key_check;
alter table public.alliance_event_times
  add constraint alliance_event_times_event_key_check
  check (event_key in ('zombie_siege', 'bio_mutant', 'black_gold', 'alliance_war'));

create index alliance_event_times_war_stamp_idx
  on public.alliance_event_times ((raw ->> 'avoid_set_at'))
  where event_key = 'alliance_war';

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

-- 0344's body, with the war's board and title.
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
begin
  if new.alliance_id is null or new.starts_at < now() - interval '14 days' then
    return new;
  end if;

  v_label := case new.event_key
    when 'zombie_siege' then 'Zombie Siege'
    when 'bio_mutant' then 'Frankie'
    when 'alliance_war' then 'Alliance war'
    else 'Black Gold'
  end;
  if new.event_key = 'alliance_war' then
    select s.season_id into v_season from public.seasons s
     where s.starts_at <= new.starts_at
       and (s.ends_at is null or new.starts_at < s.ends_at)
     order by s.starts_at desc limit 1;
  end if;
  v_title := case new.event_key
    when 'zombie_siege' then 'Zombie Siege'
    when 'bio_mutant' then 'Frankie ' || new.slot
    when 'alliance_war' then case v_season
      when 3 then 'Furnace Fury'
      when 4 then 'Soulstone Scramble'
      else 'Alliance war' end
    else 'Black Gold, team ' || case new.slot when 1 then 'A' when 2 then 'B' else new.slot::text end
  end;
  v_key := new.event_key || ':' || new.slot || ':'
           || to_char((new.starts_at - interval '2 hours') at time zone 'UTC', 'YYYY-MM-DD');

  if exists (
    select 1 from public.alliance_event_times t
     where t.alliance_id = new.alliance_id
       and t.event_key = new.event_key
       and t.slot = new.slot
       and t.snapshot_id <> new.snapshot_id
       and (new.event_key = 'alliance_war'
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

-- Readings nobody could be tied to, answered by one that can be. AFTER the
-- insert, and by name after its board entry, so that each row placed here sees
-- the new one: only the newest of them all may touch the board.
create function internal.place_unplaced_wars()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.alliance_event_times t
     set alliance_id = new.alliance_id
   where t.event_key = 'alliance_war'
     and t.alliance_id is null
     and t.raw ->> 'avoid_set_at' = new.raw ->> 'avoid_set_at';
  return new;
end;
$$;

revoke all on function internal.place_unplaced_wars() from public, anon, authenticated;

create trigger alliance_event_times_apply_placed
  after update of alliance_id on public.alliance_event_times
  for each row
  when (old.alliance_id is null and new.alliance_id is not null)
  execute function internal.apply_alliance_event_time();

create trigger alliance_event_times_place_unplaced
  after insert on public.alliance_event_times
  for each row
  when (new.event_key = 'alliance_war' and new.alliance_id is not null)
  execute function internal.place_unplaced_wars();
