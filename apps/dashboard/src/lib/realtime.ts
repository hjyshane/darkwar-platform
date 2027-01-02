// FR-UI-005: a new snapshot refetches ONLY the affected panel. The UI never
// subscribes to snapshot tables — it listens to data_change_notifications
// (the only tables in the realtime publication) and maps topics to query
// keys.

import type { SupabaseClient } from '@supabase/supabase-js';

// The overview summarises the roster and its contribution, so it refetches
// on the same two topics the roster does — it is a second reader of the same
// facts, not a source of its own.
const TOPIC_QUERY_KEYS: Record<string, readonly (readonly string[])[]> = {
  //
  // `['player']` is a PREFIX of the player page's `['player', id]` key, so
  // naming it here reaches whichever player is open. The page had no topic at
  // all until the arena block went on it: contribution, power breakdown and
  // presence all sat there going stale until a manual reload.
  // A member sheet's rows are the roster (0402's read_sheet), so a roster write
  // refreshes an open one: who joined gets a row, who left is marked.
  alliance_member_snapshots: [['roster'], ['overview'], ['player'], ['sheets', 'rows']],
  alliance_contribution_snapshots: [['roster'], ['overview'], ['player']],
  player_snapshots: [['roster'], ['crossRankings'], ['overview'], ['player']],
  alliance_snapshots: [['rankings']],
  player_component_power_snapshots: [['crossRankings'], ['player']],
  player_detail_snapshots: [['roster'], ['player']],
  arena_snapshots: [['arena'], ['player']],
  // The map. A sweep writes city tiles and season buildings, and both feed
  // screens somebody is watching WHILE the sweep runs — an officer reads a
  // location off the player page as the collector pans past. Without these
  // two lines the notify triggers fire into nothing and the page waits out
  // its stale time instead.
  //
  // `player-location` is keyed by player id; naming the prefix reaches
  // whichever player is open, the same trick `player` uses above.
  world_city_snapshots: [['player-location'], ['player'], ['map']],
  // Written by an officer rather than the collector, and watched by everybody
  // at once: a hive move is the one moment when the whole alliance has the
  // same screen open. A member refreshing to find out whether their tile has
  // moved is the failure this avoids — and the last-second adjustment is
  // exactly the one that has to reach them.
  //
  // One topic for both tables (0165 puts the same trigger on each): the tiles
  // and the assignments feed the same screen, and a reader has no use for
  // knowing which of the two changed.
  hive_formations: [['hive']],
  // The catalogue of shapes (0171) is NOT on that topic. It changes when
  // somebody names a building, which is a different moment for a different
  // reason, and a rename has no business refetching eighty assignments.
  hive_map_features: [['hive', 'features']],
  // And a saved shape is a third thing again: it belongs to no map and no
  // week, so naming one reaches the picker and nothing else.
  hive_formation_templates: [['hive', 'templates']],
  // The players a deal skips (0413): an officer ticking one has to reach the
  // planner beside them before their next fill, and nothing else.
  hive_leave_out: [['hive', 'leaveOut']],
  season_building_snapshots: [['seasonBoard']],
  // Black Gold plans. A new signup reading has to reach an officer who has
  // the editor open — the starter list is what they are placing — and a plan
  // made live has to reach the members reading it. The editor never moves its
  // draft on a refetch (BgbPlanPanel), so refetching under it is safe.
  black_money_signup_snapshots: [
    ['bgb', 'starters'],
    ['home', 'black-gold'],
  ],
  bgb_plans: [
    ['bgb', 'plans'],
    ['bgb', 'detail'],
    ['home', 'black-gold'],
  ],
  // Trade Shop war plans (0393): one topic for the plan, its teams, its seats
  // and the absences. A plan made live has to reach the members reading it,
  // and an absence has to reach the planner building for that date. The
  // editor adopts a newer version only when nothing is unsaved (PlanEditor),
  // so refetching under it is safe; the candidates are not on this topic.
  trade_war_plans: [
    ['tradeWar', 'plans'],
    ['tradeWar', 'detail'],
    ['tradeWar', 'absences'],
  ],
  // Capture plans (0452): one topic for a plan, its steps, their people and
  // the groups.
  capture_plans: [
    ['capturePlan', 'plans'],
    ['capturePlan', 'detail'],
  ],
  // Sheets (0402): one topic for the sheets, their columns and their rows, so
  // a cell an officer types reaches everybody with the sheet open. The grid
  // lays unsaved writes over what comes back, so a refetch under it is safe.
  sheets: [['sheets']],
  // The Text studio's saved texts (0416).
  game_text_snippets: [['textSnippets']],
  arena_entries: [['arena'], ['player']],
  // Written by an admin rather than the collector, and the only topic here
  // that fires on delete too — a notice taken down has to disappear.
  announcements: [['announcements'], ['announcements-admin']],
  // A thread is the one place on these boards where two people are looking at
  // the same screen at the same time, so an open post has to grow a reply
  // without a reload. `['comments']` is a PREFIX of the real key
  // (`['comments', table, postId]`), so naming it here reaches whichever post
  // is open without the topic having to carry an id.
  //
  // Nothing here goes to Discord — 0113 says why, and it is deliberate: the
  // notify worker's backlog windows exist to stop exactly this kind of
  // traffic reaching a channel.
  //
  // `activity-scores` rides along because a comment is worth 2 points (0114)
  // and the score is the one screen that reads a comment without being on the
  // post. Without it the admin table sits a minute behind its own inputs — the
  // number was written the moment the comment was, and the trigger to say so
  // already exists.
  post_comments: [['comments'], ['activity-scores']],
  // The reply alert is written by a trigger on post_comments, so it lands a
  // moment after the comment does — its own topic rather than riding the
  // comment's, because the badge has to appear on a screen that is nowhere
  // near the thread (0117).
  comment_notifications: [['reply-alerts']],
  // Naming a hero has to reach the arena board that prints the name, not
  // just the admin page where it was typed — and deleting one has to reach
  // it too, so that the board falls back to the id straight away.
  heroes: [['heroes'], ['heroes-admin'], ['crossRankings']],
  // Same reasoning as heroes: the cross-server board prints these names, so
  // renaming one has to reach it and not just the form it was typed in.
  pets: [['pets'], ['pets-admin'], ['crossRankings']],
  // Not data about the game at all — what the database will let a role do.
  // A control greyed out on the strength of the old answer has to ungrey.
  role_permissions: [['permissions'], ['session']],
  // An officer deciding a claim, reaching the member who filed it. Without
  // this the member's screen kept saying "waiting for an officer" after the
  // officer had already answered, and the only way out was a reload.
  player_claims: [['my-claim'], ['player-claims']],
  // Where the decision lands: approve_player_claim() sets `player_id` here,
  // and `useSession` reads this table for the role. Covers the promotion
  // case too — a role change used to need a sign-out to be believed.
  app_users: [['session'], ['my-claim'], ['members-admin']],
  // Not a snapshot table, but the same problem: an admin changing which
  // figures the overview shows has to reach the readers looking at it.
  app_settings: [
    ['overview-metrics'],
    ['overview-metrics-admin'],
    ['overview-formulas-admin'],
    ['admin-own-alliance'],
  ],
};

export function queryKeysForTopic(topic: string): readonly (readonly string[])[] {
  return TOPIC_QUERY_KEYS[topic] ?? [];
}

export function subscribeDataChanges(
  // biome-ignore lint/suspicious/noExplicitAny: supabase client generics are irrelevant here
  client: SupabaseClient<any>,
  onTopic: (topic: string) => void,
): () => void {
  const channel = client
    .channel('data-changes')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'data_change_notifications' },
      (payload) => {
        const topic = (payload.new as { topic?: string }).topic;
        if (topic) {
          onTopic(topic);
        }
      },
    )
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

const BATCH_MS = 2_000;

/** Gather the keys that changed and refetch each once per `ms`. One capture
 * writes many tables and says so table by table; answering each at once asked
 * for the same screen several times over. */
export function batchKeys(
  refetch: (key: string[]) => void,
  ms: number = BATCH_MS,
): { add: (keys: ReadonlyArray<readonly string[]>) => void; stop: () => void } {
  const waiting = new Map<string, string[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    add: (keys) => {
      for (const key of keys) waiting.set(JSON.stringify(key), [...key]);
      if (waiting.size === 0 || timer !== undefined) return;
      timer = setTimeout(() => {
        const due = [...waiting.values()];
        waiting.clear();
        timer = undefined;
        for (const key of due) refetch(key);
      }, ms);
    },
    stop: () => clearTimeout(timer),
  };
}
