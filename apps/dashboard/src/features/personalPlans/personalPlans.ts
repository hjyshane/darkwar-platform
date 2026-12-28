// Typed plans saved under a name (0465): a siege calculation or a merchant
// plan, private to its author and separate from everything our alliance shares.
// RLS decides whose rows these are; nothing here does.
//
// A body is jsonb an earlier version of a page wrote, or anything at all sent
// straight to the API, so it is UNTRUSTED when it comes back: siegeFromJson and
// merchantFromJson build a new, bounded plan out of what they recognise and
// drop the rest.

import type { Json } from '@dw/shared-types';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';

export type PersonalKind = 'siege' | 'merchant';

export interface PersonalPlan {
  planId: string;
  kind: PersonalKind;
  name: string;
  /** The author's game character when it was made; '' for none. */
  accountName: string;
  /** As stored. Read it with the page's own reader. */
  body: unknown;
  updatedAt: string;
}

export const PERSONAL_PLANS_KEY = ['personal-plans'] as const;
export const MAX_PLAN_NAME = 80;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PAGE: Readonly<Record<PersonalKind, string>> = {
  siege: '#/siege-sim',
  merchant: '#/merchant-builder',
};

/** The address that opens a saved plan on its page. */
export function personalPlanHash(kind: PersonalKind, planId: string): string {
  return `${PAGE[kind]}?mine=${planId}`;
}

/** The plan such an address names, or null. */
export function personalPlanIdFromHash(hash: string): string | null {
  const at = hash.indexOf('?');
  if (at < 0) return null;
  const id = new URLSearchParams(hash.slice(at + 1)).get('mine');
  return id !== null && UUID.test(id) ? id : null;
}

interface Row {
  plan_id: string;
  kind: string;
  name: string;
  account_name: string;
  body: Json;
  updated_at: string;
}

const COLUMNS = 'plan_id, kind, name, account_name, body, updated_at';

function fromRow(row: Row): PersonalPlan {
  return {
    planId: row.plan_id,
    kind: row.kind === 'merchant' ? 'merchant' : 'siege',
    name: row.name,
    accountName: row.account_name,
    body: row.body,
    updatedAt: row.updated_at,
  };
}

/** The reader's own, newest first. An account holds about fifty (0465). */
export async function fetchPersonalPlans(): Promise<PersonalPlan[]> {
  const { data, error } = await supabase
    .from('personal_plans')
    .select(COLUMNS)
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []).map(fromRow);
}

export function usePersonalPlans(enabled = true) {
  return useQuery({
    queryKey: PERSONAL_PLANS_KEY,
    queryFn: fetchPersonalPlans,
    staleTime: 5 * 60_000,
    enabled,
  });
}

/** Why a save was refused, where the page can say it better than Postgres:
 * the plan was deleted meanwhile, or the account holds its fifty (0465). */
export class PlanSaveError extends Error {
  readonly reason: 'gone' | 'full' | 'other';
  constructor(code: string, message: string) {
    super(message);
    this.reason = code === 'PGRST116' ? 'gone' : code === 'DW429' ? 'full' : 'other';
  }
}

/** Save a plan: new without an id, over the one it was opened from with one. */
export async function savePersonalPlan(draft: {
  planId: string | null;
  kind: PersonalKind;
  name: string;
  body: unknown;
}): Promise<PersonalPlan> {
  const values = { name: draft.name.trim(), body: draft.body as Json };
  const query =
    draft.planId === null
      ? supabase.from('personal_plans').insert({ ...values, kind: draft.kind })
      : supabase.from('personal_plans').update(values).eq('plan_id', draft.planId);
  const { data, error } = await query.select(COLUMNS).single();
  if (error) throw new PlanSaveError(error.code, error.message);
  return fromRow(data);
}

export async function deletePersonalPlan(planId: string): Promise<void> {
  const { error } = await supabase.from('personal_plans').delete().eq('plan_id', planId);
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------- reading a body safely

export type Loose = Record<string, unknown>;

export function looseObject(value: unknown): Loose {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Loose)
    : {};
}

export function looseList(value: unknown, max: number): Loose[] {
  return Array.isArray(value) ? value.slice(0, max).map(looseObject) : [];
}

export function looseText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** A whole number within bounds, or null. */
export function looseInt(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
}
