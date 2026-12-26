-- 0457: one_hive_shape_per_name - a saved hive shape names its alliance, so
-- "one shape per name" holds for every one of them.
--
-- THE GAP is the one 0455 closed for the plans and left here. A null
-- alliance_id means the primary alliance (0192), but the unique index
-- (hive_formation_templates_one_per_name, 0194) compares the column as stored,
-- so a null shape and the primary's own could carry the same name. The
-- column's default fills an OMITTED alliance only. The dashboard saves through
-- save_hive_formation_template, which writes the alliance itself (0407), so no
-- button did this; a direct write that spells out `alliance_id: null` did.
--
-- ON UPDATE TOO, unlike 0455. 0330 took the direct update on hive_formations
-- away; planners still hold it on this table (0172), so an edit to null would
-- reopen what the insert closes.
--
-- The trigger sorts after guard_alliance (0194) and so runs after it: somebody
-- viewing a second alliance who sends a null is refused, as before, rather
-- than given a shape there. The column stays nullable, as in 0455: an install
-- with no own alliance has nothing to fill in.

create function public.hive_formation_templates_fill_alliance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.alliance_id := coalesce(new.alliance_id, public.active_alliance());
  return new;
end;
$$;

revoke all on function public.hive_formation_templates_fill_alliance()
  from public, anon, authenticated;

create trigger hive_formation_templates_fill_alliance
  before insert or update on public.hive_formation_templates
  for each row execute function public.hive_formation_templates_fill_alliance();

-- ---------------------------------------------------------------------------
-- The rows already there. updated_at says when somebody last changed the
-- shape, so this repair must not move it (as 0455).
--
-- Where a null shape and the primary's own share a name, both drawings are
-- kept: the primary's keeps the name, being the one 0407's save already picks,
-- and the null one takes the first free "name (2)", "name (3)", and so on.

alter table public.hive_formation_templates
  disable trigger hive_formation_templates_set_updated_at;

do $$
declare
  v_primary uuid := public.primary_own_alliance();
  v_row record;
  v_name text;
  v_n int;
begin
  if v_primary is null then
    return;
  end if;
  for v_row in
    select template_id, name from public.hive_formation_templates
     where alliance_id is null
     order by created_at, template_id
  loop
    v_name := v_row.name;
    v_n := 1;
    -- Against the null rows still waiting as well, so that a new name never
    -- takes one that is already somebody's.
    while exists (
      select 1 from public.hive_formation_templates t
       where t.template_id <> v_row.template_id
         and coalesce(t.alliance_id, v_primary) = v_primary
         and lower(btrim(t.name)) = lower(btrim(v_name))
    ) loop
      v_n := v_n + 1;
      v_name := btrim(v_row.name) || ' (' || v_n || ')';
    end loop;
    update public.hive_formation_templates
       set alliance_id = v_primary, name = v_name
     where template_id = v_row.template_id;
  end loop;
end;
$$;

alter table public.hive_formation_templates
  enable trigger hive_formation_templates_set_updated_at;
