// Material dates, not building completion times. The plan engine has already
// charged shared prerequisites to the first target that needs them. Apply
// today's stock and a single stream of income to each cumulative bill.
import { readAmount } from '../../lib/gameAmount';
import { SERVER_ZONE, fromInputValue, toInputValue, zonedDayKey } from '../../lib/timezone';
import { CHIP_DUPLICATE_PREFIX } from '../calculator/chips';
import { type Buffs, type MaterialTotal, type Plan, type StepBook, plan, totals } from './plan';
import { type Target, goalsOf, targetKey } from './targets';

export type Income = Readonly<Record<string, string>>;

export function incomeAmount(text = ''): number | null {
  return text.trim() === '' ? 0 : readAmount(text);
}

export function incomeFromJson(value: unknown): Income {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(
    ([key, rate]) =>
      /^(item|resource|counter):.{1,120}$/.test(key) && Number.isSafeInteger(rate) && rate > 0,
  );
  return Object.fromEntries(entries.map(([key, rate]) => [key, String(rate)]));
}

export function incomeForSave(income: Income) {
  return Object.fromEntries(
    Object.entries(income)
      .map(([key, raw]) => [key, incomeAmount(raw)] as const)
      .filter(([, amount]) => amount !== null && amount > 0),
  );
}

export function moveTarget(targets: ReadonlyMap<string, Target>, index: number, delta: -1 | 1) {
  const rows = [...targets];
  const picked = rows[index];
  const other = rows[index + delta];
  if (picked && other) {
    rows[index] = other;
    rows[index + delta] = picked;
  }
  return new Map(rows);
}

export interface Bill extends MaterialTotal {
  key: string;
  // A duplicate is specific to one chip, even within the same quality.
  chip?: string;
}

export interface Stage {
  seconds: number | null;
  target: Target;
  alone: Bill[] | null;
  combined: Bill[];
}

function complete(p: Plan) {
  return !p.gaps.length && !p.missing.length && !p.missingResearch.length;
}

export interface Pricing {
  targets: readonly Target[];
  book: StepBook;
  levels: ReadonlyMap<string, number>;
  researchLevels: ReadonlyMap<string, number>;
  withPrereqs: boolean;
  buffs: Buffs;
  planned: Plan;
}

export function targetBills({
  targets,
  book,
  levels,
  researchLevels,
  withPrereqs,
  buffs,
  planned,
}: Pricing) {
  if (!complete(planned) || buffs.costReduction > 100) return null;
  const stages: Stage[] = [];
  let goalCount = 0;
  let previousSeconds = 0;
  const duplicates: Bill[] = [];
  const bill = (m: MaterialTotal, target: Target): Bill => {
    const key = `${m.type}:${m.id}`;
    return m.type === 'counter' && m.id.startsWith(CHIP_DUPLICATE_PREFIX)
      ? { ...m, key: `${key}:${target.subject}`, chip: target.name }
      : { ...m, key };
  };

  for (const target of targets) {
    const { goals } = goalsOf([target]);
    const start = goalCount;
    goalCount += goals.length;
    const alone = plan(goals, book, levels, withPrereqs, researchLevels);
    const individual = totals(alone.steps, buffs).materials.map((m) => bill(m, target));
    // Always round at the same boundary as the planner, never once per
    // target. Two fractional costs can otherwise disagree by a whole unit.
    const prefix = planned.steps.filter((s) => s.goal < goalCount);
    const added = prefix.filter((s) => s.goal >= start);
    if (target.kind === 'chip') {
      const own = totals(added, buffs);
      for (const m of own.materials) {
        const entry = bill(m, target);
        if (entry.chip !== undefined) duplicates.push(entry);
      }
    }
    const cumulative = totals(prefix, buffs);
    const duration = cumulative.buildSeconds + cumulative.researchSeconds;
    const unknown = added.some(
      ({ step }) => (step.kind === 'building' || step.kind === 'research') && step.seconds === null,
    );
    const seconds =
      unknown || !Number.isSafeInteger(duration) || duration < previousSeconds
        ? null
        : duration - previousSeconds;
    previousSeconds = duration;
    const shared = cumulative.materials
      .map((m) => bill(m, target))
      .filter((m) => m.chip === undefined);
    const combined = [...shared, ...duplicates];
    if (combined.some((m) => !Number.isSafeInteger(m.amount) || m.amount < 0)) return null;
    stages.push({ target, seconds, alone: complete(alone) ? individual : null, combined });
  }
  return stages;
}

export type Stock = (material: Bill) => number | null;
export function forecast(stages: readonly Stage[], have: Stock, income: Income) {
  function measure(materials: readonly Bill[]) {
    return materials.map((m) => {
      const raw = have(m);
      const owned = raw !== null && Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
      const rate = incomeAmount(income[m.key]);
      const missing = owned === null ? null : Math.max(0, m.amount - owned);
      const days = missing === 0 ? 0 : missing === null || !rate ? null : Math.ceil(missing / rate);
      return { ...m, owned, missing, rate, days };
    });
  }
  function milestone(materials: readonly Bill[]) {
    const rows = measure(materials);
    const days = rows.some((m) => m.days === null)
      ? null
      : rows.reduce((max, m) => Math.max(max, m.days ?? 0), 0);
    const limits = days === 0 ? [] : rows.filter((m) => m.days === days);
    return { days, limits };
  }
  const schedule = stages.map(({ target, seconds, alone, combined }) => ({
    seconds,
    key: targetKey(target.kind, target.subject),
    target,
    alone: alone === null ? null : milestone(alone).days,
    ...milestone(combined),
  }));
  const materials = measure(stages.at(-1)?.combined ?? []);
  const reserves = new Map<string, { owned: number; reserve: number }>();
  for (const m of materials) {
    if (m.type !== 'counter' && m.owned !== null) {
      reserves.set(m.key, { owned: m.owned, reserve: m.amount });
    }
  }
  return { schedule, materials, reserves };
}

// Conservative queue scenario. The full cost of a target must be in hand
// before any of its steps start. Income keeps accruing while it is built.
export function finishTimes(
  now: Date,
  schedule: readonly { days: number | null; seconds: number | null }[],
) {
  const today = zonedDayKey(now.toISOString(), SERVER_ZONE);
  const start = Date.parse(fromInputValue(`${today}T00:00`, SERVER_ZONE) ?? '');
  let free = now.getTime();
  return schedule.map(({ days, seconds }) => {
    if (days === null || seconds === null) free = Number.NaN;
    else free = Math.max(free, start + days * 86400000) + seconds * 1000;
    const finish = new Date(free);
    return Number.isFinite(finish.getTime())
      ? toInputValue(finish.toISOString(), SERVER_ZONE).replace('T', ' ')
      : null;
  });
}

export function readyDate(now: Date, days: number) {
  const instant = new Date(now.getTime() + days * 86400000);
  return Number.isFinite(instant.getTime())
    ? zonedDayKey(instant.toISOString(), SERVER_ZONE)
    : null;
}

// The labels shown by finishTimes have minute precision in the server zone.
export function finishDeltaMinutes(before?: string | null, after?: string | null) {
  if (!before || !after) return null;
  const start = fromInputValue(before.replace(' ', 'T'), SERVER_ZONE);
  const end = fromInputValue(after.replace(' ', 'T'), SERVER_ZONE);
  return start && end ? (Date.parse(end) - Date.parse(start)) / 60_000 : null;
}
