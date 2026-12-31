/** Whole item counts, including pasted thousands and the game's K/M/G/T suffixes (B also means billion).
 * Commas are thousands separators, never decimal separators. */
export function readAmount(text: string): number | null {
  const compact = text.trim().replace(/[\s_]/g, '');
  if (compact.length > 64) return null;
  const match = /^(\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)([kKmMbBgGtT]?)$/.exec(compact);
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  const exponent =
    unit === 'k' ? 3 : unit === 'm' ? 6 : unit === 'b' || unit === 'g' ? 9 : unit === 't' ? 12 : 0;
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
