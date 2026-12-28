// A power as people type it: "2.83G", "788M", "1,446,700,000", "2,83 G".

const UNIT: Record<string, number> = { K: 1e3, M: 1e6, G: 1e9, B: 1e9, T: 1e12 };

/** Beyond any power in the game; a slip of the finger is not worth storing. */
export const MAX_POWER = 1e15;

/** The number a box holds, or null when it is empty or not one. */
export function readPower(text: string): number | null {
  const match = /^([\d.,]+)([KMGBT])?$/i.exec(text.replace(/[\s_]/g, ''));
  if (match === null) return null;
  let digits = match[1] as string;
  const unit = (match[2] ?? '').toUpperCase();
  // "2,830G" is 2.83G written with a decimal comma: nobody has thousands of G.
  // "1,200M" stays twelve hundred.
  if (/^[GBT]$/.test(unit) && /^\d+,\d+$/.test(digits)) digits = digits.replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(digits)) digits = digits.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3}){2,}$/.test(digits)) digits = digits.replace(/\./g, '');
  else digits = digits.replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(digits)) return null;
  const value = Math.round(Number(digits) * (UNIT[unit] ?? 1));
  return Number.isFinite(value) && value <= MAX_POWER ? value : null;
}

/** The shortest way to write a power that reads back as the same number. */
export function writePower(value: number | null): string {
  if (value === null) return '';
  for (const [unit, size] of [
    ['T', 1e12],
    ['G', 1e9],
    ['M', 1e6],
    ['K', 1e3],
  ] as const) {
    if (value >= size) {
      const short = `${Number((value / size).toFixed(4))}${unit}`;
      if (readPower(short) === value) return short;
    }
  }
  return String(value);
}
