// Reading and writing capture plans (0452). Creating a plan is a direct insert;
// every change after that is a function that locks the plan and checks its
// version, as the Trade Shop's plans do (tradeShop/data.ts).

import { useQuery } from '@tanstack/react-query';
import { type Season, seasonPhase } from '../../lib/seasons';
import { supabase } from '../../lib/supabase';
import { toWriteError } from '../hive/hiveSafety';
import type { Group, Step } from './checks';
import { type Draft, payloadOf } from './draft';
import type { Camp } from './sites';

export interface CapturePlan {
  planId: string;
  name: string;
  seasonId: number;
  camp: Camp;
  isLive: boolean;
  version: number;
  editedAt: string;
  editedByName: string | null;
  deletedAt: string | null;
}

export interface PlanDetail {
  version: number;
  draft: Draft;
  /** Names as the players table has them, for people no longer on the roster. */
  names: ReadonlyMap<string, string>;
}

/** Keyed by the alliance: the policy reads the alliance being viewed from the
 * request, so switching alliance must not show the last one's plans. */
export function usePlans(allianceId: string | null) {
  return useQuery({
    queryKey: ['capturePlan', 'plans', allianceId],
    queryFn: async (): Promise<CapturePlan[]> => {
      const { data, error } = await supabase
        .from('capture_plans')
        .select(
          'plan_id, name, season_id, camp, is_live, version, edited_at, edited_by_name, deleted_at',
        )
        .order('updated_at', { ascending: false });
      if (error) throw new Error(`plans query failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        planId: row.plan_id,
        name: row.name,
        seasonId: row.season_id,
        camp: row.camp as Camp,
        isLive: row.is_live,
        version: row.version,
        editedAt: row.edited_at,
        editedByName: row.edited_by_name,
        deletedAt: row.deleted_at,
      }));
    },
  });
}

/** One plan whole. People nest under their step, so no list here comes near
 * PostgREST's 1,000 rows. Null when the plan cannot be read. */
export function usePlanDetail(planId: string | null) {
  return useQuery({
    queryKey: ['capturePlan', 'detail', planId],
    enabled: planId !== null,
    queryFn: async (): Promise<PlanDetail | null> => {
      const { data, error } = await supabase
        .from('capture_plans')
        .select(
          'version, name, season_id, camp, capture_plan_steps(day, site_id, taken_by, groups, ordinal, capture_plan_step_people(player_id, players(current_name))), capture_plan_members(player_id, group_code, players(current_name))',
        )
        .eq('plan_id', planId ?? '')
        .maybeSingle();
      if (error) throw new Error(`plan query failed: ${error.message}`);
      if (data === null) return null;
      // The draft relies on the capture order; `draftFrom` does not sort.
      const steps = [...data.capture_plan_steps].sort((a, b) => a.ordinal - b.ordinal);
      const people = [
        ...steps.flatMap((step) => step.capture_plan_step_people),
        ...data.capture_plan_members,
      ];
      return {
        version: data.version,
        draft: {
          name: data.name,
          seasonId: data.season_id,
          camp: data.camp as Camp,
          steps: steps.map((step) => ({
            siteId: step.site_id,
            day: step.day,
            takenBy: step.taken_by as Step['takenBy'],
            groups: step.groups as Group[],
            people: step.capture_plan_step_people.map((person) => person.player_id),
          })),
          groupOf: new Map(
            data.capture_plan_members.map((m) => [m.player_id, m.group_code as Group]),
          ),
        },
        names: new Map(people.map((p) => [p.player_id, p.players?.current_name ?? '?'])),
      };
    },
  });
}

export async function createPlan(input: {
  name: string;
  seasonId: number;
  camp: Camp;
}): Promise<string> {
  const { data, error } = await supabase
    .from('capture_plans')
    .insert({ name: input.name, season_id: input.seasonId, camp: input.camp })
    .select('plan_id')
    .single();
  if (error) throw new Error(error.message);
  return data.plan_id;
}

/** Replaces the plan's contents whole; returns the new version. */
export async function savePlan(planId: string, version: number, draft: Draft): Promise<number> {
  const payload = payloadOf(draft);
  const { data, error } = await supabase.rpc('save_capture_plan', {
    p_plan_id: planId,
    p_version: version,
    p_name: draft.name,
    p_season_id: draft.seasonId,
    p_camp: draft.camp,
    p_steps: payload.steps,
    p_members: payload.members,
  });
  if (error) throw toWriteError(error);
  return (data as { version: number }).version;
}

/** A new plan holding `source`. The caller has already dropped from `source`
 * anybody who left, or the save would be refused. */
export async function copyPlan(source: Draft, name: string): Promise<string> {
  const planId = await createPlan({ name, seasonId: source.seasonId, camp: source.camp });
  try {
    await savePlan(planId, 1, { ...source, name });
  } catch (error) {
    // An empty copy is worse than none. If removing it fails too, it stays in
    // the picker to be deleted by hand; the save's error is the one to report.
    await deletePlan(planId).catch(() => undefined);
    throw error;
  }
  return planId;
}

async function call(
  fn: 'make_capture_plan_live' | 'delete_capture_plan' | 'restore_capture_plan',
  planId: string,
) {
  const { error } = await supabase.rpc(fn, { p_plan_id: planId });
  if (error) throw toWriteError(error);
}

export const makeLive = (planId: string) => call('make_capture_plan_live', planId);
export const deletePlan = (planId: string) => call('delete_capture_plan', planId);
export const restorePlan = (planId: string) => call('restore_capture_plan', planId);

/** The seasons a plan may be moved to or made for: running and coming ones. */
export function openSeasons(seasons: readonly Season[], now: Date): Season[] {
  return seasons.filter(
    (s) => s.startsAt !== null && (s.endsAt === null || Date.parse(s.endsAt) > now.getTime()),
  );
}

/** The season a new plan is for: the running one if a plan already belongs to
 * it, else the next one with a start date. Never the running season silently. */
export function defaultSeason(
  seasons: readonly Season[],
  plans: readonly CapturePlan[],
  now: Date,
): Season | null {
  const phase = seasonPhase(seasons, now);
  if (
    phase.phase === 'active' &&
    plans.some((p) => p.deletedAt === null && p.seasonId === phase.season.id)
  ) {
    return phase.season;
  }
  const coming = seasons
    .filter((s) => s.startsAt !== null && Date.parse(s.startsAt) > now.getTime())
    .sort((a, b) => Date.parse(a.startsAt ?? '') - Date.parse(b.startsAt ?? ''));
  return coming[0] ?? null;
}
