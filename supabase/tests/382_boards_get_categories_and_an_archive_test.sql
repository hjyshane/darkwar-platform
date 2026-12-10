-- 0382: board categories the alliance names, the archive, and "edited" meaning
-- the words changed.
--
-- The negatives are the point (§20.2): a stranger reads no category, a member
-- manages none, an officer manages guides' and not notices', and nobody sees
-- another alliance's list. Each "cannot" sits beside a "can" in the same setup,
-- so a policy that hid everything would not pass.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

-- Fixtures ------------------------------------------------------------------

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values
  ('00000000-0000-4000-8000-000000382a01', 580, 'ext-382-a', 'Alpha 382', 'A82'),
  ('00000000-0000-4000-8000-000000382a02', 581, 'ext-382-b', 'Bravo 382', 'B82');

delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000382a01",
                                           "00000000-0000-4000-8000-000000382a02"]}');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000382b01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'cat-admin@test.invalid'),
  ('00000000-0000-4000-8000-000000382b02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'cat-officer@test.invalid'),
  ('00000000-0000-4000-8000-000000382b03', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'cat-member@test.invalid'),
  -- Signed in, no app_users row: what a stranger who found the URL looks like.
  ('00000000-0000-4000-8000-000000382b04', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'cat-nobody@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000382b01', 'admin'),
  ('00000000-0000-4000-8000-000000382b02', 'officer'),
  ('00000000-0000-4000-8000-000000382b03', 'member');

-- Written as the owner, so no policy is what places them.
insert into public.post_categories (category_id, alliance_id, board, label, sort_order) values
  ('00000000-0000-4000-8000-000000382c01', '00000000-0000-4000-8000-000000382a01',
   'guides', 'Arena', 1),
  ('00000000-0000-4000-8000-000000382c02', '00000000-0000-4000-8000-000000382a01',
   'notices', 'War', 1),
  ('00000000-0000-4000-8000-000000382c03', '00000000-0000-4000-8000-000000382a02',
   'guides', 'Bravo only', 1);

create function pg_temp.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true),
         set_config('request.headers', '{}', true);
$$;

-- Reading -------------------------------------------------------------------

set local role authenticated;

-- 1-3. A member of Alpha reads both of Alpha's lists and not Bravo's.
select pg_temp.as_user('00000000-0000-4000-8000-000000382b03');
select is((select count(*)::int from public.post_categories where label = 'Arena'), 1,
  'a member reads the guides list');
select is((select count(*)::int from public.post_categories where label = 'War'), 1,
  'and the notices list');
select is((select count(*)::int from public.post_categories where label = 'Bravo only'), 0,
  'and not another alliance''s list');

-- 4. The negative §20.2 asks for: signed in, no role, nothing.
select pg_temp.as_user('00000000-0000-4000-8000-000000382b04');
select is((select count(*)::int from public.post_categories
            where category_id in ('00000000-0000-4000-8000-000000382c01',
                                  '00000000-0000-4000-8000-000000382c02')), 0,
  'a signed-in stranger reads no category');

-- Managing ------------------------------------------------------------------

-- 5. A member reads the list and cannot add to it.
select pg_temp.as_user('00000000-0000-4000-8000-000000382b03');
select throws_ok(
  $$ insert into public.post_categories (board, label) values ('guides', 'Member made') $$,
  '42501', NULL,
  'a member cannot add a guide category');

-- 6-7. An officer edits guides, so manages the guides list — and not notices'.
select pg_temp.as_user('00000000-0000-4000-8000-000000382b02');
select lives_ok(
  $$ insert into public.post_categories (board, label) values ('guides', 'Siege') $$,
  'an officer adds a guide category');
select throws_ok(
  $$ insert into public.post_categories (board, label) values ('notices', 'Officer notice') $$,
  '42501', NULL,
  'and cannot add a notice category');

-- 8. The officer's new row landed in the alliance being viewed.
reset role;
select is(
  (select alliance_id from public.post_categories where label = 'Siege'),
  '00000000-0000-4000-8000-000000382a01'::uuid,
  'a new category lands in the viewed alliance');
set local role authenticated;

-- 9. An admin manages the notices list.
select pg_temp.as_user('00000000-0000-4000-8000-000000382b01');
select lives_ok(
  $$ insert into public.post_categories (board, label) values ('notices', 'Rules') $$,
  'an admin adds a notice category');

-- 10-11. One pile per name, and no blank chips.
select throws_ok(
  $$ insert into public.post_categories (board, label) values ('guides', '  arena ') $$,
  '23505', NULL,
  'the same name in another case is refused on the same board');
select throws_ok(
  $$ insert into public.post_categories (board, label) values ('guides', '   ') $$,
  '23514', NULL,
  'a blank name is refused');

-- 12. The same name on the other board is a different pile, and allowed.
select lives_ok(
  $$ insert into public.post_categories (board, label) values ('notices', 'Arena') $$,
  'the same name on the other board is allowed');

-- 13. A member cannot rename one either: RLS filters the update to nothing.
select pg_temp.as_user('00000000-0000-4000-8000-000000382b03');
update public.post_categories set label = 'Renamed by a member'
 where category_id = '00000000-0000-4000-8000-000000382c01';
reset role;
select is(
  (select label from public.post_categories
    where category_id = '00000000-0000-4000-8000-000000382c01'),
  'Arena',
  'a member''s rename changes nothing');

-- Filing posts --------------------------------------------------------------

-- 14. Filing a guide writes the label into `category`, for dw-notify.
insert into public.guides (guide_id, title, body, alliance_id, category_id, published_at,
                           created_at, updated_at)
values ('00000000-0000-4000-8000-000000382d01', 'Arena line-ups', 'Tanks first.',
        '00000000-0000-4000-8000-000000382a01', '00000000-0000-4000-8000-000000382c01',
        now(), '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
select is(
  (select category from public.guides where guide_id = '00000000-0000-4000-8000-000000382d01'),
  'Arena',
  'a filed guide carries its category''s label for the notifier');

-- 15-16. A post is filed only under its own board's list, in its own alliance.
select throws_ok(
  $$ insert into public.guides (title, alliance_id, category_id)
     values ('wrong board', '00000000-0000-4000-8000-000000382a01',
             '00000000-0000-4000-8000-000000382c02') $$,
  '23514', NULL,
  'a guide cannot be filed under a notice category');
select throws_ok(
  $$ insert into public.guides (title, alliance_id, category_id)
     values ('wrong alliance', '00000000-0000-4000-8000-000000382a01',
             '00000000-0000-4000-8000-000000382c03') $$,
  '23514', NULL,
  'nor under another alliance''s');

-- 17-18. Notices are checked the same way.
select lives_ok(
  $$ insert into public.announcements (announcement_id, title, body, alliance_id, category_id,
                                       published_at, created_at, updated_at)
     values ('00000000-0000-4000-8000-000000382e01', 'Gather at 02:00', '',
             '00000000-0000-4000-8000-000000382a01', '00000000-0000-4000-8000-000000382c02',
             now(), '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') $$,
  'a notice is filed under a notice category');
select throws_ok(
  $$ insert into public.announcements (title, body, alliance_id, category_id)
     values ('wrong board', '', '00000000-0000-4000-8000-000000382a01',
             '00000000-0000-4000-8000-000000382c01') $$,
  '23514', NULL,
  'and not under a guide category');

-- 19. A rename is not rewritten into guides already filed: Discord announced
-- them under the old name.
update public.post_categories set label = 'Arena (S4)'
 where category_id = '00000000-0000-4000-8000-000000382c01';
select is(
  (select category from public.guides where guide_id = '00000000-0000-4000-8000-000000382d01'),
  'Arena',
  'renaming a category leaves the snapshot alone');

-- Archiving -----------------------------------------------------------------

-- 20. An officer archives (guide.edit), and it does not read as edited.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000382b02');
update public.guides set archived_at = now()
 where guide_id = '00000000-0000-4000-8000-000000382d01';
reset role;
select is(
  (select (archived_at is not null, updated_at = '2026-01-01T00:00:00Z'::timestamptz)
     from public.guides where guide_id = '00000000-0000-4000-8000-000000382d01'),
  (true, true),
  'an officer archives a guide, and updated_at does not move');

-- 21. A member cannot archive a notice (announcement.edit is admin's).
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000382b03');
update public.announcements set archived_at = now()
 where announcement_id = '00000000-0000-4000-8000-000000382e01';
reset role;
select is(
  (select archived_at is null from public.announcements
    where announcement_id = '00000000-0000-4000-8000-000000382e01'),
  true,
  'a member''s archive of a notice changes nothing');

-- 22. Archived is not hidden: a member still reads it.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000382b03');
select is((select count(*)::int from public.guides
            where guide_id = '00000000-0000-4000-8000-000000382d01'), 1,
  'an archived guide is still readable by a member');
reset role;

-- 23-24. Moving and pinning do not read as edited; changing the words does.
update public.announcements set pinned = true, archived_at = now()
 where announcement_id = '00000000-0000-4000-8000-000000382e01';
select is(
  (select updated_at from public.announcements
    where announcement_id = '00000000-0000-4000-8000-000000382e01'),
  '2026-01-01T00:00:00Z'::timestamptz,
  'pinning and archiving a notice leave updated_at alone');
update public.guides set title = 'Arena line-ups, season 4'
 where guide_id = '00000000-0000-4000-8000-000000382d01';
select isnt(
  (select updated_at from public.guides where guide_id = '00000000-0000-4000-8000-000000382d01'),
  '2026-01-01T00:00:00Z'::timestamptz,
  'a new title does move updated_at');

-- Deleting a category -------------------------------------------------------

-- 25-27. Its posts stay, uncategorised, and the snapshot goes with it. The row
-- is asserted first: a null-expecting check passes on a missing row.
delete from public.post_categories where category_id = '00000000-0000-4000-8000-000000382c01';
select is((select count(*)::int from public.guides
            where guide_id = '00000000-0000-4000-8000-000000382d01'), 1,
  'deleting a category keeps its guides');
select is(
  (select (category_id is null, category)
     from public.guides where guide_id = '00000000-0000-4000-8000-000000382d01'),
  (true, ''::text),
  'and files them as uncategorised, with no label left for Discord');
select is(
  (select count(*)::int from public.announcements
    where announcement_id = '00000000-0000-4000-8000-000000382e01' and category_id is not null),
  1,
  'a notice in another category is untouched');

select * from finish();
rollback;
