// The store's QR login, as the game-login function asks it (0365).
//
// The same two calls the store page makes, and the dashboard's own twin for the
// Gift Center key (apps/dashboard/src/features/account/storeQr.ts, which has the
// history of what was read where). Kept apart because an Edge Function is
// deployed on its own: nothing outside supabase/functions goes with it.
//
//   POST getindex.php  {}            -> { token }
//   GET  getuser.php?uuid=<token>    code < 0 waiting; 0 logged in (result.token
//                                    is the game UID, result.uuid the key,
//                                    result.belongSid the server it is on);
//                                    > 0 refused; `url` = handed to the other store

export type Store = 'global' | 'vn';

export const STORE_ORIGINS: Readonly<Record<Store, string>> = {
  global: 'https://pay.darkwar-survival.com/',
  vn: 'https://store-vn.darkwar-survival.com/',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GAME_UID = /^[0-9]{10,19}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function isStore(value: unknown): value is Store {
  return value === 'global' || value === 'vn';
}

export type StorePoll =
  | { state: 'waiting' }
  /** `server` is null when the answer does not name one that can be read. */
  | { state: 'linked'; uid: number; key: string; name: string; server: number | null }
  | { state: 'moved'; store: Store; token: string }
  | { state: 'refused'; code: number }
  | { state: 'unreadable' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseBody(text: string): unknown {
  try {
    return JSON.parse(text.trim());
  } catch {
    return null;
  }
}

/** The login token from getindex.php, or null. */
export function readQrToken(body: unknown): string | null {
  if (!isRecord(body) || typeof body.token !== 'string') return null;
  const token = body.token.trim();
  return UUID.test(token) ? token.toLowerCase() : null;
}

/** The store and token a hand-off link points at, or null. */
export function readStoreHandOff(link: string): { store: Store; token: string } | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const store = (Object.keys(STORE_ORIGINS) as Store[]).find(
    (name) => STORE_ORIGINS[name] === `${url.origin}/`,
  );
  if (store === undefined) return null;
  const fromHash = url.hash.split('uuid=')[1]?.split('&')[0];
  const token = (url.searchParams.get('uuid') ?? fromHash ?? '').trim();
  return UUID.test(token) ? { store, token: token.toLowerCase() } : null;
}

function readCode(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?[0-9]{1,9}$/.test(value.trim())) return Number(value.trim());
  return null;
}

/** The server number in an answer: whole and positive, or null (0461). */
function readServer(value: unknown): number | null {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  return /^[1-9][0-9]{0,5}$/.test(text) ? Number(text) : null;
}

/** One getuser.php answer about `token`. */
export function readQrPoll(body: unknown, token: string): StorePoll {
  if (!isRecord(body)) return { state: 'unreadable' };
  if (typeof body.url === 'string' && body.url.trim() !== '') {
    const handOff = readStoreHandOff(body.url.trim());
    return handOff === null ? { state: 'unreadable' } : { state: 'moved', ...handOff };
  }
  const code = readCode(body.code);
  if (code === null) return { state: 'unreadable' };
  if (code < 0) return { state: 'waiting' };
  if (code > 0) return { state: 'refused', code };
  const result = body.result;
  if (!isRecord(result)) return { state: 'unreadable' };
  const uid = String(result.token ?? '').trim();
  if (!GAME_UID.test(uid) || !Number.isSafeInteger(Number(uid))) return { state: 'unreadable' };
  const key =
    typeof result.uuid === 'string' && result.uuid.trim() !== '' ? result.uuid.trim() : token;
  if (!UUID.test(key)) return { state: 'unreadable' };
  const name = typeof result.name === 'string' ? result.name.trim().slice(0, 40) : '';
  return {
    state: 'linked',
    uid: Number(uid),
    key: key.toLowerCase(),
    name,
    server: readServer(result.belongSid),
  };
}

// The store has answered the dashboard with a browser's headers; same here.
const HEADERS = { 'User-Agent': 'Mozilla/5.0' };

export async function requestQrToken(fetcher: typeof fetch, store: Store): Promise<string> {
  const response = await fetcher(`${STORE_ORIGINS[store]}getindex.php`, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) throw new Error(`the store answered HTTP ${response.status}`);
  const token = readQrToken(parseBody(await response.text()));
  if (token === null) throw new Error('the store did not send a login code');
  return token;
}

export async function pollQrLogin(
  fetcher: typeof fetch,
  store: Store,
  token: string,
): Promise<StorePoll> {
  const response = await fetcher(
    `${STORE_ORIGINS[store]}getuser.php?uuid=${encodeURIComponent(token)}`,
    { method: 'GET', headers: HEADERS },
  );
  // A hiccup, not a verdict: the store page keeps polling through these too.
  if (!response.ok) return { state: 'waiting' };
  return readQrPoll(parseBody(await response.text()), token);
}
