import { getActiveAlliance, setActiveAlliance } from './activeAlliance';

/** An address that says which alliance it is a page of: `?alliance=<id>`, put
 * there by what is pushed (0419, `internal.page_of`). Somebody in two alliances
 * may have the other one open, and its posts are hidden from there. */
export function splitAlliance(hash: string): { hash: string; alliance: string | null } {
  const at = hash.indexOf('?');
  if (at < 0) return { hash, alliance: null };
  const params = hash.slice(at + 1).split('&');
  const named = params.find((p) => /^alliance=[0-9a-f-]{36}$/.test(p));
  if (named === undefined) return { hash, alliance: null };
  const rest = params.filter((p) => p !== named).join('&');
  return {
    hash: hash.slice(0, at) + (rest === '' ? '' : `?${rest}`),
    alliance: named.slice('alliance='.length),
  };
}

/** Switch to the alliance an address names, and drop it from the address. It
 * only chooses: the database ignores one the reader is not in, and
 * useActiveAlliance then falls back to one they are. */
function adopt(onSwitch: () => void): void {
  const { hash, alliance } = splitAlliance(window.location.hash);
  if (alliance === null) return;
  window.history.replaceState(null, '', hash);
  if (alliance === getActiveAlliance()) return;
  setActiveAlliance(alliance);
  onSwitch();
}

/** Call once, before the first render: its listener has to run ahead of the
 * router's, so that no screen reads the address or fetches before the switch. */
export function followAllianceLinks(onSwitch: () => void): void {
  adopt(onSwitch);
  window.addEventListener('hashchange', () => adopt(onSwitch));
}
