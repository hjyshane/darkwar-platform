// Reading and writing sheets (0402).
//
// Sheets and columns are written straight to their tables: RLS decides who may.
// Cells go through write_sheet, which merges them one by one, so two officers
// typing in the same row do not overwrite each other, and a pasted block lands
// whole or not at all. Every query is keyed by the alliance being viewed: the
// policies read it from the request, so switching must not show the last one's.

import { useQuery } from '@tanstack/react-query';
import { fetchAllPages } from '../../lib/fetchAllPages';
import { supabase } from '../../lib/supabase';
import type { ColumnKind } from './cells';
import {
  type Change,
  type Sheet,
  type SheetColumn,
  type SheetKind,
  type SheetRow,
  wireCells,
} from './grid';

export const SHEETS_KEY = ['sheets'] as const;

export function listKey(allianceId: string | null) {
  return [...SHEETS_KEY, 'list', allianceId] as const;
}
export function columnsKey(sheetId: string | null) {
  return [...SHEETS_KEY, 'columns', sheetId] as const;
}
export function rowsKey(sheetId: string | null) {
  return [...SHEETS_KEY, 'rows', sheetId] as const;
}

/** The sheets this reader may open, in their tab order. A member gets the ones
 * shared with members; the policy decides, not this query. */
export function useSheets(allianceId: string | null, enabled = true) {
  return useQuery({
    queryKey: listKey(allianceId),
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<Sheet[]> => {
      const { data, error } = await supabase
        .from('sheets')
        .select('sheet_id, title, kind, note, position, updated_at, edited_by_name')
        .order('position')
        .order('created_at');
      if (error) throw new Error(`sheets query failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        sheetId: row.sheet_id,
        title: row.title,
        kind: row.kind as SheetKind,
        note: row.note,
        position: row.position,
        updatedAt: row.updated_at,
        editedByName: row.edited_by_name,
      }));
    },
  });
}

export function useSheetColumns(sheetId: string | null) {
  return useQuery({
    queryKey: columnsKey(sheetId),
    enabled: sheetId !== null,
    queryFn: async (): Promise<SheetColumn[]> => {
      const { data, error } = await supabase
        .from('sheet_columns')
        .select('column_id, label, kind, options, position')
        .eq('sheet_id', sheetId ?? '')
        .order('position');
      if (error) throw new Error(`columns query failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        columnId: row.column_id,
        label: row.label,
        kind: row.kind as ColumnKind,
        options: Array.isArray(row.options) ? (row.options as string[]) : [],
        position: row.position,
      }));
    },
  });
}

function asCells(value: unknown): Record<string, string> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, cell] of Object.entries(value as Record<string, unknown>)) {
    if (typeof cell === 'string') out[key] = cell;
  }
  return out;
}

/** Paged: a member sheet is the roster plus up to 1,000 stored rows, and
 * PostgREST answers 1,000 a request. */
export function useSheetRows(sheetId: string | null) {
  return useQuery({
    queryKey: rowsKey(sheetId),
    enabled: sheetId !== null,
    queryFn: async (): Promise<SheetRow[]> => {
      const rows = await fetchAllPages((from, to) =>
        supabase.rpc('read_sheet', { p_sheet_id: sheetId ?? '' }).range(from, to),
      );
      return rows.map((row) => {
        // The generated types call every column of a returned table non-null;
        // the function returns nulls (no stored row yet, a free sheet's rank).
        const rowId = (row.row_id as string | null) ?? null;
        const playerId = (row.player_id as string | null) ?? null;
        // A member's row is keyed and written by the member, stored or not, so
        // the cursor stays on it when its first cell makes it a stored row.
        return {
          key: playerId !== null ? `p:${playerId}` : (rowId ?? ''),
          target: playerId !== null ? { player: playerId } : { row: rowId ?? '' },
          rowId,
          playerId,
          position: row.position ?? 0,
          name: (row.name as string | null) ?? null,
          memberRank: (row.member_rank as number | null) ?? null,
          hqLevel: (row.hq_level as number | null) ?? null,
          power: row.power === null ? null : Number(row.power),
          onRoster: (row.on_roster as boolean | null) ?? null,
          cells: asCells(row.cells),
          updatedAt: (row.updated_at as string | null) ?? null,
          editedByName: (row.edited_by_name as string | null) ?? null,
        };
      });
    },
  });
}

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

export async function createSheet(input: {
  title: string;
  kind: SheetKind;
  position: number;
}): Promise<string> {
  const { data, error } = await supabase.from('sheets').insert(input).select('sheet_id').single();
  fail(error);
  return (data as { sheet_id: string }).sheet_id;
}

export async function updateSheet(
  sheetId: string,
  values: Partial<{ title: string; note: string; position: number }>,
) {
  const { error } = await supabase.from('sheets').update(values).eq('sheet_id', sheetId);
  fail(error);
}

export async function deleteSheet(sheetId: string) {
  const { error } = await supabase.from('sheets').delete().eq('sheet_id', sheetId);
  fail(error);
}

export async function addColumn(input: {
  sheetId: string;
  label: string;
  kind: ColumnKind;
  options: string[];
  position: number;
}) {
  const { error } = await supabase.from('sheet_columns').insert({
    sheet_id: input.sheetId,
    label: input.label,
    kind: input.kind,
    options: input.options,
    position: input.position,
  });
  fail(error);
}

export async function updateColumn(
  columnId: string,
  values: Partial<{ label: string; options: string[]; position: number }>,
) {
  const { error } = await supabase.from('sheet_columns').update(values).eq('column_id', columnId);
  fail(error);
}

export async function deleteColumn(columnId: string) {
  const { error } = await supabase.from('sheet_columns').delete().eq('column_id', columnId);
  fail(error);
}

/** Put the columns in this order: positions 10, 20, 30…, written only where one
 * changed. Renumbering rather than swapping two, since positions can tie. */
export async function placeColumns(ordered: readonly SheetColumn[]) {
  for (const [index, column] of ordered.entries()) {
    const position = (index + 1) * 10;
    if (column.position !== position) await updateColumn(column.columnId, { position });
  }
}

/** Cell changes, and the rows they need added first (ids the page chose,
 * `materialize`). Nothing is written unless all of it is. */
export async function writeSheet(
  sheetId: string,
  changes: readonly Change[],
  newIds: readonly string[] = [],
): Promise<void> {
  const { error } = await supabase.rpc('write_sheet', {
    p_sheet_id: sheetId,
    p_cells: wireCells(changes),
    p_new_rows: [...newIds],
  });
  fail(error);
}

/** Delete stored rows. A member's row only loses what was written in it: the
 * roster still gives them a row. */
export async function deleteRows(rowIds: readonly string[]) {
  if (rowIds.length === 0) return;
  const { error } = await supabase
    .from('sheet_rows')
    .delete()
    .in('row_id', [...rowIds]);
  fail(error);
}
