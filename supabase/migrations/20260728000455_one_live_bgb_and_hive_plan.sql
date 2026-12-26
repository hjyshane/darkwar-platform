-- 0455: one_live_bgb_and_hive_plan - a Black Gold plan and a hive plan name
-- their alliance, so "one live plan" holds for every one of them.
--
-- THE GAP is 0454's, in the two tables 0393 was copied from. A null
-- alliance_id means the primary alliance (0192), but the unique indexes
-- (bgb_plans_one_live_per_team, 0331; hive_formation_one_active_per_server,
-- 0194) and the make-live functions compare the column as stored, so null and
-- the primary's own uuid did not collide and neither took the other down. The
-- column's default fills an OMITTED alliance only; a planner's direct insert
-- that spells out `alliance_id: null` kept the null, and two plans of one team,
-- or of one server, could both be live. The dashboard omits the column, so no
-- button did this.
--
-- THE FIX is 0454's too: the insert triggers fill a null, and the rows that
-- already have one get the primary's uuid. Nothing gives a null a meaning of
-- its own: the policies, the guard and the roster lookups read it as the primary.
--
-- NOT HERE. Saved hive shapes (hive_formation_templates) have no live flag;
-- their names are 0407's. The columns stay nullable: an install with no own
-- alliance has nothing to fill in (0192), and rows made there stay null.

create or replace function public.bgb_plans_set_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.alliance_id := coalesce(new.alliance_id, public.active_alliance());
  new.created_by := auth.uid();
  new.version := 1;
  new.is_live := false;
  new.edited_at := now();
  new.edited_by := auth.uid();
  new.edited_by_name := internal.hive_actor_name();
  new.deleted_at := null;
  new.deleted_by := null;
  new.deleted_by_name := null;
  return new;
end;
$$;

-- 0330's body with the first line of the insert branch added.
create or replace function public.hive_formations_set_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.alliance_id := coalesce(new.alliance_id, public.active_alliance());
    new.created_by := auth.uid();
    new.version := 1;
    new.edited_at := now();
    new.edited_by := auth.uid();
    new.edited_by_name := internal.hive_actor_name();
    new.deleted_at := null;
    new.deleted_by := null;
    new.deleted_by_name := null;
  else
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- The rows already there. updated_at orders the planner's list and decides
-- below which plan stays live, so this repair must not move it (as 0330).
--
-- First the take-down, or the fill would trip the index. Where a null plan and
-- the primary's own are both live, the most recently updated one stays; the
-- other becomes a draft, with its people and tiles as they were.

alter table public.bgb_plans disable trigger bgb_plans_set_updated_at;

update public.bgb_plans p
   set is_live = false
  from (select plan_id,
               row_number() over (
                 partition by coalesce(alliance_id, public.primary_own_alliance()), team_index
                 order by updated_at desc, edited_at desc, plan_id) as place
          from public.bgb_plans
         where is_live and deleted_at is null) ranked
 where ranked.plan_id = p.plan_id
   and ranked.place > 1;

update public.bgb_plans
   set alliance_id = public.primary_own_alliance()
 where alliance_id is null
   and public.primary_own_alliance() is not null;

alter table public.bgb_plans enable trigger bgb_plans_set_updated_at;

alter table public.hive_formations disable trigger hive_formations_set_updated_at;

update public.hive_formations f
   set is_active = false
  from (select formation_id,
               row_number() over (
                 partition by coalesce(alliance_id, public.primary_own_alliance()), server_id
                 order by updated_at desc, edited_at desc, formation_id) as place
          from public.hive_formations
         where is_active) ranked
 where ranked.formation_id = f.formation_id
   and ranked.place > 1;

update public.hive_formations
   set alliance_id = public.primary_own_alliance()
 where alliance_id is null
   and public.primary_own_alliance() is not null;

alter table public.hive_formations enable trigger hive_formations_set_updated_at;
