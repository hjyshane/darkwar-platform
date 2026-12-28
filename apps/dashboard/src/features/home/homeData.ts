// Home's reads. Every source is already member-readable (see the design,
// docs/superpowers/specs/2026-11-18-member-home-design.md §1), so no
// migration: these are narrower reads of tables other screens already use.

import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { ALARMS_KEY } from '../alarms/alarms';
import { WAR_BOARD } from '../alarms/gameEvents';
import { objectiveLabel } from '../blackGold/bgbPlan';

export interface MyPlayer {
  name: string | null;
  serverId: number;
}

export function useMyPlayer(playerId: string | null) {
  return useQuery({
    queryKey: ['home', 'player', playerId],
    enabled: playerId !== null,
    queryFn: async (): Promise<MyPlayer | null> => {
      const { data, error } = await supabase
        .from('players')
        .select('current_name, server_id')
        .eq('player_id', playerId ?? '')
        .maybeSingle();
      if (error) throw new Error(`player query failed: ${error.message}`);
      return data === null ? null : { name: data.current_name, serverId: data.server_id };
    },
  });
}

export interface MyBlackGold {
  readAt: string | null;
  row: { team_index: number | null; state: number | null } | null;
  /** My objective in my team's live battle plan, if it names me. */
  objective: { label: string; role: string; planName: string } | null;
}

/** Where I stand for Black Gold: my row in the alliance's newest signup
 * reading (0332's bgb_starters says which reading that is), and my place in
 * my team's live battle plan (0331). */
export function useMyBlackGold(playerId: string | null) {
  return useQuery({
    queryKey: ['home', 'black-gold', playerId],
    enabled: playerId !== null,
    queryFn: async (): Promise<MyBlackGold> => {
      const { data: read, error: readError } = await supabase.rpc('bgb_starters', {
        p_team_index: 1,
      });
      if (readError) throw new Error(`signup query failed: ${readError.message}`);
      const readAt = (read as { read_at: string | null } | null)?.read_at ?? null;
      if (readAt === null) return { readAt, row: null, objective: null };

      const { data: mine, error } = await supabase
        .from('black_money_signup_snapshots')
        .select('team_index, state')
        .eq('player_id', playerId ?? '')
        .eq('captured_at', readAt)
        .maybeSingle();
      if (error) throw new Error(`signup query failed: ${error.message}`);
      const row = mine ?? null;
      if (row?.team_index == null || row.state !== 1) return { readAt, row, objective: null };

      const { data: plan, error: planError } = await supabase
        .from('bgb_plans')
        .select('name, bgb_plan_assignments(objective_key, role, player_id)')
        .eq('team_index', row.team_index)
        .eq('is_live', true)
        .is('deleted_at', null)
        .maybeSingle();
      if (planError) throw new Error(`plan query failed: ${planError.message}`);
      const placed = plan?.bgb_plan_assignments.find((a) => a.player_id === playerId);
      return {
        readAt,
        row,
        objective:
          plan && placed
            ? {
                label: objectiveLabel(placed.objective_key),
                role: placed.role,
                planName: plan.name,
              }
            : null,
      };
    },
  });
}

/** The alliance war's hours: what the game filed on its board (0420), and what an
 * officer entered there or named for it on another. */
export function useWarTimes(enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...ALARMS_KEY, 'war-times'],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from('schedule_events')
        .select('schedule_event_id, title, starts_at, ends_at, source')
        .eq('hidden', false)
        .or(`category.eq.${WAR_BOARD},title.ilike.*soul*stone*`)
        .gte('starts_at', since)
        .order('starts_at')
        .limit(10);
      if (error) throw new Error(`war times query failed: ${error.message}`);
      return data.map((row) => ({
        id: row.schedule_event_id,
        title: row.title,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        fromGame: row.source === 'captured',
      }));
    },
  });
}

/** When our server fights the Oni King (0446), the newest pick first: a fight
 * moved to another hour is a row of its own. None is "nobody has picked". */
export function useOniKingTimes(serverId: number | null) {
  return useQuery({
    queryKey: ['home', 'oni-king', serverId],
    enabled: serverId !== null,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from('oni_king_times')
        .select('starts_at, ends_at')
        .eq('server_id', serverId ?? 0)
        .gte('starts_at', since)
        .order('captured_at', { ascending: false })
        .limit(10);
      if (error) {
        // The table is newer than this page's deploy: nothing has been read yet.
        if (error.code === '42P01' || error.code === 'PGRST205') return [];
        throw new Error(`Oni King query failed: ${error.message}`);
      }
      return data.map((row) => ({ startsAt: row.starts_at, endsAt: row.ends_at }));
    },
  });
}
