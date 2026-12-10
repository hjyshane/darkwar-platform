-- 0382: boards get categories the alliance names, and an archive.
--
-- Three things the two boards (guides, notices) were asked for, and one that
-- had to change for them to be honest.
--
-- 1. CATEGORIES THE ALLIANCE NAMES. 0078 fixed guides to three kinds — info,
--    strategy, tip — with a CHECK, because free text would split into
--    'strategy' and 'Strategy' within a week. The check solved that problem by
--    making the list unchangeable, and the board has outgrown three piles: an
--    arena guide, a siege guide and a building tip are all "strategy". So the
--    list moves into a table that the people who edit the board can add to,
--    rename and reorder — still a list you PICK from, which is what kept the
--    piles from splitting in the first place. Notices had no category at all;
--    they get the same kind of list, their own.
--
--    Per board and per alliance, like everything an alliance writes (0194).
--    Keyed by uuid rather than by a slug: renaming a category is the common
--    edit, and a key derived from the first name it had is a key that lies
--    after the first rename.
--
-- 2. AN ARCHIVE. A guide written for season 2 is not wrong enough to delete —
--    somebody may want it again — but it should not sit between this week's
--    tips. `archived_at` takes it off the board without unpublishing it:
--    archived is still readable at its own address and under the board's
--    Archived filter, it just stops being in the way. Not a delete and not a
--    draft; those already exist and mean other things.
--
-- 3. `guides.category` STAYS, AS A SNAPSHOT OF THE LABEL. dw-notify reads that
--    column (guide_candidates selects it by name) and prints it over the
--    Discord post. Dropping it is exactly 0133's accident: the long-lived
--    notifier on the Windows PCs keeps selecting a column that is gone, every
--    pass raises, and the bot goes silent. So `category_id` is the source of
--    truth and a trigger writes the chosen label into `category` whenever a
--    guide is saved. A snapshot, not a mirror: renaming a category later does
--    not rewrite old guides, because Discord already announced them under the
--    old name and the column's only reader announces at publish time. An
--    uncategorised guide carries ''. The CHECK goes — the list it enforced is
--    now rows.
--
-- AND THE HONESTY FIX: `updated_at` MOVES ONLY WHEN THE WORDS DO. Both boards
-- print "edited <date>" when updated_at differs from created_at. Until now any
-- update stamped it — so archiving twelve old guides in one go, or moving them
-- to a new category, would have told every reader all twelve were rewritten
-- today. The trigger now fires only when the title or body changes. Nothing
-- else reads updated_at on these tables (the notifier keys on published_at,
-- translations key on the post id).
--
-- NOT DONE: nesting. A category does not have sub-categories. The filter on the
-- board is one row of chips, and a tree there is a menu nobody opens; if one
-- level turns out not to be enough, the column to add is a parent_id here.

-- ---------------------------------------------------------------- categories
create table public.post_categories (
  category_id uuid primary key default gen_random_uuid(),
  alliance_id uuid references public.alliances (alliance_id) on delete cascade
    default public.active_alliance(),
  board text not null,
  label text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint post_categories_board check (board in ('guides', 'notices')),
  -- Short enough to be a chip on a phone. An empty one would draw as a blank
  -- pill, and a label of spaces is the same thing.
  constraint post_categories_label check (length(btrim(label)) between 1 and 40)
);

comment on table public.post_categories is
  'The categories a board''s posts are filed under, per board and per alliance. '
  'Picked from, never typed per post, so two writers cannot split one pile into '
  '"Strategy" and "strategy". Members read them; guide.edit manages the guides '
  'list, announcement.edit the notices list.';

-- One "Arena" per board, whatever the case or the stray spaces. NULL alliance is
-- the primary (0194), so it is folded to one value rather than left as a NULL
-- that a unique index would let repeat.
create unique index post_categories_label_key on public.post_categories (
  coalesce(alliance_id, '00000000-0000-0000-0000-000000000000'::uuid),
  board,
  lower(btrim(label))
);

create index post_categories_alliance_idx on public.post_categories (alliance_id);

create trigger post_categories_set_updated_at
  before update on public.post_categories
  for each row execute function public.set_updated_at();

alter table public.post_categories enable row level security;
revoke all on public.post_categories from anon;
grant select, insert, update, delete on public.post_categories to authenticated;
grant all on public.post_categories to service_role;

-- Reading follows the board's own reading rule, so a category is visible to
-- exactly the people who can see posts filed under it. Writers are named too:
-- a writer who could not read the list could not pick from it.
--
-- Every gate is wrapped in (SELECT ...) so it runs once per statement rather
-- than once per row — 0179's lesson, which 94_policies_ask_once holds to.
create policy guide_read on public.post_categories
  for select to authenticated
  using (
    board = 'guides'
    and ((select public.current_app_role()) in ('member', 'officer', 'admin')
         or (select public.has_permission('guide.write')))
  );

create policy notice_read on public.post_categories
  for select to authenticated
  using (
    board = 'notices'
    and ((select public.has_permission('announcement.read'))
         or (select public.has_permission('announcement.write')))
  );

-- Managing the list is editing the board, so it is the board's edit
-- capability: officers for guides (0078's seed), admins for notices.
create policy guide_manage on public.post_categories
  for all to authenticated
  using (board = 'guides' and (select public.has_permission('guide.edit')))
  with check (board = 'guides' and (select public.has_permission('guide.edit')));

create policy notice_manage on public.post_categories
  for all to authenticated
  using (board = 'notices' and (select public.has_permission('announcement.edit')))
  with check (board = 'notices' and (select public.has_permission('announcement.edit')));

-- 0194's clause, a third time: the alliance being viewed, and only it.
create policy alliance_scope on public.post_categories as restrictive
  for all to authenticated
  using (coalesce(alliance_id, (select public.primary_own_alliance()))
         is not distinct from (select public.active_alliance()))
  with check (coalesce(alliance_id, (select public.primary_own_alliance()))
              is not distinct from (select public.active_alliance()));

-- ------------------------------------------------------------ the posts' side
-- On delete SET NULL: removing a category files its posts as uncategorised
-- rather than refusing until somebody moves every one by hand.
alter table public.guides
  add column category_id uuid references public.post_categories (category_id) on delete set null,
  add column archived_at timestamptz;
alter table public.announcements
  add column category_id uuid references public.post_categories (category_id) on delete set null,
  add column archived_at timestamptz;

create index guides_category_idx on public.guides (category_id);
create index announcements_category_idx on public.announcements (category_id);

comment on column public.guides.category_id is
  'The post_categories row it is filed under; null is uncategorised. The source '
  'of truth — `category` is a snapshot of its label for dw-notify (0382).';
comment on column public.guides.category is
  'The label of category_id as it was when the guide was last saved, or '''' '
  'for none. Kept because dw-notify selects it by name; read category_id '
  'everywhere else (0382).';
comment on column public.guides.archived_at is
  'Set: off the board, still published and readable at its own address and '
  'under the Archived filter. Not a draft and not a delete (0382).';
comment on column public.announcements.archived_at is
  'Set: off the board and off the landing screen, still readable at its own '
  'address and under the Archived filter (0382).';

alter table public.guides drop constraint guides_category_check;
alter table public.guides alter column category set default '';

-- A post may only be filed under its own board's list, in its own alliance.
-- The foreign key proves the category exists and nothing more: without this a
-- guide could point at a notice category, or at another alliance's, and the
-- board would print a chip its readers cannot see.
--
-- SECURITY DEFINER so the check reads the category whatever the caller's
-- policies say, and refuses on the facts rather than on visibility.
create function public.post_category_fits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_board text := case tg_table_name when 'guides' then 'guides' else 'notices' end;
  v_category public.post_categories;
begin
  if new.category_id is null then
    -- Taken off its category (by hand, or because the category was deleted):
    -- the snapshot goes with it, so Discord is not told a name that is gone.
    -- Nested rather than one AND: OLD does not exist on an insert, and
    -- plpgsql does not promise to stop reading an AND at the first false.
    if tg_table_name = 'guides' and tg_op = 'UPDATE' then
      if old.category_id is not null then
        new.category := '';
      end if;
    end if;
    return new;
  end if;

  select * into v_category from public.post_categories c where c.category_id = new.category_id;
  if v_category.board is distinct from v_board then
    raise exception 'category % is not a % category', new.category_id, v_board
      using errcode = '23514';
  end if;
  if coalesce(v_category.alliance_id, public.primary_own_alliance())
     is distinct from coalesce(new.alliance_id, public.primary_own_alliance()) then
    raise exception 'category % belongs to another alliance', new.category_id
      using errcode = '23514';
  end if;

  if tg_table_name = 'guides' then
    new.category := v_category.label;
  end if;
  return new;
end;
$$;

revoke all on function public.post_category_fits() from public, anon, authenticated;

create trigger guides_category_fits
  before insert or update of category_id, alliance_id on public.guides
  for each row execute function public.post_category_fits();

create trigger announcements_category_fits
  before insert or update of category_id, alliance_id on public.announcements
  for each row execute function public.post_category_fits();

-- ------------------------------------------------ "edited" means the words did
drop trigger guides_set_updated_at on public.guides;
create trigger guides_set_updated_at
  before update on public.guides
  for each row
  when (old.title is distinct from new.title or old.body is distinct from new.body)
  execute function public.set_updated_at();

drop trigger announcements_set_updated_at on public.announcements;
create trigger announcements_set_updated_at
  before update on public.announcements
  for each row
  when (old.title is distinct from new.title or old.body is distinct from new.body)
  execute function public.set_updated_at();

-- ------------------------------------------------------- the existing guides
-- 0078's three kinds become three rows, for every own alliance and for every
-- alliance that already has a guide, so nothing on the board loses its chip.
-- Named as the dashboard always printed them. Notices start with an empty list:
-- they never had a category, and inventing one would be a guess.
insert into public.post_categories (alliance_id, board, label, sort_order)
select owners.alliance_id, 'guides', defaults.label, defaults.sort_order
  from (
    select a.alliance_id from public.alliances a where a.is_own
    union
    select coalesce(g.alliance_id, public.primary_own_alliance()) from public.guides g
  ) owners
 cross join (values ('Information', 1), ('Strategy', 2), ('Tip', 3)) as defaults (label, sort_order);

-- After the updated_at trigger above, so filing them does not mark every guide
-- edited today; the category trigger writes the label into `category` as it
-- goes, which is the snapshot's first value.
update public.guides g
   set category_id = c.category_id
  from public.post_categories c
 where c.board = 'guides'
   and c.alliance_id is not distinct from coalesce(g.alliance_id, public.primary_own_alliance())
   and c.label = case g.category
                   when 'info' then 'Information'
                   when 'strategy' then 'Strategy'
                   else 'Tip'
                 end;
