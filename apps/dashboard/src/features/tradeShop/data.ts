// Reading and writing Trade Shop war plans (0393).
//
// Copied from Black Gold's (bgbPlanData.ts): creating a plan is a direct
// insert, every change after that a function that locks the plan and checks
// its version, so the same two refusals reach the screen as typed errors.

import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { toWriteError } from '../hive/hiveSafety';
import type { Candidate, Draft, Level, payloadOf } from './tradeShop';

export interface WarPlan {
  planId: string;
  level: Level;
  name: string;
  note: string;
  isLive: boolean;
  version: number;
  editedAt: string;
  editedByName: string | null;
  deletedAt: string | null;
}

/** Keyed by the alliance: the policy reads the alliance being viewed from the
 * request, so switching alliance must not show the last one's plans. */
export function usePlans(allianceId: string | null, level: Level) {
  return useQuery({
    queryKey: ['tradeWar', 'plans', allianceId, level],
    queryFn: async (): Promise<WarPlan[]> => {
      const { data, error } = await supabase
        .from('trade_war_plans')
        .select(
          'plan_id, level, name, note, is_live, version, edited_at, edited_by_name, deleted_at',
        )
        .eq('level', level)
        .order('updated_at', { ascending: false });
      if (error) throw new Error(`plans query failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        planId: row.plan_id,
        level: row.level as Level,
        name: row.name,
        note: row.note,
        isLive: row.is_live,
        version: row.version,
        editedAt: row.edited_at,
        editedByName: row.edited_by_name,
        deletedAt: row.deleted_at,
      }));
    },
  });
}

export interface PlanDetail {
  version: number;
  draft: Draft;
  /** Names as the players table has them, for people no longer a candidate. */
  names: Map<string, string>;
}

export function usePlanDetail(planId: string | null) {
  return useQuery({
    queryKey: ['tradeWar', 'detail', planId],
    enabled: planId !== null,
    queryFn: async (): Promise<PlanDetail | null> => {
      const { data, error } = await supabase
        .from('trade_war_plans')
        .select(
          'version, trade_war_teams(team_id, ordinal, server_id, label, shop_x, shop_y), trade_war_assignments(team_id, player_id, is_leader, dx, dy, ordinal, players(current_name))',
        )
        .eq('plan_id', planId ?? '')
        .maybeSingle();
      if (error) throw new Error(`plan query failed: ${error.message}`);
      if (data === null) return null;
      const teams = [...data.trade_war_teams].sort((a, b) => a.ordinal - b.ordinal);
      const indexOf = new Map(teams.map((t, i) => [t.team_id, i]));
      const people = [...data.trade_war_assignments].sort((a, b) => a.ordinal - b.ordinal);
      return {
        version: data.version,
        draft: {
          teams: teams.map((t) => ({
            serverId: t.server_id,
            label: t.label,
            shopX: t.shop_x,
            shopY: t.shop_y,
          })),
          seats: people.flatMap((a) => {
            const team = indexOf.get(a.team_id);
            return team === undefined
              ? []
              : [{ playerId: a.player_id, team, isLeader: a.is_leader, dx: a.dx, dy: a.dy }];
          }),
        },
        names: new Map(people.map((a) => [a.player_id, a.players?.current_name ?? '?'])),
      };
    },
  });
}

/** Officers only (0393): an empty list for anybody else. */
export function useCandidates(allianceId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['tradeWar', 'candidates', allianceId],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Candidate[]> => {
      const { data, error } = await supabase.rpc('trade_war_candidates', {});
      if (error) throw new Error(`candidates query failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        playerId: row.player_id,
        gameUid: Number(row.game_uid),
        name: row.name ?? '?',
        memberRank: row.member_rank ?? null,
        hqLevel: row.hq_level ?? null,
        power: row.power === null ? null : Number(row.power),
        arenaPower: row.arena_power === null ? null : Number(row.arena_power),
        arenaSeenAt: row.arena_seen_at ?? null,
        joinedAt: row.joined_at ?? null,
        daysSeen: row.days_seen ?? 0,
        windowDates: row.window_dates ?? [],
      }));
    },
  });
}

export interface Absence {
  playerId: string;
  warDate: string;
  setByName: string | null;
}

/** Absences from `from` on. A planner reads the alliance's; anybody else only
 * their own characters' (0393's policy decides, not this query). */
export function useAbsences(allianceId: string | null, from: string) {
  return useQuery({
    queryKey: ['tradeWar', 'absences', allianceId, from],
    queryFn: async (): Promise<Absence[]> => {
      const { data, error } = await supabase
        .from('trade_war_absences')
        .select('player_id, war_date, set_by_name')
        .gte('war_date', from);
      if (error) throw new Error(`absences query failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        playerId: row.player_id,
        warDate: row.war_date,
        setByName: row.set_by_name,
      }));
    },
  });
}

export async function setAbsence(playerId: string, warDate: string, absent: boolean) {
  const { error } = await supabase.rpc('set_trade_war_absence', {
    p_player_id: playerId,
    p_war_date: warDate,
    p_absent: absent,
  });
  if (error) throw new Error(error.message);
}

export async function createPlan(level: Level, name: string): Promise<string> {
  const { data, error } = await supabase
    .from('trade_war_plans')
    .insert({ level, name })
    .select('plan_id')
    .single();
  if (error) throw new Error(error.message);
  return data.plan_id;
}

export async function savePlan(input: {
  planId: string;
  version: number;
  name: string;
  note: string;
  payload: ReturnType<typeof payloadOf>;
}): Promise<number> {
  const { data, error } = await supabase.rpc('save_trade_war_plan', {
    p_plan_id: input.planId,
    p_version: input.version,
    p_name: input.name,
    p_note: input.note,
    p_teams: input.payload.teams,
    p_assignments: input.payload.assignments,
  });
  if (error) throw toWriteError(error);
  return (data as { version: number }).version;
}

async function call(
  fn: 'make_trade_war_plan_live' | 'delete_trade_war_plan' | 'restore_trade_war_plan',
  planId: string,
) {
  const { error } = await supabase.rpc(fn, { p_plan_id: planId });
  if (error) throw toWriteError(error);
}

export const makeLive = (planId: string) => call('make_trade_war_plan_live', planId);
export const deletePlan = (planId: string) => call('delete_trade_war_plan', planId);
export const restorePlan = (planId: string) => call('restore_trade_war_plan', planId);
