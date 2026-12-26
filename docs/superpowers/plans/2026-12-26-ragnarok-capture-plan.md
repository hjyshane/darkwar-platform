# Ragnarok Capture Plan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page at `#/capture-plan` where officers plan which Ragnarok sites CBFW takes, on which day, in what order and with whom, and where each member reads their own steps.

**Architecture:** The season map is a committed data file, written by a collector command from the game client's tables. The rules are a pure TypeScript module over that file. Plans live in four Supabase tables copied from the Trade Shop war plans (0393): direct insert to create, one whole-plan save function that checks a version. The page edits an in-memory draft and saves on a button.

**Tech Stack:** Python 3 + typer (collector), PostgreSQL 17 + pgTAP, React + TypeScript + TanStack Query, Vitest + Testing Library, Biome.

**Spec:** [docs/superpowers/specs/2026-12-26-ragnarok-capture-plan-design.md](../specs/2026-12-26-ragnarok-capture-plan-design.md). Read §2, §4, §5 and §6 before starting. The [mockup](../specs/2026-12-26-ragnarok-capture-plan-mockup.html) is the reference for layout and behaviour; open it in a browser, do not copy its code. Where they differ, the spec wins.

## Global Constraints

- Route `#/capture-plan`, title "Capture plan", filed under Tools directly after "Merchant builder".
- Editing needs the `hive.plan` permission. No new permission.
- Checks **warn and never block a save**.
- Days are 1 to 63. Camps are 1 to 8 (the client's 3 to 10, minus 2). Groups are A, B, C, D.
- Launch is 12:00 server time, 14:00 UTC. Day 1 starts at the season's `starts_at` (02:00 UTC).
- One live plan per alliance, whatever its season.
- Membership is read from `alliance_roster_latest` in SQL and `member_roster` in the page, never `players.current_alliance_id`.
- Never commit game bundles, art, `.db`, `.pcap` or `.env` files, or real member names. The repository is public.
- Every string shown to a user goes through `t('…')` as one literal and gets an entry in **all eight** catalogues in `apps/dashboard/src/lib/i18n/catalogs/` in the same commit. `i18n.test.ts` fails on a missing or an unused key. Reuse an existing key where the English is the same.
- Every table on the page has sortable columns and a filter.
- Files stay under 400 lines. New dashboard code goes in `apps/dashboard/src/features/capturePlan/`.
- Commits are Conventional Commits ending with the `Co-Authored-By` line this session uses. Nothing is pushed without the owner's word.
- Never start Docker on this machine.

**Before Task 1**, once per worktree: `pnpm install --frozen-lockfile --prefer-offline` at the root. Run `pnpm typecheck` bare, never through `rtk`, which has printed "No errors found" over a failing `tsc`.

## Review Focus

1. **The roster fails to load or comes back empty while a plan is open.** Nobody is dropped from the draft; only a roster that loaded with people in it may drop someone. (Task 4)
2. **The season's start is missing or not a Monday.** The page still opens: days show numbers without dates, and Thursday follows the real date when there is one. (Tasks 2 and 7)
3. **A site id the page does not know**, after a client update. The step is listed as "no longer on the map", can be removed, and does not break the checks or the map. (Tasks 2 and 7)
4. **A drag or pinch on the map that ends over a site.** It must not add or remove a step. (Task 6)
5. **A member named both by group and by name on one step, or with two linked characters.** Each step appears once per character. (Task 9)

## File Structure

| File | Responsibility |
|---|---|
| `services/collector/src/dw_collector/gamedata/season_map.py` | Client tables to site rows |
| `services/collector/src/dw_collector/cli.py` | `season-map` command |
| `…/capturePlan/ragnarokSites.json` | The committed site data |
| `…/capturePlan/sites.ts` | Types, lookups and areas over that data |
| `…/capturePlan/days.ts` | Day number to date, week and launch instant |
| `…/capturePlan/checks.ts` | The rules of §5 |
| `…/capturePlan/draft.ts` | Pure edits to a plan, and the save payload |
| `…/capturePlan/data.ts` | Reading and writing plans |
| `…/capturePlan/labels.ts` | Site names, verdict sentences, chat text |
| `…/capturePlan/CapturePlanPage.tsx` | Page shell, tabs, who sees what |
| `…/capturePlan/PlanBar.tsx` | Choose, create, copy, make live, delete, restore |
| `…/capturePlan/PlanEditor.tsx` | Draft state: undo, save, conflict, leave guard |
| `…/capturePlan/CaptureMap.tsx` | The map |
| `…/capturePlan/WeekStrip.tsx`, `CaptureList.tsx` | Days, and one day's steps |
| `…/capturePlan/GroupsTab.tsx`, `MyStepsTab.tsx` | The other two tabs |
| `…/capturePlan/capturePlan.css` | Styles, from the dashboard's tokens |
| `supabase/migrations/20260728000443_capture_plans.sql` | Tables, policies, functions |
| `supabase/tests/443_capture_plans_test.sql` | Their tests |

`…` is `apps/dashboard/src/features`. 443 is free as of 2026-12-26; take the number again at push time.

---

### Task 1: The site data

**Files:**
- Create: `services/collector/src/dw_collector/gamedata/season_map.py`, `services/collector/tests/test_season_map.py`
- Create: `…/capturePlan/ragnarokSites.json` (generated), `…/capturePlan/sites.ts`, `…/capturePlan/sites.test.ts`
- Modify: `services/collector/src/dw_collector/cli.py` (after `game-dump`), `docs/runbooks/game-data.md` (new section before "언제 다시 돌리나")

**Interfaces:**
- Consumes: `read_dir`, `gamedata.dump.datatables(assets)`, `gamedata.luatable.decode(data, name) -> Datatable` (`.rows: dict[str, dict[str, Any]]`).
- Produces (Python): `class SeasonMapError(ValueError)`; `season_map(cities: Datatable, posts: Datatable, client_version: str) -> dict[str, Any]`.
- Produces (TypeScript, `sites.ts`):

```ts
export type SiteKind = 'outpost' | 'fortress' | 'altar' | 'pass' | 'temple';
export type Camp = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export interface Site {
  id: number; x: number; y: number; kind: SiteKind; level: number;
  /** First day it can be attacked, from 1. */
  opens: number;
  camp: Camp | null;
  near: readonly number[];
  /** Index of its area; null for passes and temples. */
  area: number | null;
}
export type SiteMap = ReadonlyMap<number, Site>;
export function buildSites(rows: readonly SiteRow[]): SiteMap; // computes `area`
export const SITES: SiteMap;
export const GUILDS: readonly { x: number; y: number }[];
export const CLIENT_VERSION: string;
export const CAMPS: readonly Camp[];
export function isPlannable(site: Site): boolean; // outpost, fortress or altar
export function baseArea(sites: SiteMap, camp: Camp): number;
```

JSON shape: `{"client": "…", "sites": [[id, x, y, kind, level, opens, camp, [near…]], …], "guilds": [[x, y], …]}`, sites sorted by id, `camp` 0 for none.

- [ ] **Step 1: Write the failing exporter tests**, building `Datatable` objects by hand (no bundles):
  - `test_normal_row`: `{id: 1046, location: [76, 976], eden_city_type: 3, level: 1, open_time: [[1, 0]], belong_eden_camp: 3, nearBy: [1025], seasonPlayType: 6, is_delete: 0}` gives `[1046, 76, 976, "outpost", 1, 1, 1, [1025]]`.
  - `test_missing_neighbours_is_empty`: no `nearBy` gives `[]`.
  - `test_other_seasons_and_deleted_rows_are_left_out`: `seasonPlayType` 5, and `is_delete` 1.
  - `test_malformed_row_names_the_site`: a `location` with one number, an `eden_city_type` of 9, and a camp of 11 each raise `SeasonMapError` whose message contains the id.
  - `test_same_site_twice_is_refused`: two row keys with one `id` raise `SeasonMapError`.
  - `test_guilds`: `trade_post` rows `group` 4 with `xy` `"500|500"` give `[500, 500]`; group 3 is left out.
- [ ] **Step 2:** From `services/collector`: `uv run pytest tests/test_season_map.py -q`. Expected: import error.
- [ ] **Step 3: Implement `season_map.py`.** Compare `seasonPlayType` and `is_delete` as strings: the client mixes types. Rerun: PASS.
- [ ] **Step 4: Add the command** `season-map --bundles <dir> (repeatable) --out <file> [--client-version]`, resolving the version as `game-dump` does. It writes the JSON and prints `sites=459 guilds=28 version=…`. It uploads nothing.
- [ ] **Step 5: Generate the file**, then format it:

```bash
uv run --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector season-map --bundles C:/DW_data/gamedata/base_1.250.675 --bundles C:/DW_data/gamedata/bundles_1.250.675 --out ../../apps/dashboard/src/features/capturePlan/ragnarokSites.json
```

  At the root: `pnpm exec biome format --write apps/dashboard/src/features/capturePlan/ragnarokSites.json`. Expected: `sites=459 guilds=28`, one site per line.
- [ ] **Step 6: Write the failing `sites.test.ts`:**
  - Counts: 48 Lv.1 and 292 Lv.2 outposts; 24, 24 and 16 fortresses of Lv.3, 4 and 5; 4 altars; 40 passes; 11 temples; 28 guilds; 408 plannable.
  - Every link between two plannable sites is listed by both.
  - 17 areas, of sizes: 28 eight times, 16 eight times, 56 once.
  - Each camp's `baseArea` holds 28 sites, exactly six of them Lv.1 outposts with that camp. Eight different areas.
  - Openings: fortress Lv.4 on 3, Lv.5 on 10, altars on 39; the distinct pass days are `[6, 8, 13, 16, 23, 30]`.
  - Camp 1's Lv.1 outposts are `[1046, 1047, 1048, 1049, 1050, 1051]`.
- [ ] **Step 7: Implement `sites.ts`.** An area is a connected group of plannable sites through `near`, ignoring passes. Run `pnpm --filter @dw/dashboard exec vitest run src/features/capturePlan`. Expected: PASS.
- [ ] **Step 8: Runbook section** (Korean, as the file is): what the command reads, the two commands above, and that the diff is reviewed because `sites.test.ts` pins the counts.
- [ ] **Step 9: Gates and commit.** `uv run ruff check . && uv run ruff format --check . && uv run mypy src && uv run pytest -q`; `pnpm check && pnpm typecheck`. Commit: `feat(collector): export the Ragnarok season map for the capture plan`.

---

### Task 2: Days and checks

**Files:** Create `…/capturePlan/days.ts`, `days.test.ts`, `checks.ts`, `checks.test.ts`.

**Interfaces:**
- Consumes: Task 1's `SiteMap`, `Camp`, `baseArea`, `isPlannable`.
- Produces:

```ts
// days.ts
export const PLAN_DAYS = 63;
export function launchAt(startsAt: string | null, day: number): Date | null; // 12:00 server
export function weekOf(day: number): number;                                 // 1..9
export function weekdayOf(startsAt: string | null, day: number): number;     // 0 = Sunday
export function dayOn(startsAt: string | null, now: Date): number;           // today's day, clamped to 1..63; 1 if unknown

// checks.ts
export type Group = 'A' | 'B' | 'C' | 'D';
export interface Step {
  siteId: number; day: number; takenBy: 'us' | 'ally';
  groups: readonly Group[]; people: readonly string[];
}
export type Verdict =
  | { level: 'ok' }
  | { level: 'warning'; reason: 'same-day'; siteId: number }
  | { level: 'problem'; reason: 'not-open' | 'pass-closed'; day: number }
  | { level: 'problem'; reason: 'not-thursday' | 'no-route' | 'first-capture' | 'no-link'
      | 'over-limit' | 'unknown-site' };
export interface CheckInput { sites: SiteMap; camp: Camp; startsAt: string | null; steps: readonly Step[] }
export const OUTPOSTS_PER_DAY = 3;
export const FORTRESSES_PER_DAY: number | null = null;
export function checkPlan(input: CheckInput): ReadonlyMap<number, Verdict>;            // by site id
export function attackableOn(input: CheckInput, day: number): ReadonlySet<number>;
export function dayCounts(input: CheckInput, day: number): { outposts: number; fortresses: number };
```

**Rules the tests do not fully determine:**
- `steps` is in list order. Within a day the allied marks are applied first, then ours in order.
- Tests run in the order of the spec's table and the first that fails is the verdict. The outpost limit is last and counts only our outposts that passed everything else.
- Links: a site's plannable `near`, plus, for each **shared** pass (`camp` null, two neighbours) open by that day that lists the site, the pass's other neighbour. Camp passes give no link.
- The day an area can be entered is the smallest possible "latest pass" over all routes of shared passes from the base area (base = 1). Relax until nothing changes. No route: `no-route`. Later than the step's day: `pass-closed` with that day.
- "The camp has started" means something is held from an earlier day, or one of our steps earlier that day was accepted. Until then only a Lv.1 outpost of our own camp passes; anything else is `first-capture`.
- Linked to land held from an earlier day: `ok`. Linked only to land taken the same day: `warning`, naming the first such site.
- Allied steps are always `ok` and held from their day, whatever their site.
- `unknown-site` steps are never held. An id that is not plannable counts as unknown.
- `attackableOn` ignores the daily limit, uses land held before that day, and leaves out sites already planned for that day or earlier.
- `dayCounts` counts our planned steps whatever their verdict; `fortresses` includes altars.

- [ ] **Step 1: Write failing `days.test.ts`** with `S = '2027-04-05T02:00:00Z'`: `launchAt(S, 1)` is `2027-04-05T14:00:00Z`; `launchAt(S, 39)` is `2027-05-13T14:00:00Z` with weekday 4; `weekOf(7)` is 1, `weekOf(8)` is 2, `weekOf(63)` is 9; `launchAt(null, 3)` is null and `weekdayOf(null, 4)` is 4 (Day 1 is taken as a Monday); a start of `2027-04-06T02:00:00Z` makes `weekdayOf(…, 1)` 2; `dayOn` gives 1 before the start, 2 at `2027-04-06T02:00:00Z`, 63 long after.
- [ ] **Step 2: Implement `days.ts`.** Run it: PASS.
- [ ] **Step 3: Write failing `checks.test.ts`** on the real `SITES`, camp 1 unless said (`us(id, day)` and `ally(id, day)` are helpers in the test):

| Steps | Expected |
|---|---|
| `us(1046,1)` | ok |
| `us(1026,1)` | 1026 `first-capture` |
| `us(1046,1) us(1026,2)` | 1026 ok |
| `us(1046,1) us(1026,1)` | 1026 warning, site 1046 |
| `us(1046,1) us(1030,2)` | 1030 `no-link` |
| `us(1046,1) us(1030,2) us(1031,3)` | 1031 `no-link` (1030 failed, so it is not held) |
| `ally(1030,2) us(1031,3)` | both ok: a lone mark links and starts the camp |
| `ally(1030,3) us(1031,3)` | 1031 `first-capture` |
| `us(1046,1) ally(1030,3) us(1031,3)` | 1031 warning, site 1030 |
| `us(1046,1) us(1014,2)` | 1014 `not-open`, day 3 |
| `ally(997,1) us(976,7)` | 976 `pass-closed`, day 8 |
| `ally(997,1) us(976,8)` | 976 ok, linked through the pass |
| `ally(787,38) us(787's first plannable neighbour,40)` | ok |
| `us(787,38)`; `us(787,40)`; `us(787,46)` with a neighbour allied on 45 | `not-open` 39; `not-thursday`; ok |
| `us(1046,1) us(1047,1) us(1048,1) us(1049,1)` | 1049 `over-limit`, the rest not |
| `us(999999,1) us(1046,1)` | 999999 `unknown-site`, 1046 ok |

  Also: `no-route` on a small hand-built `SiteMap` with a second area and no pass; for **each of the eight camps**, its own first Lv.1 outpost on Day 1 is ok and the next camp's (8 wraps to 1) is `pass-closed`, day 23 for odd camps and 16 for even ones; with `startsAt` null every row above holds; four fortresses on one day give no `over-limit`; `attackableOn(empty, 1)` is exactly the six Lv.1 outposts; after `us(1046,1)`, `attackableOn(…, 2)` contains 1026 and not 1046.
- [ ] **Step 4: Implement `checks.ts`.** Run: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): the Ragnarok capture rules, checked against a plan`.

---

### Task 3: The database

**Files:**
- Create: `supabase/migrations/20260728000443_capture_plans.sql`, `supabase/tests/443_capture_plans_test.sql`
- Modify: `packages/shared-types/src/database.types.ts`, `apps/dashboard/src/lib/realtime.ts`, `apps/dashboard/tests/realtime.test.ts`

Read `.claude/skills/new-migration/SKILL.md` first, then `20260728000393_*.sql` end to end: this migration is that one with the differences below. Do not bring over absences, candidates, teams, `level` or `note`.

**Interfaces, produced:**
- `capture_plans`: the columns of `trade_war_plans` without `level` and `note`, plus `season_id int not null references public.seasons (season_id)` and `camp int not null check (camp between 1 and 8)`. Unique index on `(alliance_id) nulls not distinct where is_live and deleted_at is null`.
- `capture_plan_steps`: `step_id uuid` key, `plan_id` (cascade), `ordinal int >= 0`, `day int` 1–63, `site_id int > 0`, `taken_by text in ('us','ally')`, `groups text[] not null default '{}'` checked `<@ array['A','B','C','D']`, check that an ally step has no groups, unique `(plan_id, site_id)` and `(plan_id, ordinal)`.
- `capture_plan_step_people`: `step_id` (cascade), `player_id` (cascade), primary key of both, index on `player_id`.
- `capture_plan_members`: `plan_id` (cascade), `player_id` (cascade), `group_code text in ('A','B','C','D')`, primary key `(plan_id, player_id)`.
- `save_capture_plan(p_plan_id uuid, p_version int, p_name text, p_season_id int, p_camp int, p_steps jsonb, p_members jsonb) returns jsonb` (`version`, `edited_at`, `edited_by_name`). `p_steps` is `[{day, site_id, taken_by, groups, people}]` in list order; `p_members` is `[{player_id, group}]`.
- `make_capture_plan_live`, `delete_capture_plan` (return void), `restore_capture_plan` (returns jsonb), each `(p_plan_id uuid)`.
- `internal.purge_deleted_capture_plans()`, scheduled `53 3 * * *`, 30 days.
- Realtime topic `capture_plans`, notified by all four tables.

**Differences in behaviour from 0393:**
- Refusals run in this order: permission (42501), another alliance, deleted (P0002), stale version (PT409), shape (22023), player not on the roster (22023).
- Shape: name not blank; season exists; camp 1–8; both arrays; at most 500 steps; a site at most once; days 1–63; `taken_by` and groups known; an ally step has no groups and no people; no player twice in one step or in `p_members`. Site ids are not checked against any list.
- The roster check covers step people and group members together.
- Making a plan live takes down whichever plan of the alliance was live, of any season.
- Child tables are readable only through a readable parent: steps and members through `capture_plans`, step people through `capture_plan_steps`. `authenticated` gets select on all four and insert on `capture_plans` only.

- [ ] **Step 1: Write the pgTAP file**, fixtures in the style of 393 (own and other alliance; five players, Dan not on our roster; one `captured_at` for the batch; a member, an officer and a community account; a season row of the test's own). It asserts, always under `set local role authenticated`:
  - a member cannot insert a plan (42501), nor call any of the four functions (42501); an insert cannot start live or at a later version;
  - an officer saves two steps with groups and people, and the rows come back in list order; the version is 2;
  - refused: stale version (PT409); Dan in a step, and Dan in a group (22023); a site twice; Day 64; camp 9; an ally step with people; a blank name; an unknown season (22023 each);
  - an unknown but positive site id saves;
  - a member reads no row of any of the four tables for a draft, and reads all four once it is live (assert the row exists as the officer first);
  - community, `anon`, and an officer viewing the other alliance read nothing;
  - making plan B, of another season, live takes plan A down: exactly one live;
  - a deleted plan refuses a save (P0002), is not readable by a member, and is restored not live with its steps.
- [ ] **Step 2:** `pnpm db:test:local`. Expected: only file 443 fails.
- [ ] **Step 3: Write the migration.** The header comment says what it is, that 0393 is the pattern, and that it never judges a plan. Run again: all files pass.
- [ ] **Step 4: Topic.** In `realtime.ts`: `capture_plans: [['capturePlan', 'plans'], ['capturePlan', 'detail']]`, with a matching assertion in `realtime.test.ts`.
- [ ] **Step 5: Types.** Edit `database.types.ts` by hand (tables and the four public functions, alphabetical, copying the shape of the `trade_war_*` entries, including the `auth.users` keys that appear as `pending_access` relationships and `Relationships: []` on one line). CI's `db` job is the real check; if it prints a diff, apply it exactly.
- [ ] **Step 6:** `pnpm check && pnpm typecheck && pnpm --filter @dw/dashboard test`, then commit `feat(db): capture plans, their steps, people and groups`.

---

### Task 4: Draft edits

**Files:** Create `…/capturePlan/draft.ts`, `draft.test.ts`.

**Interfaces:**
- Consumes: `Step`, `Group` (Task 2), `Camp` (Task 1).
- Produces:

```ts
export interface Draft {
  name: string; seasonId: number; camp: Camp;
  /** Always sorted by day; order within a day is the capture order. */
  steps: readonly Step[];
  groupOf: ReadonlyMap<string, Group>;
}
export function draftFrom(saved: Draft, rosterIds: ReadonlySet<string> | null): { draft: Draft; dropped: string[] };
export function tapSite(d: Draft, siteId: number, day: number, takenBy: Step['takenBy']): Draft;
export function removeStep(d: Draft, siteId: number): Draft;
export function shiftDay(d: Draft, siteId: number, by: -1 | 1): Draft;
export function moveStep(d: Draft, siteId: number, by: -1 | 1): Draft;
export function toggleGroup(d: Draft, siteId: number, group: Group): Draft;
export function addPerson(d: Draft, siteId: number, playerId: string): Draft;
export function removePerson(d: Draft, siteId: number, playerId: string): Draft;
export function setGroup(d: Draft, playerId: string, group: Group | null): Draft;
export function isUnsaved(draft: Draft, saved: Draft): boolean;
export function payloadOf(d: Draft): { steps: SavedStep[]; members: { player_id: string; group: Group }[] };
export function stepsFor(d: Draft, playerId: string): Step[];
```

`SavedStep` is the element of `p_steps` in Task 3. Every function returns a new draft and leaves its input alone.

- [ ] **Step 1: Write failing tests:**
  - `tapSite` adds to the end of the day; the same tap again removes it; a tap on another day moves it there, last, keeping its groups and people; a tap with the other brush changes who takes it, and turning it into an allied step clears groups and people.
  - `shiftDay` stops at 1 and 63. `moveStep` swaps only within the day and does nothing at either end.
  - Group and person edits do nothing on an allied step; adding a person twice keeps one.
  - `setGroup(…, null)` removes them from the map; a second `setGroup` replaces the first.
  - `draftFrom` with a roster missing `p9` removes `p9` from steps and groups and returns `dropped: ['p9']` once. With a `null` or an **empty** roster it drops nobody.
  - `isUnsaved` is false after adding and removing the same site, and true when only the order within a day changed.
  - `payloadOf` keeps list order across days.
  - `stepsFor` returns a step once when the player is in its group and also named; it returns no allied steps.
- [ ] **Step 2: Implement.** Run: PASS.
- [ ] **Step 3: Commit** `feat(dashboard): edits to a capture plan draft`.

---

### Task 5: The page, and managing plans

**Files:**
- Create: `…/capturePlan/data.ts`, `data.test.ts`, `CapturePlanPage.tsx`, `CapturePlanPage.test.tsx`, `PlanBar.tsx`, `capturePlan.css`
- Modify: `lib/routeTable.ts`, `lib/shellNav.ts` (the Tools child and both `current` lists that name `tradeShop`), `pages.tsx`, `dev/fixtures.ts`, the eight catalogues
- Modify tests that list the Tools entries: `apps/dashboard/tests/shellNav.test.ts`, `tests/tabAddresses.test.ts`, `src/features/calculator/route.test.ts`, `src/lib/shellNav.tabs.test.ts`

**Interfaces:**
- Consumes: Task 4's `Draft`, `payloadOf`; `toWriteError` from `../hive/hiveSafety`; `useSeasons`, `currentSeason`, `Season` from `lib/seasons`.
- Produces (`data.ts`; follow `tradeShop/data.ts`):

```ts
export interface CapturePlan {
  planId: string; name: string; seasonId: number; camp: Camp; isLive: boolean; version: number;
  editedAt: string; editedByName: string | null; deletedAt: string | null;
}
export interface PlanDetail { version: number; draft: Draft; names: ReadonlyMap<string, string> }
export function usePlans(allianceId: string | null);       // ['capturePlan', 'plans', allianceId]
export function usePlanDetail(planId: string | null);      // ['capturePlan', 'detail', planId]
export function createPlan(input: { name: string; seasonId: number; camp: Camp }): Promise<string>;
export function savePlan(planId: string, version: number, draft: Draft): Promise<number>; // new version
export function copyPlan(source: Draft, name: string): Promise<string>; // create, then save at version 1
export function makeLive(planId: string): Promise<void>;
export function deletePlan(planId: string): Promise<void>;
export function restorePlan(planId: string): Promise<void>;
export function defaultSeason(seasons: readonly Season[], plans: readonly CapturePlan[], now: Date): Season | null;
```

The detail query nests people under steps, so no list passes PostgREST's 1,000 rows. Route key: `capturePlan`; section, icon and `tabKey` as `tradeShop`.

- [ ] **Step 1: Failing tests for `defaultSeason`:** the running season when a plan that is not deleted belongs to it; otherwise the next season with a start in the future, nearest first; `null` when there is neither, **even though a season is running**.
- [ ] **Step 2: Implement `data.ts`.** Run: PASS.
- [ ] **Step 3: Failing page tests**, mocking `./data`, the session, permissions and roster as `BasePlacementPage.test.tsx` mocks its hooks:
  - without `hive.plan` and no live plan: "No capture plan is live yet. Your steps will appear here when officers make one live."; no plan picker;
  - without `hive.plan`, the tabs open on "My steps"; with it, on "Plan";
  - with `hive.plan`: the picker lists plans that are not deleted and marks the live one; creating calls `createPlan` with the chosen season and camp;
  - with no usable season the form shows "Add the next season with its start date in Settings first." and the create button is disabled;
  - deleting asks first; a deleted plan is listed under "Recently deleted" and restored from there;
  - the camp picker names where each base is: `Camp 1 (top left)`. The eight, in order: top left, top middle, right upper, right lower, bottom right, bottom middle, left lower, left upper.
- [ ] **Step 4: Implement the shell, `PlanBar`, route and nav.** Copy `PlannerView`'s pinning of the plan on screen, so a refetch never swaps an open editor. Renaming, season and camp are edits to the draft and arrive with Task 7; here the open plan shows a one-line summary. Update the four navigation tests.
- [ ] **Step 5: Dev fixtures** for `['capturePlan', …]`: a full live plan (about 25 steps over three weeks, each group used, two allied steps, a few single people), one draft with problems, one deleted plan, and invented names. A thin fixture makes working screens look broken.
- [ ] **Step 6:** `pnpm check && pnpm typecheck && pnpm --filter @dw/dashboard test`, then commit `feat(dashboard): the Capture plan page and its plans`.

---

### Task 6: The map

**Files:**
- Create: `…/capturePlan/CaptureMap.tsx`, `CaptureMap.test.tsx`, `…/capturePlan/labels.ts`, `labels.test.ts`
- Modify: `features/map/PannableMap.tsx`, `capturePlan.css`, the catalogues

**Interfaces:**
- `PannableMap` gains two optional props, defaults keeping today's behaviour: `locate?: (at: Coordinate) => { fx: number; fy: number }` (default `pictureFraction`) and `focusZoom?: number` (default `FOCUS_ZOOM`).
- `labels.ts`: `siteLabel(site: Site, t: Translate): string` ("Outpost Lv.2", "Judgment Altar"); `siteAt(site: Site): string` ("26:926"); `verdictText(v: Verdict, sites: SiteMap, t: Translate): string | null` (null for ok).
- Produces:

```tsx
export function CaptureMap(props: {
  sites: SiteMap; camp: Camp; day: number; steps: readonly Step[];
  verdicts: ReadonlyMap<number, Verdict>; attackable: ReadonlySet<number>;
  selected: number | null; onTap: (siteId: number) => void;
}): JSX.Element;
```

**Drawing:** one SVG, `viewBox="0 0 1000 1000"`, `y` drawn as `1000 - y`, inside `PannableMap` with a wrapper class that sets the window's `aspect-ratio` to 1. No game art. Ours gold, allied blue, each with its day number; later days faded; white outline for `attackable`; a red mark for a problem; passes green when open and usable by our camp, red otherwise; guilds as dots; camp numbers at the edges. Two extra buttons: "Our base" (focus on the base's centre) and "Whole map". Only plannable sites call `onTap`, by click or Enter. Each is a focusable button named, for example, "Outpost Lv.2 26:926, Day 3".

Verdict sentences, exact: "Opens on Day {day}" · "Altars can only be attacked on Thursdays" · "No pass leads our camp there" · "Pass closed until Day {day}" · "The first capture must be a Lv.1 outpost in our base" · "Not next to land our camp holds by then" · "Over the 3 outposts a day" · "No longer on the map" · "Needs {place} taken first, same day".

- [ ] **Step 1: Failing tests.** `labels`: each sentence above from its verdict. `CaptureMap`: 408 site buttons; the name carries the day of a planned site; clicking one calls `onTap` with its id; a pass and a temple do not; pointer down, a 40 px move, pointer up and click on a site does **not** call `onTap`; a step with an unknown site id renders without throwing.
- [ ] **Step 2: Implement.** Run the new tests and `features/map` and `features/killDay`: PASS.
- [ ] **Step 3: Commit** `feat(dashboard): the Ragnarok map for the capture plan`.

---

### Task 7: The editor

**Files:** Create `…/capturePlan/PlanEditor.tsx`, `PlanEditor.test.tsx`, `WeekStrip.tsx`, `CaptureList.tsx`. Modify `CapturePlanPage.tsx`, `labels.ts`, `capturePlan.css`, the catalogues.

**Interfaces:**
- Consumes: everything above; `draftStatus`, `StaleSaveError`, `PlanDeletedError` from `../hive/hiveSafety`; `useLeaveGuard`; `useAssignableMembers` from `../hive/hiveFormations`.
- Produces: `PlanEditor({ plan, seasons, tab, readOnly }: { plan: CapturePlan; seasons: readonly Season[]; tab: 'plan' | 'groups'; readOnly: boolean })`, which owns the draft so that switching tabs loses nothing; `chatText(draft, day, sites, startsAt, nameOf, t): string` in `labels.ts`.

**Behaviour:**
- Copy `tradeShop`'s `PlanEditor`/`DraftEditor` split for versions: adopt a newer version only when nothing is unsaved, otherwise show the conflict and keep the draft.
- State here: draft, undo stack (the last 60 drafts, cleared by a save), selected day (starts at `dayOn`), open step, brush ("We take it", "Ally takes it", "Look"; starts at the first).
- The bar holds name, season, camp, Undo and Save, and the summary "{outposts} outposts, {fortresses} fortresses planned · {count} to fix". Changing camp keeps every step.
- `WeekStrip`: seven days with weekday, date, count and problem count, and previous and next week.
- `CaptureList`: the day's steps in order, who goes, and the verdict in words. Our steps are numbered; allied ones are not. Opening a step gives the controls in spec §4.
- The day's header shows "Outposts {n}/3" and "Fortresses {n}", the second with no limit.
- `readOnly` shows the same map and list with no brushes, no controls and no Save.
- People dropped because they left are named once above the list, and the draft counts as unsaved.

`chatText` for a day, one line per step of ours, allied steps left out:

```
Day 3, Wed Apr 7, 12:00 server
1. Outpost Lv.2 26:926: Group D
2. Fortress Lv.3 102:902: Group A, Group B, Juno
```

- [ ] **Step 1: Failing tests:** `chatText` gives exactly the text above, and `Day 3, 12:00 server` when the start is unknown. `PlanEditor`, with `savePlan` mocked:
  - tap a site, give it Group A and one member, save: `savePlan` gets that step and the loaded version;
  - Undo after a tap restores the list; after a save Undo is disabled;
  - a `StaleSaveError` shows "Somebody else saved this plan while you were editing it." and the step is still listed;
  - Save stays enabled while the summary shows a step to fix;
  - changing camp keeps the steps;
  - an unknown site is listed as "No longer on the map" and can be removed;
  - a season without a start shows day numbers and no dates;
  - an empty roster drops nobody and the draft is not marked unsaved;
  - `readOnly` has no Save button and a tap on a site changes nothing.
- [ ] **Step 2: Implement.** Run: PASS.
- [ ] **Step 3: Commit** `feat(dashboard): edit a capture plan day by day`.

---

### Task 8: Groups

**Files:** Create `…/capturePlan/GroupsTab.tsx`, `GroupsTab.test.tsx`. Modify `PlanEditor.tsx`, `capturePlan.css`, the catalogues.

**Interfaces:** `GroupsTab({ draft, members, readOnly, onSetGroup }: { draft: Draft; members: readonly AssignableMember[]; readOnly: boolean; onSetGroup: (playerId: string, group: Group | null) => void })`.

Four totals (people and power per group), then one table: name, rank, HQ level, power, group, number of steps. Sorting is `SortableTh` with `sortRows`/`nextSortKeys`, two keys, starting by power, highest first. Filters: name search (`TableSearch`) and chips for A, B, C, D and "No group". The group is a select, or text when read-only.

- [ ] **Step 1: Failing tests:** choosing B for a member calls `onSetGroup(id, 'B')` and "No group" calls it with `null`; the "No group" chip leaves only members without one; sorting by group and then name orders by both; the steps column counts a step once when the member is in its group and also named; read-only shows no select.
- [ ] **Step 2: Implement.** Run: PASS.
- [ ] **Step 3: Commit** `feat(dashboard): groups for the capture plan`.

---

### Task 9: My steps

**Files:** Create `…/capturePlan/MyStepsTab.tsx`, `MyStepsTab.test.tsx`. Modify `CapturePlanPage.tsx`, `capturePlan.css`, the catalogues.

**Interfaces:** `MyStepsTab({ draft, startsAt, players, sites, zone, everyone }: { draft: Draft; startsAt: string | null; players: readonly MyPlayer[]; sites: SiteMap; zone: string; everyone: readonly { playerId: string; name: string }[] | null })`. `players` comes from `fetchMyPlayers(userId)` in `../siegeSim/data`; `zone` from `readZone()`; `everyone` is set only for holders of `hive.plan` and adds a "View as" select.

- Officers see the plan open in the picker, as saved; members see the live plan.
- Steps are grouped by day. Each shows its place in our order that day, the site, coordinates with a copy button, who else goes, and the launch in server time and in `zone`.
- The first day not yet launched is marked "Next".

- [ ] **Step 1: Failing tests:**
  - with zone `Asia/Seoul` and the April start, a Day 3 step shows 12:00 server and 23:00;
  - two linked characters in the same step give two lines, each with its character's name; one character that is in the group and also named gives one;
  - nobody linked: "Link your account to a character to see your steps." with a link to `#/account`;
  - linked but not in the plan: "You have no steps in this plan.";
  - "View as" shows another member's steps, and is absent when `everyone` is null;
  - with an unknown start, days show without a time in the reader's zone.
- [ ] **Step 2: Implement.** Run: PASS.
- [ ] **Step 3: Commit** `feat(dashboard): each member's own capture steps`.

---

### Task 10: See it, document it, gate it

**Files:** Modify `docs/handover.md` (≤120 lines; overwrite, do not append), `docs/log/2026-12.md`, and whatever the look turns up.

- [ ] **Step 1: Look at it** in the Browser pane with the `dashboard-local` launch entry and `/index.dev.html#/capture-plan`. At 375 and 1280 wide, light and dark: Plan, Groups and My steps, an open step, a plan with problems, the empty state. On 375 the order is days, map, list, nothing scrolls sideways, and the map is hidden on My steps and Groups. Tap, drag and pinch the map. Try "Copy Day N for chat" and paste it: the mockup's copy button was never tested.
- [ ] **Step 2: Compare with the mockup** side by side and fix what is worse without a reason in the spec.
- [ ] **Step 3: Docs.** The handover says: what it is; that Ragnarok is likely, not confirmed; the unknowns table's three settings to revisit (fortress limit constant, pass links, camp numbers); that no real plan has been saved against production; and that the page errors between merge and `db push`, because the tables arrive with the push.
- [ ] **Step 4: Full gates**, independent ones in parallel:

```bash
pnpm check && pnpm typecheck && pnpm test && pnpm build
cd services/collector && uv run ruff check . && uv run ruff format --check . && uv run mypy src && uv run pytest
pnpm db:test:local
bash scripts/check-migration-order.sh
```

- [ ] **Step 5: Commit** `docs: hand over the capture plan`, then the whole-branch review of the chosen execution method.

After that, with the owner's word: push and open the pull request; read the `db` job; the owner merges; then `supabase db push` from main.
