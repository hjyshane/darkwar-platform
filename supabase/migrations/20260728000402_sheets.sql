-- 0402: sheets - spreadsheet-like tables the officers make and keep: a list of
-- people moving in, a member checklist, anything with rows and columns.
--
-- Asked for on 2026-12-14 ("엑셀처럼 테이블 만들어서 관리하는 페이지 — 이민
-- 리스트, 멤버 체크 리스트"). The owner's choices the same day:
--  * officers and admins only, filed under Tools ("tools 아래에 넣어주고
--    admin만 접근 가능하게 / officer랑"). An earlier draft let a sheet be
--    shared with every member; the owner took that out before it shipped;
--  * two kinds of sheet. A FREE sheet's rows are typed or pasted in. A MEMBER
--    sheet's rows are the alliance's roster now: somebody who joins has a row
--    the next time it is read, somebody who leaves keeps theirs only if
--    something was written in it, and is marked as gone;
--  * Migration > Candidates (0293) stays as it is: it reads each candidate's
--    server, power and tier live, which a sheet does not.
--
-- WHAT IS HERE.
--  * sheets: one per table, per alliance. Its kind is fixed when it is made.
--  * sheet_columns: a sheet's columns, each of a kind - text, number,
--    checkbox, dropdown (with its choices, as 0298), date, note. The kind is
--    fixed once made, as 0298's: changing it would reinterpret every cell
--    already written.
--  * sheet_rows: one per row, its cells a jsonb object {column_id: text}. A
--    member sheet's row names its player and is made the first time one of
--    their cells is written; until then the roster alone supplies the row.
--  * read_sheet(): the rows to draw, one per row - and for a member sheet one
--    per roster member, plus anybody gone who has something written.
--  * write_sheet(): any number of cell changes, a pasted block included, and
--    the new rows it needs, in ONE call that merges cell by cell. Two officers typing in different cells
--    of the same row do not overwrite each other, and a paste lands whole or
--    not at all.
--
-- CELLS ARE TEXT, as 0293's extra. The column's kind decides how a cell is
-- drawn, checked and sorted. write_sheet refuses a number that is not one, a
-- checkbox other than '1' (ticked) or '' (not), and a date other than
-- YYYY-MM-DD. A dropdown keeps whatever it is given, so a pasted value that is
-- not in the list is not lost: the page marks it, as 0298's page does.
--
-- WHO. `sheets.manage` (officers and admins by default, in the Permissions
-- grid) is the whole gate: it reads, makes, changes and deletes sheets, their
-- columns, rows and cells. Without it a sheet does not exist. Always the
-- alliance being viewed, and nobody else's.
--
-- LIMITS. 50 columns and 1,000 stored rows a sheet, 2,000 characters a cell:
-- the page loads a sheet whole, and PostgREST answers 1,000 rows a request
-- (the page pages through read_sheet, since a member sheet adds the roster).
--
-- DELIBERATELY NOT HERE. Formulas, merged cells, colours, a history of each
-- cell, and a link from a free sheet's row to a player.

-- ---------------------------------------------------------------------------
-- The capability.

insert into public.capabilities (capability, label, description, sort_order) values
  ('sheets.manage', 'Manage sheets',
   'Read, make, change and delete the alliance''s sheets.', 150);

insert into public.role_permissions (role, capability, allowed)
select r.role, 'sheets.manage', r.role in ('officer', 'admin')
from (values ('viewer'::public.app_role), ('member'), ('officer'), ('admin')) as r(role);

-- ---------------------------------------------------------------------------
-- Tables.

create table public.sheets (
  sheet_id uuid primary key default gen_random_uuid(),
  alliance_id uuid not null default public.active_alliance()
    references public.alliances (alliance_id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 80),
  kind text not null check (kind in ('free', 'members')),
  note text not null default '' check (length(note) <= 500),
  position int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  edited_by_name text
);

create index sheets_alliance_idx on public.sheets (alliance_id, position);

comment on table public.sheets is
  'A spreadsheet-like table of one alliance (0402): free rows, or one row per '
  'roster member. Read and written by sheets.manage only.';
comment on column public.sheets.kind is
  'free: rows typed or pasted in. members: one row per member of the roster now. '
  'Fixed once made.';

create table public.sheet_columns (
  column_id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.sheets (sheet_id) on delete cascade,
  label text not null check (length(btrim(label)) between 1 and 60),
  kind text not null default 'text'
    check (kind in ('text', 'number', 'checkbox', 'dropdown', 'date', 'note')),
  -- A dropdown's choices, in order; empty for every other kind (as 0298).
  options jsonb not null default '[]'::jsonb,
  position int not null default 0,
  created_at timestamptz not null default now(),
  constraint sheet_columns_options_check check (
    jsonb_typeof(options) = 'array'
    and jsonb_array_length(options) <= 50
    and not jsonb_path_exists(options, '$[*] ? (@.type() != "string")')
    and not jsonb_path_exists(options, '$[*] ? (@ == "")')
    and (kind = 'dropdown') = (jsonb_array_length(options) > 0)
  )
);

create unique index sheet_columns_label_idx
  on public.sheet_columns (sheet_id, lower(btrim(label)));

comment on table public.sheet_columns is
  'The columns of a sheet (0402), in position order. The kind is fixed once made; '
  'cells live in sheet_rows.cells under column_id.';

create table public.sheet_rows (
  row_id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.sheets (sheet_id) on delete cascade,
  -- A member sheet's row names its player; a free sheet's never does.
  player_id uuid references public.players (player_id) on delete cascade,
  position int not null default 0,
  -- {column_id: text}; a cleared cell is an absent key.
  cells jsonb not null default '{}'::jsonb check (
    jsonb_typeof(cells) = 'object'
    and not jsonb_path_exists(cells, '$.* ? (@.type() != "string")')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_by_name text
);

create index sheet_rows_sheet_idx on public.sheet_rows (sheet_id, position);
create unique index sheet_rows_player_idx
  on public.sheet_rows (sheet_id, player_id) where player_id is not null;

comment on table public.sheet_rows is
  'One stored row of a sheet (0402): its cells as {column_id: text}. Written only '
  'by write_sheet; a member sheet''s row is made with its first written cell.';

-- ---------------------------------------------------------------------------
-- Triggers: who made it and when it changed are the database's to say, the
-- kind never changes, and a column limit.

create function public.sheets_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    if new.kind is distinct from old.kind then
      raise exception 'a sheet''s kind is fixed once it is made' using errcode = '22023';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.edited_by_name := internal.hive_actor_name();
  return new;
end;
$$;

create function public.sheet_columns_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.sheet_columns c where c.sheet_id = new.sheet_id) >= 50 then
      raise exception 'a sheet holds at most 50 columns' using errcode = '22023';
    end if;
  else
    if new.kind is distinct from old.kind or new.sheet_id is distinct from old.sheet_id then
      raise exception 'a column''s kind and sheet are fixed once it is made'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

-- A removed column's cells go with it, rather than lying in every row unread.
-- Not while the whole sheet is being deleted: its rows are going too.
create function public.sheet_columns_forget()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.sheets s where s.sheet_id = old.sheet_id) then
    update public.sheet_rows r
       set cells = r.cells - old.column_id::text
     where r.sheet_id = old.sheet_id and r.cells ? old.column_id::text;
  end if;
  return old;
end;
$$;

revoke all on function public.sheets_stamp() from public, anon, authenticated;
revoke all on function public.sheet_columns_check() from public, anon, authenticated;
revoke all on function public.sheet_columns_forget() from public, anon, authenticated;

create trigger sheets_stamp
  before insert or update on public.sheets
  for each row execute function public.sheets_stamp();
create trigger guard_alliance
  before insert or update or delete on public.sheets
  for each row execute function public.guard_alliance_row();
create trigger sheet_columns_check
  before insert or update on public.sheet_columns
  for each row execute function public.sheet_columns_check();
create trigger sheet_columns_forget
  after delete on public.sheet_columns
  for each row execute function public.sheet_columns_forget();

create trigger sheets_notify
  after insert or update or delete on public.sheets
  for each statement execute function public.notify_topic_change('sheets');
create trigger sheet_columns_notify
  after insert or update or delete on public.sheet_columns
  for each statement execute function public.notify_topic_change('sheets');
create trigger sheet_rows_notify
  after insert or update or delete on public.sheet_rows
  for each statement execute function public.notify_topic_change('sheets');

-- ---------------------------------------------------------------------------
-- RLS.

alter table public.sheets enable row level security;
alter table public.sheet_columns enable row level security;
alter table public.sheet_rows enable row level security;

-- revoke-then-grant: the hosted default privileges hand authenticated everything (0207).
revoke all on public.sheets from anon, authenticated;
revoke all on public.sheet_columns from anon, authenticated;
revoke all on public.sheet_rows from anon, authenticated;
grant select, insert, update, delete on public.sheets to authenticated;
grant select, insert, update, delete on public.sheet_columns to authenticated;
-- Rows are written only through write_sheet; a row is deleted directly.
grant select, delete on public.sheet_rows to authenticated;
grant all on public.sheets to service_role;
grant all on public.sheet_columns to service_role;
grant all on public.sheet_rows to service_role;

create policy reader on public.sheets
  for select to authenticated
  using ((select public.has_permission('sheets.manage')));
create policy manager_insert on public.sheets
  for insert to authenticated
  with check ((select public.has_permission('sheets.manage')));
create policy manager_update on public.sheets
  for update to authenticated
  using ((select public.has_permission('sheets.manage')))
  with check ((select public.has_permission('sheets.manage')));
create policy manager_delete on public.sheets
  for delete to authenticated
  using ((select public.has_permission('sheets.manage')));
create policy alliance_scope on public.sheets as restrictive
  for all to authenticated
  using (alliance_id = (select public.active_alliance()))
  with check (alliance_id = (select public.active_alliance()));

-- A column or a row needs the capability too, and its sheet to be visible: the
-- exists runs under the sheet's own policies (the alliance being viewed).
create policy reader on public.sheet_columns
  for select to authenticated
  using ((select public.has_permission('sheets.manage')));
create policy manager_insert on public.sheet_columns
  for insert to authenticated
  with check ((select public.has_permission('sheets.manage')));
create policy manager_update on public.sheet_columns
  for update to authenticated
  using ((select public.has_permission('sheets.manage')))
  with check ((select public.has_permission('sheets.manage')));
create policy manager_delete on public.sheet_columns
  for delete to authenticated
  using ((select public.has_permission('sheets.manage')));
create policy sheet_scope on public.sheet_columns as restrictive
  for all to authenticated
  using (exists (select 1 from public.sheets s where s.sheet_id = sheet_columns.sheet_id))
  with check (exists (select 1 from public.sheets s where s.sheet_id = sheet_columns.sheet_id));

create policy reader on public.sheet_rows
  for select to authenticated
  using ((select public.has_permission('sheets.manage')));
create policy manager_delete on public.sheet_rows
  for delete to authenticated
  using ((select public.has_permission('sheets.manage')));
create policy sheet_scope on public.sheet_rows as restrictive
  for all to authenticated
  using (exists (select 1 from public.sheets s where s.sheet_id = sheet_rows.sheet_id));

-- ---------------------------------------------------------------------------
-- Reading: the rows to draw.
--
-- SECURITY INVOKER: the policies above decide, so a sheet the caller may not
-- read returns nothing. A member sheet is the roster now (alliance_roster_
-- latest, never players.current_alliance_id) joined to the stored rows; a
-- stored row whose player left comes back with on_roster false and the name
-- the players table last had. One row per person.

create function public.read_sheet(p_sheet_id uuid)
returns table (
  row_id uuid,
  player_id uuid,
  "position" int,
  name text,
  member_rank int,
  hq_level int,
  power bigint,
  on_roster boolean,
  cells jsonb,
  updated_at timestamptz,
  edited_by_name text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with
  sheet as (
    select s.kind, s.alliance_id from public.sheets s where s.sheet_id = p_sheet_id
  ),
  stored as (
    select r.row_id, r.player_id, r.position, r.cells, r.updated_at, r.edited_by_name
      from public.sheet_rows r
     where r.sheet_id = p_sheet_id
  ),
  roster as (
    select m.player_id, m.name, m.member_rank, m.hq_level, m.power
      from public.alliance_roster_latest m
     where m.alliance_id = (select x.alliance_id from sheet x where x.kind = 'members')
  )
  select r.row_id, null::uuid, r.position, null::text, null::int, null::int, null::bigint,
         null::boolean, r.cells, r.updated_at, r.edited_by_name
    from stored r
   where (select x.kind from sheet x) = 'free'
  union all
  select r.row_id, coalesce(m.player_id, r.player_id), coalesce(r.position, 0),
         coalesce(m.name, p.current_name), m.member_rank, m.hq_level, m.power,
         m.player_id is not null, coalesce(r.cells, '{}'::jsonb), r.updated_at,
         r.edited_by_name
    from roster m
    full join (select * from stored s where s.player_id is not null) r
      on r.player_id = m.player_id
    left join public.players p on p.player_id = r.player_id
   where (select x.kind from sheet x) = 'members'
$$;

comment on function public.read_sheet(uuid) is
  'The rows of one sheet (0402), under the caller''s own policies: a free sheet''s '
  'stored rows, or a member sheet''s roster now joined to its stored rows (a gone '
  'member with something written comes back with on_roster false).';

revoke all on function public.read_sheet(uuid) from public, anon;
grant execute on function public.read_sheet(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Writing: cells, and new rows for them.
--
-- p_new_rows are the ids of rows to add to a free sheet, at its end, in order.
-- The page picks them, so the row it is typing in has its id before the write
-- returns: the next cell typed into the same new row goes to that row, rather
-- than adding another.
--
-- p_cells is a list of {"column": uuid, "value": text} naming the row by one of
--   "row":    a stored row of this sheet, or one of p_new_rows;
--   "player": a member of a member sheet, whose row is made if it has none.
-- An empty value clears the cell. Every change is checked before any is
-- written, and one refusal refuses the call: a paste lands whole or not at all.

create function public.write_sheet(
  p_sheet_id uuid,
  p_cells jsonb default '[]'::jsonb,
  p_new_rows uuid[] default '{}'::uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sheet public.sheets;
  v_name text := internal.hive_actor_name();
  v_kinds jsonb;
  v_rows jsonb;
  v_players jsonb;
  v_stored int;
  v_next int;
  v_adding int := coalesce(cardinality(p_new_rows), 0);
  v_patches jsonb := '{}'::jsonb;
  v_cell jsonb;
  v_column text;
  v_kind text;
  v_value text;
  v_row text;
  v_player uuid;
  v_id uuid;
  v_patch jsonb;
  v_ok boolean;
begin
  if not public.has_permission('sheets.manage') then
    raise exception 'changing a sheet requires the sheets.manage permission'
      using errcode = '42501';
  end if;

  -- The lock: one write to a sheet at a time, so the row limit holds.
  select * into v_sheet
    from public.sheets s
   where s.sheet_id = p_sheet_id and s.alliance_id = public.active_alliance()
   for update;
  if not found then
    raise exception 'that sheet is not in this alliance (it may have been deleted)'
      using errcode = '22023';
  end if;

  if p_cells is null or jsonb_typeof(p_cells) <> 'array' then
    raise exception 'the cells are a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_cells) > 50000 then
    raise exception 'too many cells in one change' using errcode = '22023';
  end if;
  if v_adding > 1000 then
    raise exception 'at most 1,000 new rows at a time' using errcode = '22023';
  end if;
  if v_adding > 0 and v_sheet.kind <> 'free' then
    raise exception 'a member sheet''s rows are its roster' using errcode = '22023';
  end if;

  select coalesce(jsonb_object_agg(c.column_id::text, c.kind), '{}'::jsonb)
    into v_kinds
    from public.sheet_columns c where c.sheet_id = p_sheet_id;
  select coalesce(jsonb_object_agg(r.row_id::text, true), '{}'::jsonb),
         coalesce(jsonb_object_agg(r.player_id::text, r.row_id::text)
                    filter (where r.player_id is not null), '{}'::jsonb),
         count(*), coalesce(max(r.position), 0)
    into v_rows, v_players, v_stored, v_next
    from public.sheet_rows r where r.sheet_id = p_sheet_id;

  if v_stored + v_adding > 1000 then
    raise exception 'a sheet holds at most 1,000 rows' using errcode = '22023';
  end if;

  -- An id already taken (by any sheet's row) fails the primary key: refused.
  insert into public.sheet_rows (row_id, sheet_id, position, edited_by_name)
  select n.id, p_sheet_id, v_next + n.ord::int, v_name
    from unnest(p_new_rows) with ordinality as n(id, ord);
  v_rows := v_rows || coalesce(
    (select jsonb_object_agg(n.id::text, true) from unnest(p_new_rows) as n(id)), '{}'::jsonb);
  v_stored := v_stored + v_adding;

  for v_cell in select e.value from jsonb_array_elements(p_cells) e loop
    if jsonb_typeof(v_cell) <> 'object' then
      raise exception 'a cell is an object' using errcode = '22023';
    end if;

    v_column := v_cell ->> 'column';
    v_kind := v_kinds ->> coalesce(v_column, '');
    if v_kind is null then
      raise exception 'that column is not in this sheet (it may have been removed)'
        using errcode = '22023';
    end if;

    if jsonb_typeof(v_cell -> 'value') is distinct from 'string' then
      raise exception 'a cell''s value is text' using errcode = '22023';
    end if;
    v_value := v_cell ->> 'value';
    if length(v_value) > 2000 then
      raise exception 'a cell holds at most 2,000 characters' using errcode = '22023';
    end if;
    if v_value <> '' then
      if v_kind = 'number' and v_value !~ '^-?[0-9]{1,15}(\.[0-9]{1,6})?$' then
        raise exception '"%" is not a number', v_value using errcode = '22023';
      elsif v_kind = 'checkbox' and v_value <> '1' then
        raise exception 'a checkbox is ticked (1) or empty' using errcode = '22023';
      elsif v_kind = 'date' then
        -- A cast of 2026-02-30 raises rather than answering false, so it is
        -- caught here and refused with the same words as any other non-date.
        begin
          v_ok := v_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  and to_char(v_value::date, 'YYYY-MM-DD') = v_value;
        exception when others then
          v_ok := false;
        end;
        if not v_ok then
          raise exception '"%" is not a date (YYYY-MM-DD)', v_value using errcode = '22023';
        end if;
      end if;
    end if;

    if v_cell ? 'row' then
      v_row := v_cell ->> 'row';
      if v_row is null or not (v_rows ? v_row) then
        raise exception 'that row is not in this sheet (it may have been deleted)'
          using errcode = '22023';
      end if;
    elsif v_cell ? 'player' then
      if v_sheet.kind <> 'members' then
        raise exception 'only a member sheet has a row per player' using errcode = '22023';
      end if;
      v_player := (v_cell ->> 'player')::uuid;
      v_row := v_players ->> v_player::text;
      if v_row is null then
        if not exists (select 1 from public.alliance_roster_latest m
                        where m.alliance_id = v_sheet.alliance_id
                          and m.player_id = v_player) then
          raise exception 'that player is not on this alliance''s roster'
            using errcode = '22023';
        end if;
        if v_stored + 1 > 1000 then
          raise exception 'a sheet holds at most 1,000 rows' using errcode = '22023';
        end if;
        insert into public.sheet_rows (sheet_id, player_id, edited_by_name)
        values (p_sheet_id, v_player, v_name)
        returning row_id into v_id;
        v_row := v_id::text;
        v_players := v_players || jsonb_build_object(v_player::text, v_row);
        v_stored := v_stored + 1;
      end if;
    else
      raise exception 'a cell names its row' using errcode = '22023';
    end if;

    -- A null in the patch is a cleared cell; jsonb_strip_nulls drops it below.
    v_patches := jsonb_set(
      v_patches, array[v_row],
      coalesce(v_patches -> v_row, '{}'::jsonb)
        || jsonb_build_object(v_column, nullif(v_value, '')));
  end loop;

  for v_row, v_patch in select e.key, e.value from jsonb_each(v_patches) e loop
    update public.sheet_rows r
       set cells = jsonb_strip_nulls(r.cells || v_patch),
           updated_at = now(),
           edited_by_name = v_name
     where r.row_id = v_row::uuid;
  end loop;

  -- The sheet's own stamp says when anything in it last changed, and who.
  update public.sheets s set updated_at = now() where s.sheet_id = p_sheet_id;
end;
$$;

comment on function public.write_sheet(uuid, jsonb, uuid[]) is
  'Change cells of one sheet of the alliance being viewed (0402), merged cell by '
  'cell, adding the rows p_new_rows names to a free sheet first. sheets.manage '
  'only; every change is checked and one refusal refuses all.';

revoke all on function public.write_sheet(uuid, jsonb, uuid[]) from public, anon;
grant execute on function public.write_sheet(uuid, jsonb, uuid[]) to authenticated;
