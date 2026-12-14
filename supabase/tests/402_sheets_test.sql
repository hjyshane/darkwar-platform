-- 0402: sheets. That only sheets.manage (officers and admins) may read, make
-- or change one - a member and a viewer see none - that write_sheet merges cell by cell and refuses a bad
-- cell whole, and that a member sheet's rows are the roster now plus anybody
-- gone who has something written.
begin;
create extension if not exists pgtap with schema extensions;

select plan(58);

-- ---------------------------------------------------------------------------
-- Fixtures: our alliance and a stranger; Ann and Ben on our roster, Cara not;
-- a member account (Ann), an officer and a viewer.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004020a1', 580, 'ext-402', 'SheetOurs', true),
  ('00000000-0000-4000-8000-0000004020a2', 580, 'ext-402-other', 'SheetElsewhere', false);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004020a1"]}');
insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-0000004020b1', 580, 9402000000000001, 'Ann', 900),
  ('00000000-0000-4000-8000-0000004020b2', 580, 9402000000000002, 'Ben', 800),
  ('00000000-0000-4000-8000-0000004020b3', 580, 9402000000000003, 'Cara', 700);

-- One batch, one captured_at: the latest roster is the rows sharing it.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power)
select '00000000-0000-4000-8000-00000000f402', 'al.rank', 'test', 'test:402:' || v.key,
       now() - interval '1 hour', '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000004020a1', 580, v.player_id, v.game_uid, v.name, v.rank,
       v.hq, v.power
from (values
    ('a', '00000000-0000-4000-8000-0000004020b1'::uuid, 9402000000000001::bigint, 'Ann', 4, 30, 900::bigint),
    ('b', '00000000-0000-4000-8000-0000004020b2', 9402000000000002, 'Ben', 2, 25, 800)
  ) as v(key, player_id, game_uid, name, rank, hq, power);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004020c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sheet-member@test.invalid'),
  ('00000000-0000-4000-8000-0000004020c2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sheet-officer@test.invalid'),
  ('00000000-0000-4000-8000-0000004020c3', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sheet-viewer@test.invalid');
insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-0000004020c1', 'member', 'sheet member',
   '00000000-0000-4000-8000-0000004020b1'),
  ('00000000-0000-4000-8000-0000004020c2', 'officer', 'sheet officer', null),
  ('00000000-0000-4000-8000-0000004020c3', 'viewer', 'sheet viewer', null);

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- The stranger's sheet, written as the owner: nobody here may see it.
insert into public.sheets (sheet_id, alliance_id, title, kind)
values ('00000000-0000-4000-8000-0000004020d9', '00000000-0000-4000-8000-0000004020a2',
        'Not ours', 'free');

-- ---------------------------------------------------------------------------
-- Shape.

select has_table('public', 'sheets', 'sheets exists');
select has_table('public', 'sheet_columns', 'sheet_columns exists');
select has_table('public', 'sheet_rows', 'sheet_rows exists');
select has_function('public', 'read_sheet', array['uuid'], 'read_sheet(uuid) exists');
select has_function('public', 'write_sheet', array['uuid', 'jsonb', 'uuid[]'],
  'write_sheet(uuid, jsonb, uuid[]) exists');
select is(
  (select array_agg(role::text order by role::text) from public.role_permissions
    where capability = 'sheets.manage' and allowed and alliance_id is null),
  array['admin', 'officer'],
  'sheets.manage is the officers'' and admins'' by default');

-- ---------------------------------------------------------------------------
-- Making sheets and columns: sheets.manage only.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004020c1');
select throws_ok(
  $$ insert into public.sheets (title, kind) values ('Member sheet', 'free') $$,
  '42501', null, 'a member cannot make a sheet');

select pg_temp.act_as('00000000-0000-4000-8000-0000004020c2');
insert into public.sheets (sheet_id, title, kind, created_by)
values ('00000000-0000-4000-8000-0000004020d1', 'Moving in', 'free',
        '00000000-0000-4000-8000-0000004020c1');
insert into public.sheets (sheet_id, title, kind)
values ('00000000-0000-4000-8000-0000004020d2', 'Checklist', 'members');
select throws_ok(
  $$ insert into public.sheets (title, kind, alliance_id)
     values ('Theirs', 'free', '00000000-0000-4000-8000-0000004020a2') $$,
  '42501', null, 'an officer cannot make a sheet in another alliance');

insert into public.sheet_columns (column_id, sheet_id, label, kind, options, position) values
  ('00000000-0000-4000-8000-0000004020e1', '00000000-0000-4000-8000-0000004020d1', 'Name', 'text', '[]', 10),
  ('00000000-0000-4000-8000-0000004020e2', '00000000-0000-4000-8000-0000004020d1', 'Power', 'number', '[]', 20),
  ('00000000-0000-4000-8000-0000004020e3', '00000000-0000-4000-8000-0000004020d1', 'Asked', 'checkbox', '[]', 30),
  ('00000000-0000-4000-8000-0000004020e4', '00000000-0000-4000-8000-0000004020d1', 'Status', 'dropdown', '["Asked", "Yes", "No"]', 40),
  ('00000000-0000-4000-8000-0000004020e5', '00000000-0000-4000-8000-0000004020d1', 'Arrives', 'date', '[]', 50),
  ('00000000-0000-4000-8000-0000004020f1', '00000000-0000-4000-8000-0000004020d2', 'Shield', 'checkbox', '[]', 10),
  ('00000000-0000-4000-8000-0000004020f2', '00000000-0000-4000-8000-0000004020d2', 'Note', 'note', '[]', 20);
reset role;

select is((select created_by from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d1'),
  '00000000-0000-4000-8000-0000004020c2'::uuid, 'a sheet is made by whoever made it, whatever was sent');
select is((select edited_by_name from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d1'),
  'sheet officer', 'and it names who last changed it');
select is((select alliance_id from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d2'),
  '00000000-0000-4000-8000-0000004020a1'::uuid, 'a sheet belongs to the alliance being viewed');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004020c2');
select throws_ok(
  $$ insert into public.sheet_columns (sheet_id, label, kind)
     values ('00000000-0000-4000-8000-0000004020d1', 'Empty list', 'dropdown') $$,
  '23514', null, 'a dropdown needs its choices');
select throws_ok(
  $$ insert into public.sheet_columns (sheet_id, label, kind)
     values ('00000000-0000-4000-8000-0000004020d1', 'name', 'text') $$,
  '23505', null, 'two columns of a sheet cannot share a name');
select throws_ok(
  $$ update public.sheet_columns set kind = 'text'
      where column_id = '00000000-0000-4000-8000-0000004020e2' $$,
  '22023', null, 'a column''s kind is fixed once made');
select throws_ok(
  $$ update public.sheets set kind = 'members'
      where sheet_id = '00000000-0000-4000-8000-0000004020d1' $$,
  '22023', null, 'a sheet''s kind is fixed once made');
update public.sheet_columns set label = 'Player'
 where column_id = '00000000-0000-4000-8000-0000004020e1';
select is((select label from public.sheet_columns where column_id = '00000000-0000-4000-8000-0000004020e1'),
  'Player', 'an officer renames a column');

select pg_temp.act_as('00000000-0000-4000-8000-0000004020c1');
select throws_ok(
  $$ insert into public.sheet_columns (sheet_id, label, kind)
     values ('00000000-0000-4000-8000-0000004020d2', 'Mine', 'text') $$,
  '42501', null, 'a member cannot add a column');

-- ---------------------------------------------------------------------------
-- Writing a free sheet.

select pg_temp.act_as('00000000-0000-4000-8000-0000004020c2');
-- A paste: two new rows, named by the page, and their cells.
select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
  '[{"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e1", "value": "Zed"},
    {"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e2", "value": "1500000"},
    {"row": "00000000-0000-4000-8000-0000004020a8", "column": "00000000-0000-4000-8000-0000004020e1", "value": "Yan"},
    {"row": "00000000-0000-4000-8000-0000004020a8", "column": "00000000-0000-4000-8000-0000004020e4", "value": "Maybe"}]'::jsonb,
  array['00000000-0000-4000-8000-0000004020a7', '00000000-0000-4000-8000-0000004020a8']::uuid[]);
select is((select count(*)::int from public.read_sheet('00000000-0000-4000-8000-0000004020d1')),
  2, 'a paste adds the rows it needs');
select is(
  (select row_id from public.read_sheet('00000000-0000-4000-8000-0000004020d1') where position = 1),
  '00000000-0000-4000-8000-0000004020a7'::uuid, 'with the ids the page chose, in order');
select is(
  (select cells from public.read_sheet('00000000-0000-4000-8000-0000004020d1') where position = 1),
  '{"00000000-0000-4000-8000-0000004020e1": "Zed", "00000000-0000-4000-8000-0000004020e2": "1500000"}'::jsonb,
  'the first new row holds what was pasted into it');
select is(
  (select cells ->> '00000000-0000-4000-8000-0000004020e4'
     from public.read_sheet('00000000-0000-4000-8000-0000004020d1') where position = 2),
  'Maybe', 'a dropdown keeps a value that is not in its list');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1', '[]',
       array['00000000-0000-4000-8000-0000004020a7']::uuid[]) $$,
  '23505', null, 'a new row cannot take an id already taken');

-- Merge: one cell written, the others kept; an empty value clears.
select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
  '[{"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e3", "value": "1"},
    {"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e2", "value": ""},
    {"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e5", "value": "2026-02-28"}]');
select is(
  (select cells from public.sheet_rows where row_id = '00000000-0000-4000-8000-0000004020a7'),
  '{"00000000-0000-4000-8000-0000004020e1": "Zed", "00000000-0000-4000-8000-0000004020e3": "1", "00000000-0000-4000-8000-0000004020e5": "2026-02-28"}'::jsonb,
  'a write merges cell by cell, and an empty value clears the cell');

-- Refusals: each refuses the whole call.
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
     '[{"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e1", "value": "Changed"},
       {"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e2", "value": "lots"}]') $$,
  '22023', '"lots" is not a number', 'a number column refuses words');
select is(
  (select cells ->> '00000000-0000-4000-8000-0000004020e1' from public.sheet_rows where row_id = '00000000-0000-4000-8000-0000004020a7'),
  'Zed', 'and the good cell beside it was not written either');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
     '[{"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e3", "value": "yes"}]') $$,
  '22023', null, 'a checkbox is 1 or empty');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
     '[{"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020e5", "value": "2026-02-30"}]') $$,
  '22023', '"2026-02-30" is not a date (YYYY-MM-DD)', 'a date must be one');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
     '[{"row": "00000000-0000-4000-8000-0000004020a7", "column": "00000000-0000-4000-8000-0000004020f1", "value": "1"}]') $$,
  '22023', null, 'a column of another sheet is refused');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
     '[{"row": "00000000-0000-4000-8000-0000004020ff", "column": "00000000-0000-4000-8000-0000004020e1", "value": "x"}]') $$,
  '22023', null, 'a row not in the sheet is refused');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1', '[]',
       array(select gen_random_uuid() from generate_series(1, 999))) $$,
  '22023', 'a sheet holds at most 1,000 rows', 'a sheet stops at 1,000 rows');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d2', '[]',
       array[gen_random_uuid()]) $$,
  '22023', null, 'a member sheet adds no rows of its own');

-- ---------------------------------------------------------------------------
-- A member sheet: the roster now, and anybody gone with something written.

select public.write_sheet('00000000-0000-4000-8000-0000004020d2',
  '[{"player": "00000000-0000-4000-8000-0000004020b1", "column": "00000000-0000-4000-8000-0000004020f1", "value": "1"}]');
select is(
  (select count(*)::int from public.sheet_rows where sheet_id = '00000000-0000-4000-8000-0000004020d2'),
  1, 'a member''s row is stored with their first written cell, and only theirs');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d2',
     '[{"player": "00000000-0000-4000-8000-0000004020b3", "column": "00000000-0000-4000-8000-0000004020f1", "value": "1"}]') $$,
  '22023', 'that player is not on this alliance''s roster',
  'a player off the roster gets no new row');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d1',
     '[{"player": "00000000-0000-4000-8000-0000004020b1", "column": "00000000-0000-4000-8000-0000004020e1", "value": "x"}]') $$,
  '22023', null, 'a free sheet has no row per player');
reset role;

-- Cara left with a note written (stored as the owner: she is not on the roster now).
insert into public.sheet_rows (sheet_id, player_id, cells)
values ('00000000-0000-4000-8000-0000004020d2', '00000000-0000-4000-8000-0000004020b3',
        '{"00000000-0000-4000-8000-0000004020f2": "moved to 578"}');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004020c2');
select is(
  (select array_agg(name || ':' || on_roster::text order by name)
     from public.read_sheet('00000000-0000-4000-8000-0000004020d2')),
  array['Ann:true', 'Ben:true', 'Cara:false'],
  'a member sheet reads the roster, plus a gone member who has something written');
select is(
  (select count(*)::int from public.read_sheet('00000000-0000-4000-8000-0000004020d2')
    where name = 'Ben' and row_id is null and cells = '{}'::jsonb),
  1, 'a member with nothing written has a row with no id and no cells');
select is(
  (select member_rank from public.read_sheet('00000000-0000-4000-8000-0000004020d2') where name = 'Ann'),
  4, 'and the roster''s rank beside it');

-- ---------------------------------------------------------------------------
-- Reading: who sees what. The negative cases are the point (§20.2).

-- A member on the roster, with their own row on the member sheet, still sees
-- nothing: sheets are the officers' and admins' (owner, 2026-12-14).
select pg_temp.act_as('00000000-0000-4000-8000-0000004020c1');
select is((select count(*)::int from public.sheets), 0, 'a member reads no sheet at all');
select is((select count(*)::int from public.read_sheet('00000000-0000-4000-8000-0000004020d1')),
  0, 'a member reads no row of a free sheet through read_sheet');
select is(
  (select count(*)::int from public.sheet_rows where sheet_id = '00000000-0000-4000-8000-0000004020d1'),
  0, 'nor from the table');
select is(
  (select count(*)::int from public.sheet_columns where sheet_id = '00000000-0000-4000-8000-0000004020d1'),
  0, 'nor its columns');
select is((select count(*)::int from public.read_sheet('00000000-0000-4000-8000-0000004020d2')),
  0, 'a member reads no row of a member sheet, their own included');
select is(
  (select count(*)::int from public.sheet_rows where sheet_id = '00000000-0000-4000-8000-0000004020d2'),
  0, 'nor from the table');
select is(
  (select count(*)::int from public.sheet_columns where sheet_id = '00000000-0000-4000-8000-0000004020d2'),
  0, 'nor its columns');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d2',
     '[{"player": "00000000-0000-4000-8000-0000004020b1", "column": "00000000-0000-4000-8000-0000004020f1", "value": ""}]') $$,
  '42501', null, 'a member cannot write a sheet');
delete from public.sheet_rows where sheet_id = '00000000-0000-4000-8000-0000004020d2';
update public.sheets set title = 'Mine now' where sheet_id = '00000000-0000-4000-8000-0000004020d2';
delete from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d2';

select pg_temp.act_as('00000000-0000-4000-8000-0000004020c3');
select is((select count(*)::int from public.sheets), 0, 'a viewer reads no sheet at all');
select is((select count(*)::int from public.read_sheet('00000000-0000-4000-8000-0000004020d2')),
  0, 'nor a member sheet''s rows');

select pg_temp.act_as('00000000-0000-4000-8000-0000004020c2');
select is((select count(*)::int from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d9'),
  0, 'an officer does not see another alliance''s sheet');
select throws_ok(
  $$ select public.write_sheet('00000000-0000-4000-8000-0000004020d9', '[]') $$,
  '22023', null, 'nor write to it');
update public.sheets set title = 'Taken' where sheet_id = '00000000-0000-4000-8000-0000004020d9';
reset role;

select is((select count(*)::int from public.sheet_rows where sheet_id = '00000000-0000-4000-8000-0000004020d2'),
  2, 'the member''s delete removed no row');
select is((select title from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d2'),
  'Checklist', 'the member''s rename changed nothing');
select is((select count(*)::int from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d2'),
  1, 'the member''s delete of the sheet removed nothing');
select is((select title from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d9'),
  'Not ours', 'the officer''s rename of another alliance''s sheet changed nothing');

-- ---------------------------------------------------------------------------
-- Columns: a removed one takes its cells; fifty at most.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004020c2');
delete from public.sheet_columns where column_id = '00000000-0000-4000-8000-0000004020e3';
reset role;
select is(
  (select count(*)::int from public.sheet_rows
    where sheet_id = '00000000-0000-4000-8000-0000004020d1'
      and cells ? '00000000-0000-4000-8000-0000004020e3'),
  0, 'a removed column''s cells go with it');
select is(
  (select cells ->> '00000000-0000-4000-8000-0000004020e1' from public.sheet_rows
    where row_id = '00000000-0000-4000-8000-0000004020a7'::uuid),
  'Zed', 'and the other cells stay');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004020c2');
insert into public.sheet_columns (sheet_id, label)
select '00000000-0000-4000-8000-0000004020d1', 'Extra ' || n from generate_series(1, 46) n;
select throws_ok(
  $$ insert into public.sheet_columns (sheet_id, label)
     values ('00000000-0000-4000-8000-0000004020d1', 'One too many') $$,
  '22023', 'a sheet holds at most 50 columns', 'a sheet stops at 50 columns');

-- Deleting a sheet takes its columns and rows.
delete from public.sheets where sheet_id = '00000000-0000-4000-8000-0000004020d1';
reset role;
select is((select count(*)::int from public.sheet_columns where sheet_id = '00000000-0000-4000-8000-0000004020d1'),
  0, 'a deleted sheet''s columns go with it');
select is((select count(*)::int from public.sheet_rows where sheet_id = '00000000-0000-4000-8000-0000004020d1'),
  0, 'and its rows');

select * from finish();
rollback;
