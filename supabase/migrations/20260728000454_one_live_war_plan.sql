-- 0454: one_live_war_plan - a Trade Shop war plan names its alliance, so "one
-- live plan per level" (0393) holds for every plan.
--
-- THE GAP. A null alliance_id means the primary alliance (0192), but 0393's
-- unique index and make_trade_war_plan_live compare the column as stored: null
-- and the primary's own uuid did not collide, and neither took the other down.
-- The column's default fills an OMITTED alliance only. A planner may insert
-- into the table directly, and an insert that spells out `alliance_id: null`
-- kept the null, so two plans of one level could both be live and members read
-- both. The dashboard omits the column, so no button did this.
--
-- THE FIX. The insert trigger fills a null, as capture_plans' does (0452), and
-- the rows that already have one get the primary's uuid. Nothing read a null
-- as anything but "primary": the policy, the guard and the save all coalesce.
--
-- WHAT STAYS NULLABLE. An install with no own alliance has nothing to fill in
-- (0192), so the column takes no NOT NULL. Rows made there stay null.

create or replace function public.trade_war_plans_set_actor()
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

-- ---------------------------------------------------------------------------
-- The rows already there. updated_at orders the planner's list and decides
-- below which plan stays live, so this repair must not move it (as 0330).

alter table public.trade_war_plans disable trigger trade_war_plans_set_updated_at;

-- First the take-down, or the fill would trip the index. Where a null plan and
-- the primary's own are both live for a level, the most recently updated one
-- stays; the other becomes a draft, with its teams and people as they were.
update public.trade_war_plans p
   set is_live = false
  from (select plan_id,
               row_number() over (
                 partition by coalesce(alliance_id, public.primary_own_alliance()), level
                 order by updated_at desc, edited_at desc, plan_id) as place
          from public.trade_war_plans
         where is_live and deleted_at is null) ranked
 where ranked.plan_id = p.plan_id
   and ranked.place > 1;

update public.trade_war_plans
   set alliance_id = public.primary_own_alliance()
 where alliance_id is null
   and public.primary_own_alliance() is not null;

alter table public.trade_war_plans enable trigger trade_war_plans_set_updated_at;
