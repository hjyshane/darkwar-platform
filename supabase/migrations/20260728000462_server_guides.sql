-- 0462: server_guides - what everybody on the server should know, written by
-- our officers and read by every admitted account, `community` (0282) included.
--
-- ITS OWN TABLE, not an audience column on `guides`. A guide belongs to one
-- alliance (0194's restrictive policy), and publishing one posts to Discord,
-- can push, and puts it in lists that read `guides`: Home, My account, the
-- messages, the comments, the read marks. An audience column would have to be
-- remembered in every one of those, and forgetting it once shows an alliance
-- guide to outsiders. Nothing reads this table but its own page.
--
-- WRITING IS A ROLE, not the `guide.*` capabilities. Those are per alliance and
-- an alliance may hand them to its members (0078 says so on purpose); that must
-- not hand out the page the whole server reads. Officers write and edit, and
-- only an admin deletes for good, as on the guides board: officers archive.

create table public.server_guides (
  server_guide_id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  body text not null default '',
  pinned boolean not null default false,
  -- Null is a draft, which only officers and admins see.
  published_at timestamptz,
  -- Off the page, still readable at its address and under Archived (as 0382).
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.server_guides is
  'Posts about the server as a whole: rules, agreements between alliances, '
  'schedules (0462). Read by every admitted role, community included; written by '
  'officers and admins. Belongs to no alliance and announces nothing.';
comment on column public.server_guides.updated_at is
  'When the title or body last changed. Pinning, archiving and publishing do not move it.';

create function public.server_guides_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;
  -- Null is let through: it is the foreign key, when that account is deleted.
  if new.created_by is not null then
    new.created_by := old.created_by;
  end if;
  new.created_at := old.created_at;
  new.updated_at := case
    when (new.title, new.body) is distinct from (old.title, old.body) then now()
    else old.updated_at
  end;
  return new;
end;
$$;

revoke all on function public.server_guides_stamp() from public, anon, authenticated;

create trigger server_guides_stamp
  before insert or update on public.server_guides
  for each row execute function public.server_guides_stamp();

alter table public.server_guides enable row level security;
revoke all on public.server_guides from anon, authenticated;
grant select, insert, update, delete on public.server_guides to authenticated;
grant all on public.server_guides to service_role;

create policy reader_read on public.server_guides
  for select to authenticated
  using (
    published_at is not null
    and (select public.current_app_role()) in ('community', 'member', 'officer', 'admin')
  );

create policy writer_read_drafts on public.server_guides
  for select to authenticated
  using ((select public.current_app_role()) in ('officer', 'admin'));

create policy writer_insert on public.server_guides
  for insert to authenticated
  with check ((select public.current_app_role()) in ('officer', 'admin'));

create policy writer_update on public.server_guides
  for update to authenticated
  using ((select public.current_app_role()) in ('officer', 'admin'))
  with check ((select public.current_app_role()) in ('officer', 'admin'));

create policy admin_delete on public.server_guides
  for delete to authenticated
  using ((select public.current_app_role()) = 'admin');

-- A picture in a server guide, for whoever may read that guide. The select runs
-- as the reader, so the policies above decide: a draft's picture stays with the
-- writers. Beside 0453's post_images_read, which keeps deciding for the posts of
-- an alliance.
create policy server_guide_images_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'post-images'
    and exists (select 1 from public.server_guides g where strpos(g.body, objects.name) > 0)
  );

-- Whoever may write one may put a picture in it. By role again: 0082 asks for
-- guide.write, which an alliance may take from its officers. The folder rule is
-- 0082's: only under the uploader's own id.
create policy server_guide_images_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'post-images'
    and (select public.current_app_role()) in ('officer', 'admin')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
