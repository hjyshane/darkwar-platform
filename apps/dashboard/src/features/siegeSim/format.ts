// Number formats the siege simulator's views share.

export function points(value: number | null | undefined): string {
  return value == null ? '—' : Math.round(value).toLocaleString();
}

/** CP in G, as the game shows a squad's. */
export function cp(value: number | null | undefined): string {
  return value == null ? '—' : `${value.toFixed(2)}G`;
}

export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
