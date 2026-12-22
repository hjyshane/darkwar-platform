-- 0413: hive_leave_out - the members a hive deal skips, kept per alliance.
--
-- WHY. Every automatic deal in the formation editor - "Fill the empty tiles",
-- "Re-deal everyone not pinned", and the new-plan flow's deal (0407's flow) -
-- hands a tile to everybody on the roster. Every alliance has people who
-- should not get one: a second account, a farm, somebody away for a month. The
-- officer took them off by hand after every deal, on every plan, and the one
-- they forgot stood on an inner tile nobody was going to use. Asked for on
-- 2026-12-21: keep the list once, for the whole alliance, shared by every
-- plan and every planner.
--
-- WHAT IT IS. One row per player left out, in one alliance. The editor drops
-- these players from the pool a deal draws from, and only from that: picking
-- somebody for a tile by hand still works, and a person the plan already
-- holds keeps their tile. That is the difference from removing them from the
-- roster, which nobody here can do and which would also hide them everywhere
-- else.
--
-- WHO. Read and written by hive.plan, the people who deal the tiles. A member
-- does not see the list: "left out of the hive" next to their name is an
-- officer's note, not something to publish to the alliance. Scoped to the
-- alliance on screen like 0402's sheets, so one alliance's list is never
-- another's.
--
-- Deliberately not here: a reason column (the editor shows who added the row
-- and when; a free-text reason is a later decision), any server-side deal (the
-- deal is the browser's, 0165), and any change to the roster or the plan
-- tables. A player who leaves the alliance keeps their row; it does nothing
-- while they are not on the roster and comes back into force if they return.

create table public.hive_leave_out (
  alliance_id uuid not null default public.active_alliance()
    references public.alliances (alliance_id) on delete cascade,
  player_id uuid not null references public.players (player_id) on delete cascade,
  added_by uuid default auth.uid() references auth.users (id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (alliance_id, player_id)
);

comment on table public.hive_leave_out is
  'Players the formation editor''s automatic deals skip, per alliance. Picking '
  'one for a tile by hand still works; this only takes them out of the pool a '
  'fill or re-deal draws from.';

-- Its own topic: the list changes when an officer ticks a box, and that has
-- no business refetching every formation's assignments.
create trigger hive_leave_out_notify
  after insert or update or delete on public.hive_leave_out
  for each statement execute function public.notify_topic_change('hive_leave_out');

alter table public.hive_leave_out enable row level security;

-- revoke-then-grant: the hosted default privileges hand authenticated
-- everything (0207). No update: a row is there or it is not.
revoke all on public.hive_leave_out from anon, authenticated;
grant select, insert, delete on public.hive_leave_out to authenticated;
grant all on public.hive_leave_out to service_role;

create policy planner_read on public.hive_leave_out
  for select to authenticated
  using ((select public.has_permission('hive.plan')));
create policy planner_insert on public.hive_leave_out
  for insert to authenticated
  with check ((select public.has_permission('hive.plan')));
create policy planner_delete on public.hive_leave_out
  for delete to authenticated
  using ((select public.has_permission('hive.plan')));
create policy alliance_scope on public.hive_leave_out as restrictive
  for all to authenticated
  using (alliance_id = (select public.active_alliance()))
  with check (alliance_id = (select public.active_alliance()));
