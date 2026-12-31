import {
  calculateBuildingCosts,
  calculateRepairCosts,
  createBuildingProgress,
  createRepairProgress,
} from './costs';
import { ARMOR_PIECES, type ArmorPieceId, BUILDING_IDS, type BuildingId } from './data';
import { type SimulationInput, validateSimulationInput } from './simulation';

export const STORAGE_KEY = 'dw-t11-planner-v1';

export const AMOUNT_KEYS = [
  'parts',
  'weeklyParts',
  'hammers',
  'medals',
  'coins',
  'reserveParts',
  'weeklyForgePartsCap',
  'coils',
  'weeklyCoils',
  'redCap',
  'deadlineResets',
  'greenCap',
  'yellowCap',
  'orangeCap',
  'greenUsed',
  'yellowUsed',
  'orangeUsed',
  'redUsed',
] as const;
export type AmountKey = (typeof AMOUNT_KEYS)[number];

export interface T11Form {
  amounts: Record<AmountKey, string>;
  buildings: Record<BuildingId, number>;
  nextRemaining: Record<BuildingId, string>;
  repairs: Record<ArmorPieceId, number>;
  target: 5 | 8 | 10;
  main: 'fighter' | 'shooter' | 'rider';
  scope: 'minimalWT' | 'core' | 'withMC' | 'all3withMC';
  serverOpen: boolean;
}

export function defaultForm(): T11Form {
  return {
    amounts: {
      parts: '0',
      weeklyParts: '0',
      hammers: '0',
      medals: '0',
      coins: '0',
      reserveParts: '0',
      weeklyForgePartsCap: '4000',
      coils: '0',
      weeklyCoils: '0',
      redCap: '10',
      deadlineResets: '8',
      greenCap: '20',
      yellowCap: '20',
      orangeCap: '20',
      greenUsed: '0',
      yellowUsed: '0',
      orangeUsed: '0',
      redUsed: '0',
    },
    buildings: Object.fromEntries(BUILDING_IDS.map((id) => [id, 5])) as T11Form['buildings'],
    nextRemaining: Object.fromEntries(
      BUILDING_IDS.map((id) => [id, '']),
    ) as T11Form['nextRemaining'],
    repairs: createRepairProgress(),
    target: 8,
    main: 'shooter',
    scope: 'withMC',
    serverOpen: true,
  };
}

export function exampleForm(): T11Form {
  const form = defaultForm();
  form.amounts = {
    ...form.amounts,
    parts: '12000',
    weeklyParts: '1000',
    reserveParts: '2000',
    medals: '35000',
    coins: '700M',
    coils: '10',
    weeklyCoils: '0',
  };
  return form;
}

/** Whole item counts, including pasted thousands and the game's K/M/B suffixes.
 * Commas are thousands separators, never decimal separators. */
export function readAmount(text: string): number | null {
  const compact = text.trim().replace(/[\s_]/g, '');
  if (compact.length > 64) return null;
  const match = /^(\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)([kKmMbBgG]?)$/.exec(compact);
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  const exponent = unit === 'k' ? 3 : unit === 'm' ? 6 : unit === 'b' || unit === 'g' ? 9 : 0;
  const [whole = '0', fraction = ''] = (match[1] ?? '').replaceAll(',', '').split('.');
  let value = BigInt(whole + fraction);
  const shift = exponent - fraction.length;
  if (shift < 0) {
    const divisor = 10n ** BigInt(-shift);
    if (value % divisor !== 0n) return null;
    value /= divisor;
  } else value *= 10n ** BigInt(shift);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

const LIMITS: Partial<Record<AmountKey, [number, number]>> = {
  greenCap: [1, 100],
  yellowCap: [1, 100],
  orangeCap: [1, 100],
  redCap: [0, 1000],
  greenUsed: [0, 100],
  yellowUsed: [0, 100],
  orangeUsed: [0, 100],
  redUsed: [0, 1000],
  deadlineResets: [0, 52],
  hammers: [0, 1_000_000],
};

export type ParsedForm =
  | { ok: false; fields: string[]; reason: 'amounts' | 'buildings' | 'repairs' | 'forge' }
  | {
      ok: true;
      amounts: Record<AmountKey, number>;
      repair: ReturnType<typeof calculateRepairCosts>;
      building: ReturnType<typeof calculateBuildingCosts>;
      simulation: SimulationInput;
    };

export function parseForm(form: T11Form): ParsedForm {
  const values = {} as Record<AmountKey, number>;
  const fields: string[] = [];
  for (const key of AMOUNT_KEYS) {
    const value = readAmount(form.amounts[key]);
    const [min, max] = LIMITS[key] ?? [0, key === 'coins' ? 1_000_000_000_000_000 : 1_000_000_000];
    if (value === null || value < min || value > max) fields.push(key);
    else values[key] = value;
  }
  if (fields.length) return { ok: false, fields, reason: 'amounts' };

  const current = createBuildingProgress();
  for (const id of BUILDING_IDS) {
    const next =
      form.nextRemaining[id].trim() === '' ? undefined : readAmount(form.nextRemaining[id]);
    if (next === null) return { ok: false, fields: [`next-${id}`], reason: 'buildings' };
    current[id] = { level: form.buildings[id], nextStepRemaining: next };
  }
  let building: ReturnType<typeof calculateBuildingCosts>;
  try {
    building = calculateBuildingCosts({
      current,
      target: form.target,
      main: form.main,
      scope: form.scope,
    });
  } catch {
    return {
      ok: false,
      fields: BUILDING_IDS.flatMap((id) => [`building-${id}`, `next-${id}`]),
      reason: 'buildings',
    };
  }
  let repair: ReturnType<typeof calculateRepairCosts>;
  try {
    repair = calculateRepairCosts(form.repairs);
  } catch {
    return {
      ok: false,
      fields: ARMOR_PIECES.map((piece) => `repair-${piece.id}`),
      reason: 'repairs',
    };
  }
  const simulation: SimulationInput = {
    remainingHammers: Math.max(0, repair.totals.hammers - values.hammers),
    initialParts: values.parts,
    weeklyParts: values.weeklyParts,
    reserveParts: values.reserveParts,
    weeklyForgePartsCap: values.weeklyForgePartsCap,
    initialCoils: values.coils,
    weeklyCoils: values.weeklyCoils,
    heatCaps: [values.greenCap, values.yellowCap, values.orangeCap],
    redCap: values.redCap,
    usedThisWeek: [values.greenUsed, values.yellowUsed, values.orangeUsed, values.redUsed],
    buildingGoalParts: building.totalParts,
    deadlineResets: values.deadlineResets,
    workshopAvailable: form.serverOpen && form.buildings.watchtower >= 5,
    horizonResets: 104,
  };
  if (validateSimulationInput(simulation).length) {
    return {
      ok: false,
      fields: [
        'greenCap',
        'yellowCap',
        'orangeCap',
        'redCap',
        'greenUsed',
        'yellowUsed',
        'orangeUsed',
        'redUsed',
      ],
      reason: 'forge',
    };
  }
  return { ok: true, amounts: values, repair, building, simulation };
}

/** A saved form is data, never an unchecked object merged into component state. */
export function formFromJson(value: unknown): T11Form | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || typeof raw.form !== 'object' || !raw.form || Array.isArray(raw.form))
    return null;
  const stored = raw.form as Record<string, unknown>;
  const form = defaultForm();
  for (const group of ['amounts', 'buildings', 'nextRemaining', 'repairs'] as const) {
    const content = stored[group];
    if (!content || typeof content !== 'object' || Array.isArray(content)) return null;
    const items = content as Record<string, unknown>;
    for (const key of Object.keys(form[group])) {
      const item = items[key];
      const strings = group === 'amounts' || group === 'nextRemaining';
      if (strings ? typeof item !== 'string' || item.length > 40 : typeof item !== 'number')
        return null;
      Object.assign(form[group], { [key]: item });
    }
  }
  if (![5, 8, 10].includes(stored.target as number)) return null;
  if (!['fighter', 'shooter', 'rider'].includes(stored.main as string)) return null;
  if (!['minimalWT', 'core', 'withMC', 'all3withMC'].includes(stored.scope as string)) return null;
  if (typeof stored.serverOpen !== 'boolean') return null;
  form.target = stored.target as T11Form['target'];
  form.main = stored.main as T11Form['main'];
  form.scope = stored.scope as T11Form['scope'];
  form.serverOpen = stored.serverOpen;
  return parseForm(form).ok ? form : null;
}

export function readSavedForm(): T11Form | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored ? formFromJson(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}
