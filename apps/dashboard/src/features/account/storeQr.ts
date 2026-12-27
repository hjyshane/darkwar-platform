// The official store's own "scan to log in", used to link a member's Gift
// Center key without copying a link (0357).
//
// This is what the store page itself does (pay.darkwar-survival.com, bundle
// assets_v2026-12-2, read 2026-12-02):
//
//   POST getindex.php  {}              -> { token }
//   draw `token` as a QR; the game's own scanner (Settings > Scan) logs it in
//   GET  getuser.php?uuid=<token>      every 2 s, for at most 5 minutes:
//          code < 0   nobody has scanned yet
//          code 0     logged in: result.token is the game UID, result.uuid the key
//          otherwise  refused (the page shows the QR as expired)
//
// After the scan that token IS the `uuid` the Gift Center wants (0272). The store
// answers CORS `*`, so this runs in the member's browser and nothing new runs on
// our server: the key goes only to the store and then to save_my_gift_key.
//
// Parsing is pure, so it can be tested without the store; the two fetchers take
// `fetch` as an argument for the same reason.
//
// Vietnam has its own build of the game and its own store,
// store-vn.darkwar-survival.com (bundle assets_2026-12-3, read 2026-12-03): the
// same two calls on its own host, also CORS `*`. An account registered there
// scans that store's QR (0361).

/** Which web store an account belongs to. */
export type Store = 'global' | 'vn';

export const STORE_ORIGINS: Readonly<Record<Store, string>> = {
  global: 'https://pay.darkwar-survival.com/',
  vn: 'https://store-vn.darkwar-survival.com/',
};
export const STORE_ORIGIN = STORE_ORIGINS.global;
export const POLL_MS = 2_000;
/** The store page gives up on a QR after five minutes; so do we. */
export const QR_LIFETIME_MS = 300_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GAME_UID = /^[0-9]{10,19}$/;

export type QrPoll =
  | { state: 'waiting' }
  | { state: 'linked'; uid: number; key: string; name: string }
  /** The account scanned belongs to another of the stores: the store hands the
   * login over with a link into that store carrying a `uuid`, and that store's
   * own getuser.php logs it in (seen 2026-12-03 with a VN account scanning the
   * global QR). Carry on there with that token. */
  | { state: 'moved'; store: Store; token: string }
  /** The store said no: the QR expired or was refused. Show a new one. */
  | { state: 'refused'; code: number }
  /** An answer this code does not understand. Said, not guessed around. */
  | { state: 'unreadable'; problem: Unreadable };

/** Why an answer could not be used, in a form that is safe to show. A hand-off
 * link carries the login in its address, so of a link only the host is kept:
 * never its path, query or hash.
 *
 * All four used to be one message, "the store answered something this page
 * cannot read". An Australian account got that on 2026-12-10 and nothing on
 * this side could say which of them it was. */
export type Unreadable =
  /** Handed on to a site that is none of STORE_ORIGINS: most likely a regional
   * store this page has not been taught yet, as VN once was (0361). */
  | { why: 'other-store'; host: string }
  /** Handed on to one of our own stores, but in a way this page cannot follow:
   * no token in the link, or back to the store already being asked. */
  | { why: 'not-followed'; host: string }
  /** Not an object, no code, or a link that is not a link. */
  | { why: 'answer' }
  /** Logged in, but without a game UID or a key this page can use. */
  | { why: 'login' };

/** The longest host shown back to the member; a real one is far shorter. */
const HOST_SHOWN = 100;

function parseLink(link: string): URL | null {
  try {
    const url = new URL(link);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/** Which of our stores an address is on, if any. */
function storeAt(url: URL): Store | undefined {
  return (Object.keys(STORE_ORIGINS) as Store[]).find(
    (name) => STORE_ORIGINS[name] === `${url.origin}/`,
  );
}

/** The host of one of our stores, to name it in a message. */
export function storeHost(store: Store): string {
  return new URL(STORE_ORIGINS[store]).host;
}

/** The store and token a hand-off link points at, or null when it is not a link
 * into one of the stores we know, or carries no `uuid`. The stores read it from
 * the query or from the hash route's query; both are accepted. */
export function readStoreHandOff(link: string): { store: Store; token: string } | null {
  const url = parseLink(link);
  const store = url === null ? undefined : storeAt(url);
  if (url === null || store === undefined) {
    return null;
  }
  const fromHash = url.hash.split('uuid=')[1]?.split('&')[0];
  const token = (url.searchParams.get('uuid') ?? fromHash ?? '').trim();
  return UUID.test(token) ? { store, token: token.toLowerCase() } : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The body as JSON, tolerating whitespace around it; null when it is not. */
export function parseBody(text: string): unknown {
  try {
    return JSON.parse(text.trim());
  } catch {
    return null;
  }
}

/** The login token from getindex.php, or null when the answer has none. It has
 * to be a UUID: it becomes the key, and the key column is a uuid. */
export function readQrToken(body: unknown): string | null {
  if (!isRecord(body) || typeof body.token !== 'string') {
    return null;
  }
  const token = body.token.trim();
  return UUID.test(token) ? token.toLowerCase() : null;
}

function readCode(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === 'string' && /^-?[0-9]{1,9}$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function unreadable(problem: Unreadable): QrPoll {
  return { state: 'unreadable', problem };
}

/** A hand-off this page cannot follow, saying only where it pointed. */
function unfollowed(link: string): QrPoll {
  const url = parseLink(link);
  if (url === null) {
    return unreadable({ why: 'answer' });
  }
  const host = url.host.slice(0, HOST_SHOWN);
  return unreadable(
    storeAt(url) === undefined ? { why: 'other-store', host } : { why: 'not-followed', host },
  );
}

/** One getuser.php answer for the QR showing `token`. */
export function readQrPoll(body: unknown, token: string): QrPoll {
  if (!isRecord(body)) {
    return unreadable({ why: 'answer' });
  }
  // The store page follows a `url` before it looks at anything else (bundle
  // assets_2026-12-9 still does: `if (t?.url) location.replace(t.url)`).
  if (typeof body.url === 'string' && body.url.trim() !== '') {
    const link = body.url.trim();
    const handOff = readStoreHandOff(link);
    return handOff === null ? unfollowed(link) : { state: 'moved', ...handOff };
  }
  const code = readCode(body.code);
  if (code === null) {
    return unreadable({ why: 'answer' });
  }
  if (code < 0) {
    return { state: 'waiting' };
  }
  if (code > 0) {
    return { state: 'refused', code };
  }
  const result = body.result;
  if (!isRecord(result)) {
    return unreadable({ why: 'login' });
  }
  // The store keeps the game UID in `token` (its user store: uid = result.token).
  const uid = String(result.token ?? '').trim();
  if (!GAME_UID.test(uid) || !Number.isSafeInteger(Number(uid))) {
    return unreadable({ why: 'login' });
  }
  const key =
    typeof result.uuid === 'string' && result.uuid.trim() !== '' ? result.uuid.trim() : token;
  if (!UUID.test(key)) {
    return unreadable({ why: 'login' });
  }
  const name = typeof result.name === 'string' ? result.name : '';
  return { state: 'linked', uid: Number(uid), key: key.toLowerCase(), name };
}

// ON A PHONE there is no second screen to scan. The store page then opens the
// game itself: darkwarapp://login?token=<token>&url=<page to come back to>
// (global bundle assets_v2026-12-2; the VN one does the same). The game logs the
// token in and opens the page again, which picks the same token back up from
// its address and keeps asking the store. Not yet tried on a phone here.

/** The link that opens the game and logs `token` in, then returns to `back`. */
export function gameLoginLink(token: string, back: string): string {
  return `darkwarapp://login?token=${encodeURIComponent(token)}&url=${encodeURIComponent(back)}`;
}

const RESUME_KEYS = ['qr', 'qrstore', 'qrfor'] as const;

function hashParts(href: string): { url: URL; path: string; params: URLSearchParams } | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const [path = '', query = ''] = url.hash.slice(1).split('?');
  return { url, path, params: new URLSearchParams(query) };
}

function withHashParams(url: URL, path: string, params: URLSearchParams): string {
  const query = params.toString();
  url.hash = query === '' ? path : `${path}?${query}`;
  return url.toString();
}

/** This page's address with the token being waited for, so the page the game
 * opens again can carry on with it. `purpose` names the QR that was waiting, on a
 * page with more than one (0458). */
export function withResume(href: string, token: string, store: Store, purpose?: string): string {
  const parts = hashParts(href);
  if (parts === null) return href;
  parts.params.set('qr', token);
  parts.params.set('qrstore', store);
  if (purpose !== undefined) parts.params.set('qrfor', purpose);
  return withHashParams(parts.url, parts.path, parts.params);
}

/** The token an address asks this page to carry on with, if any. */
export function readResume(href: string): { token: string; store: Store; purpose?: string } | null {
  const parts = hashParts(href);
  const token = parts?.params.get('qr')?.trim() ?? '';
  if (!UUID.test(token)) return null;
  const store = parts?.params.get('qrstore') === 'vn' ? 'vn' : 'global';
  const purpose = parts?.params.get('qrfor') ?? undefined;
  return { token: token.toLowerCase(), store, ...(purpose !== undefined && { purpose }) };
}

/** The address without the carry-on token: once picked up, a reload must not
 * pick it up again. */
export function withoutResume(href: string): string {
  const parts = hashParts(href);
  if (parts === null) return href;
  for (const key of RESUME_KEYS) parts.params.delete(key);
  return withHashParams(parts.url, parts.path, parts.params);
}

/** Ask the store for a fresh login QR. */
export async function requestQrToken(
  fetcher: typeof fetch = fetch,
  store: Store = 'global',
): Promise<string> {
  const response = await fetcher(`${STORE_ORIGINS[store]}getindex.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) {
    throw new Error(`the store answered HTTP ${response.status}`);
  }
  const token = readQrToken(parseBody(await response.text()));
  if (token === null) {
    throw new Error('the store did not send a login code');
  }
  return token;
}

/** Ask one store once who `token` logged in. Null when it did not answer. */
export async function askStore(
  token: string,
  fetcher: typeof fetch,
  store: Store,
  signal?: AbortSignal,
): Promise<QrPoll | null> {
  const response = await fetcher(
    `${STORE_ORIGINS[store]}getuser.php?uuid=${encodeURIComponent(token)}`,
    { method: 'GET', ...(signal ? { signal } : {}) },
  );
  return response.ok ? readQrPoll(parseBody(await response.text()), token) : null;
}

/** Has anyone scanned the QR for `token` yet? */
export async function pollQrLogin(
  token: string,
  fetcher: typeof fetch = fetch,
  store: Store = 'global',
): Promise<QrPoll> {
  // No answer is a hiccup, not a verdict: the store page keeps polling through
  // these too.
  return (await askStore(token, fetcher, store)) ?? { state: 'waiting' };
}
