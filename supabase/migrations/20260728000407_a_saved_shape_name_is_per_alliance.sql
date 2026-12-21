-- 0407: a_saved_shape_name_is_per_alliance - save_hive_formation_template
-- looks the name up in the alliance being viewed, not across the install.
--
-- WHY. 0172 upserts a saved shape by name: saving 'Bear rally' again replaces
-- the shape already stored under that name. 0194 then made template names
-- unique per alliance (alliance_id, lower(btrim(name))) and put a guard
-- trigger on the table, but the function's lookup was left as it was:
--
--   select template_id ... where lower(btrim(name)) = lower(btrim(p_name))
--
-- It runs as its owner, so RLS does not narrow that select, and it finds
-- ANOTHER alliance's shape of the same name as readily as its own. The delete
-- of that shape's slots then meets 0194's guard and the save fails with 42501,
-- "that belongs to another alliance". So an officer could not save a shape
-- under any name another alliance on the install had already used, and the
-- message blamed them for touching something they had never seen. With both
-- alliances holding the name, the select took whichever row came first.
--
-- The guard did its job: nothing crossed over. The fix is to ask the right
-- question, in the alliance on screen, the same way the table's RLS policy
-- does (a row with no alliance counts as the primary's). The new row is
-- placed there explicitly too, rather than by the column default alone.
--
-- Deliberately not changed: everything else in 0172's body (the checks, the
-- overlap message, empty-and-refill), its signature, and its grants.

create or replace function public.save_hive_formation_template(
  p_name text,
  p_note text,
  p_slots jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_template_id uuid;
  v_alliance uuid := public.active_alliance();
  clash record;
begin
  if not public.has_permission('hive.plan') then
    raise exception 'saving a hive shape requires the hive.plan permission'
      using errcode = '42501';
  end if;
  if p_name is null or length(btrim(p_name)) = 0 then
    raise exception 'a saved shape needs a name' using errcode = '22023';
  end if;
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' then
    raise exception 'the shape must be a json array of {dx, dy} objects'
      using errcode = '22023';
  end if;
  if jsonb_array_length(p_slots) = 0 then
    raise exception 'there is nothing drawn to save' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_slots) as i(dx int, dy int)
     where i.dx is null or i.dy is null
  ) then
    raise exception 'every tile needs an integer dx and dy' using errcode = '22023';
  end if;

  -- The same intersection the constraint uses, said in language an officer
  -- can act on. Kept identical to 0170's so the friendly message and the
  -- guarantee cannot come to disagree about which shapes are legal.
  select a.dx as adx, a.dy as ady, b.dx as bdx, b.dy as bdy
    into clash
    from jsonb_to_recordset(p_slots) as a(dx int, dy int, span_x int, span_y int)
    join jsonb_to_recordset(p_slots) as b(dx int, dy int, span_x int, span_y int)
      on (a.dx, a.dy) < (b.dx, b.dy)
     and int4range(a.dx - (coalesce(a.span_x, 3) - 1) / 2,
                   a.dx - (coalesce(a.span_x, 3) - 1) / 2 + coalesce(a.span_x, 3))
         && int4range(b.dx - (coalesce(b.span_x, 3) - 1) / 2,
                      b.dx - (coalesce(b.span_x, 3) - 1) / 2 + coalesce(b.span_x, 3))
     and int4range(a.dy - (coalesce(a.span_y, 3) - 1) / 2,
                   a.dy - (coalesce(a.span_y, 3) - 1) / 2 + coalesce(a.span_y, 3))
         && int4range(b.dy - (coalesce(b.span_y, 3) - 1) / 2,
                      b.dy - (coalesce(b.span_y, 3) - 1) / 2 + coalesce(b.span_y, 3))
   limit 1;
  if found then
    raise exception
      'two tiles would share ground: the one at %,% and the one at %,% overlap at their sizes',
      clash.adx, clash.ady, clash.bdx, clash.bdy
      using errcode = '23514';
  end if;

  -- In the alliance on screen only (0407). A row with no alliance is the
  -- primary's, as in the table's policy; were the primary to hold the name
  -- both ways, its own row is the one meant.
  select t.template_id into v_template_id
    from public.hive_formation_templates t
   where lower(btrim(t.name)) = lower(btrim(p_name))
     and coalesce(t.alliance_id, public.primary_own_alliance())
         is not distinct from v_alliance
   order by t.alliance_id nulls last
   limit 1;

  if v_template_id is null then
    insert into public.hive_formation_templates (name, note, created_by, alliance_id)
    values (btrim(p_name), coalesce(p_note, ''), auth.uid(), v_alliance)
    returning template_id into v_template_id;
  else
    -- Emptied and refilled rather than reconciled. A template has no ids
    -- anything else points at, so there is nothing a diff would preserve —
    -- and the delete is what makes the refill's exclusion constraint pass.
    delete from public.hive_formation_template_slots
     where template_id = v_template_id;
    update public.hive_formation_templates
       set note = coalesce(p_note, note)
     where template_id = v_template_id;
  end if;

  insert into public.hive_formation_template_slots
    (template_id, dx, dy, span_x, span_y, kind, colour, label, ordinal)
  select v_template_id, i.dx, i.dy,
         coalesce(i.span_x, 3), coalesce(i.span_y, 3),
         coalesce(i.kind, 'base'), i.colour,
         coalesce(i.label, ''), coalesce(i.ordinal, 0)
    from jsonb_to_recordset(p_slots)
      as i(dx int, dy int, span_x int, span_y int, kind text, colour text,
           label text, ordinal int);

  return v_template_id;
end;
$$;

comment on function public.save_hive_formation_template(text, text, jsonb) is
  'Store a drawn shape under a name, replacing the shape the alliance being '
  'viewed already stores under that name. Carries no anchor, no server and '
  'nobody standing on the tiles.';
