-- 0416: game_text_snippets - the alliance's saved in-game texts, for the
-- Text studio (Tools › Text studio).
--
-- Asked for on 2026-12-21: an editor for the game's colour and size codes
-- (the Unity rich text the game reads in an alliance's description and notice:
-- <color=#ff7e30>, <size=30>, <b>, <align=center> ...), and a place to keep
-- the texts the alliance posts again and again, shared between officers. The
-- editor itself writes nothing; this table is only the shared shelf.
--
-- WHAT IS HERE. One row per saved text: a name and the code exactly as it goes
-- into the game. Per alliance, like 0402's sheets: always the alliance being
-- viewed, and nobody else's. Names are unique within an alliance, case and
-- outer spaces aside, so "Recruiting" saved twice is one text, not two.
--
-- WHO. `text.snippets`, officers and admins by default, reads and writes. A
-- member can use the editor and copy what they made; the alliance's own
-- notices stay with the people who post them.
--
-- LIMITS. 80 characters a name, 4,000 a text: the game's own boxes are far
-- smaller, and the editor counts for them.
--
-- DELIBERATELY NOT HERE. Folders, history of edits, and anything that posts
-- to the game: the collector never writes free text to the wire (ADR-0002).

-- ---------------------------------------------------------------------------
-- The capability.

insert into public.capabilities (capability, label, description, sort_order) values
  ('text.snippets', 'Keep saved texts',
   'Read, save, change and delete the alliance''s saved in-game texts in the '
   'Text studio.', 152);

insert into public.role_permissions (role, capability, allowed)
select r.role, 'text.snippets', r.role in ('officer', 'admin')
from (values ('viewer'::public.app_role), ('member'), ('officer'), ('admin')) as r(role);

-- ---------------------------------------------------------------------------
-- The table.

create table public.game_text_snippets (
  snippet_id uuid primary key default gen_random_uuid(),
  alliance_id uuid not null default public.active_alliance()
    references public.alliances (alliance_id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  body text not null check (length(body) <= 4000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);

create unique index game_text_snippets_one_per_name
  on public.game_text_snippets (alliance_id, lower(btrim(name)));

comment on table public.game_text_snippets is
  'The alliance''s saved in-game texts (Unity rich text, exactly as pasted '
  'into the game), kept by text.snippets holders for the Text studio.';

create trigger game_text_snippets_set_updated_at
  before update on public.game_text_snippets
  for each row execute function public.set_updated_at();

create trigger game_text_snippets_notify
  after insert or update or delete on public.game_text_snippets
  for each statement execute function public.notify_topic_change('game_text_snippets');

-- ---------------------------------------------------------------------------
-- RLS.

alter table public.game_text_snippets enable row level security;

-- revoke-then-grant: the hosted default privileges hand authenticated
-- everything (0207).
revoke all on public.game_text_snippets from anon, authenticated;
grant select, insert, update, delete on public.game_text_snippets to authenticated;
grant all on public.game_text_snippets to service_role;

create policy keeper_read on public.game_text_snippets
  for select to authenticated
  using ((select public.has_permission('text.snippets')));
create policy keeper_insert on public.game_text_snippets
  for insert to authenticated
  with check ((select public.has_permission('text.snippets')));
create policy keeper_update on public.game_text_snippets
  for update to authenticated
  using ((select public.has_permission('text.snippets')))
  with check ((select public.has_permission('text.snippets')));
create policy keeper_delete on public.game_text_snippets
  for delete to authenticated
  using ((select public.has_permission('text.snippets')));
create policy alliance_scope on public.game_text_snippets as restrictive
  for all to authenticated
  using (alliance_id = (select public.active_alliance()))
  with check (alliance_id = (select public.active_alliance()));
