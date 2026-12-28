# Server guide — design

2026-12-28. The owner approved the design in chat: one page under Guides about
server 580 as a whole (rules, agreements between alliances, schedules). Our
officers and admins write it. Everybody signed in with a real role reads it,
including `community`, players of the server who are not in our alliances.
Alliance guides and notices stay private to the alliance.

## 1. Who may do what

| | read published | read drafts | write, pin, archive | delete for good |
|---|---|---|---|---|
| signed out, `viewer` | no | no | no | no |
| `community`, `member` | yes | no | no | no |
| `officer` | yes | yes | yes | no |
| `admin` | yes | yes | yes | yes |

- By role, not by the `guide.*` capabilities. Those are the alliance's own to
  hand out, to its members too; this page speaks for more than the alliance.
- Officers of both our alliances write it alike. It belongs to no alliance.
- An archived guide stays readable at its address, as on the alliance boards.

## 2. Why a table of its own

The two choices were an audience column on `guides`, or `server_guides`. A new
table is the smaller safe one:

- `guides` is scoped to one alliance by a restrictive policy (0194). An
  audience would be an exception to it, in the one table where a mistake shows
  an alliance guide to outsiders.
- Publishing a guide posts to Discord and may push. Home, My account, messages,
  comments, read marks and view counts all read `guides`. Each would have to
  remember the audience, and so would every query written later.
- With its own table nothing leaks by omission: the page reads
  `server_guides`, and nothing else does.

What is reused is the part that has no audience: the editor and its toolbar,
the leave guard, the renderer, the list, paging, search and translation.

## 3. Data (0462)

`server_guides`: title, body, `pinned`, `published_at` (null is a draft),
`archived_at`, `created_by`, `created_at`, `updated_at`. A trigger sets the
author, who cannot be rewritten afterwards, and moves `updated_at` only when the
words change, so pinning is not an edit.

Pictures live in the boards' existing bucket. Two added storage policies: a
reader sees a picture used by a server guide that they can read, and officers
and admins upload by role, into their own folder, as the writing itself is by
role.

## 4. The page

One route, `serverGuide`, for the list (`#/server-guide`), one guide
(`/<id>`) and the editor (`/new`, `/<id>/edit`), so a link to one guide is open
to exactly the readers the list is. The list is pinned first, then newest, with
a search and a status filter (Drafts only for writers). An admin can hide the
tab per role like any other.

Nothing written yet shows a plain empty line; officers and admins also get the
button that writes the first one. The page never fills itself in. The editor
says who will read the guide once it is published.

## 5. Left out on purpose

No Discord post, no push, no comments, read marks or view counts, no author
name, no categories. Titles and search are enough until there are many guides.
