import { describe, expect, it } from 'vitest';
import { communityMayOpen } from './communityAccess';
import { ALL_ROUTES, type Route } from './routeTable';

/**
 * A page open to community must not read what the database refuses it: RLS
 * answers with no rows and no error, so the page just looks empty. That is how
 * the community view went stale between 0283 and 0460.
 *
 * Every table, view and function named in the code a community page imports has
 * to be either in 460_community_reads_test.sql, which checks it against the real
 * policies, or in ELSEWHERE below, with the reason it does not matter.
 *
 * It fails on you? If the page needs the data, widen the policy in a migration
 * and add the name to the SQL file. If a community account never gets there, say
 * why below.
 */

const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.*', '!../dev/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const [CHECKED_SQL = ''] = Object.values(
  import.meta.glob('../../../../supabase/tests/460_community_reads_test.sql', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
);

/** Read by code a community page imports, for somebody else. */
const ELSEWHERE: Record<string, readonly string[]> = {
  "The alliance's own boards: AlliancePage offers them on our page only, which RLS closes": [
    'alliance_daily_contribution',
    'alliance_event_times',
    'alliance_roster_history',
    'alliance_roster_latest',
    'attendance_event_days',
    'attendance_event_kinds',
    'black_money_battle_members',
    'black_money_battle_opponents',
    'black_money_battles',
    'black_money_member_misses',
    'declare_event_day',
    'event_attendance',
    'participation_thresholds',
    'record_event_attendance',
    'save_event_kind',
    'set_participation_threshold',
    'siege_score_reads',
  ],
  "The player page's alliance blocks: empty for anybody but ours, and left out when empty": [
    'delete_rank_period_override',
    'player_contributions',
    'player_current_rank',
    'player_presence',
    'player_subscriptions',
    'rank_period_latest',
    'rank_period_overrides',
    'rank_period_snapshots',
    'save_rank_period_override',
  ],
  'HomePage asks for these with `ours` only': [
    'alarm_deliveries',
    'bgb_plans',
    'bgb_starters',
    'black_money_signup_snapshots',
    'oni_king_times',
    'schedule_categories',
    'schedule_events',
    'schedule_reminders',
  ],
  'The alliance halves of the Siege and Merchant pages: OursOrTyped never mounts them (typedPages.test.tsx)':
    [
      'save_trade_war_plan',
      'set_trade_war_absence',
      'siege_member_lineups',
      'siege_member_walks',
      'siege_sim_data',
      'siege_sim_own_squads',
      'trade_war_absences',
      'trade_war_candidates',
      'trade_war_plans',
    ],
  'Notices and guides: not drawn for community': [
    'announcements',
    'guides',
    'post_authors',
    'post_categories',
    'post_comments',
  ],
  "The alliance boards' own hooks: the server guide draws their list and calls none of these": [
    'post_comment_counts',
    'post_reads',
    'post_view_stats',
    'record_post_view',
  ],
  "The hive plan: useMayView or the member's Home": [
    'hive_formation_board',
    'hive_formation_template_list',
    'hive_formation_template_slots',
    'hive_formation_templates',
    'hive_formations',
    'hive_leave_out',
    'hive_map_features',
    'save_hive_formation_template',
  ],
  "Our members' season buildings and stock: their own rows or nothing": [
    'account_state_manual',
    'member_roster',
    'member_season_buildings_by_member',
  ],
  'Kill day history is mounted only for officers and admins (0469)': [
    'kill_day_history',
    'record_kill_day_fire',
  ],
  'Behind a permission community does not have': [
    'activity_daily',
    'activity_members',
    'clear_ui_override',
    'delete_season_building',
    'game_text_snippets',
    'migration_candidate_columns',
    'migration_candidates',
    'name_unnamed_season_buildings',
    'push_post',
    'push_reach',
    'push_roster',
    'save_alliance_setting',
    'save_season',
    'save_season_building',
    'send_message',
    'server_clash_compare',
    'set_ui_override',
    'sync_status',
  ],
  'Answers for whoever asks, with null or a plain no; the caller has a default': [
    'alliance_setting',
    'current_app_role',
    'has_permission',
    'my_alliances',
  ],
};

/** `./x` as seen from `from`, as a key of SOURCES. */
function resolve(from: string, spec: string): string | undefined {
  const parts = from.split('/').slice(0, -1);
  for (const part of spec.split('/')) {
    if (part === '..' && parts.length > 0 && parts[parts.length - 1] !== '..') {
      parts.pop();
    } else if (part !== '.') {
      parts.push(part);
    }
  }
  const base = parts.join('/');
  // A file of this folder is './x' in the glob, one of another folder '../x'.
  const candidates = [base, base.replace(/^\.\.\/lib\//, './'), base.replace(/^\.\//, '../lib/')];
  return candidates
    .flatMap((path) => ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => path + end))
    .find((path) => path in SOURCES);
}

function importsOf(file: string): string[] {
  const code = (SOURCES[file] ?? '').replace(/import type [^;]*;/g, '');
  return [...code.matchAll(/(?:from|import) '(\.[^']*)'/g)].flatMap((match) => {
    const found = resolve(file, match[1] as string);
    // The page table imports every page: following it would make all of them one.
    return found === undefined || found === PAGES ? [] : [found];
  });
}

const PAGES = '../pages.tsx';
const pages = SOURCES[PAGES] ?? '';

/** The file each component pages.tsx names comes from. */
const FILE_OF = new Map<string, string>();
for (const match of pages.matchAll(/const (\w+) = lazyPage\(\(\) =>\s*import\('([^']+)'\)/g)) {
  FILE_OF.set(match[1] as string, resolve(PAGES, match[2] as string) ?? '');
}
for (const match of pages.matchAll(/import \{([^}]*)\} from '(\.[^']+)'/g)) {
  for (const name of (match[1] as string).split(',')) {
    FILE_OF.set(name.trim(), resolve(PAGES, match[2] as string) ?? '');
  }
}

/** The files a route's page is made of, before their own imports. */
function filesOf(route: Route): string[] {
  const entry = new RegExp(`^  ${route}: (?:screen|page)\\(([\\s\\S]*?)\\),$`, 'm').exec(pages);
  const wanted = [...(entry?.[1] ?? '').matchAll(/<(\w+)|^(\w+)$/g)].map((m) => m[1] ?? m[2] ?? '');
  const files: string[] = [];
  const done = new Set<string>();
  while (wanted.length > 0) {
    const name = wanted.pop() as string;
    if (done.has(name)) {
      continue;
    }
    done.add(name);
    const file = FILE_OF.get(name);
    if (file !== undefined) {
      files.push(file);
      continue;
    }
    // A component written in pages.tsx itself: what it draws.
    const body = new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`).exec(pages)?.[0] ?? '';
    wanted.push(...[...body.matchAll(/<(\w+)/g)].map((m) => m[1] as string));
  }
  return files;
}

/** name -> the files that read it, for everything reached from `roots`. */
function readsFrom(roots: readonly string[]): Map<string, string[]> {
  const reads = new Map<string, string[]>();
  const queue = [...roots];
  const seen = new Set(queue);
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    for (const match of (SOURCES[file] ?? '').matchAll(/\.(?:from|rpc)\(\s*'(\w+)'/g)) {
      const name = match[1] as string;
      reads.set(name, [...(reads.get(name) ?? []), file]);
    }
    for (const next of importsOf(file)) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return reads;
}

const OPEN = ALL_ROUTES.filter((route) => communityMayOpen(route));
// The shell draws around every page: App.tsx and what it imports.
const READS = readsFrom(['../App.tsx', ...OPEN.flatMap(filesOf)]);
const checked = new Set(
  [...CHECKED_SQL.matchAll(/^ {4}'(\w+)',?$/gm)].map((match) => match[1] as string),
);
const elsewhere = new Set(Object.values(ELSEWHERE).flat());

describe('what a page open to community reads', () => {
  it('finds the pages and their reads', () => {
    // Floors: if the scan broke, the test below would pass with nothing in it.
    expect(OPEN.filter((route) => filesOf(route).length === 0)).toEqual([]);
    expect(READS.size).toBeGreaterThan(100);
    expect(checked.size).toBeGreaterThan(80);
    expect(READS.has('seasons')).toBe(true);
    expect(READS.has('season_sites_live')).toBe(true);
  });

  it('is something community may read', () => {
    const unknown = [...READS]
      .filter(([name]) => !checked.has(name) && !elsewhere.has(name))
      .map(([name, files]) => `${name}: ${files.join(', ')}`);
    expect(unknown.sort()).toEqual([]);
  });

  it('is excused in one place, and only while it is still read', () => {
    expect([...elsewhere].filter((name) => checked.has(name) || !READS.has(name))).toEqual([]);
  });
});
