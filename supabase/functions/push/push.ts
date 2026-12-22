// What the push function does, with the database and the network passed in.
import { type Device, type VapidKeys, makeVapidKeys, sendPush } from './webpush.ts';

/** Who the push services may contact about our pushes (RFC 8292 `sub`). */
export const CONTACT = 'https://cbfw.us';
const BATCH = 100;
const ROUNDS = 4;

export interface Deps {
  fetch: typeof fetch;
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  /** This function's own public address, for the database's cron. */
  url: string;
}

interface Delivery extends Device {
  message_id: number;
  subscription_id: string;
  payload: Record<string, unknown>;
  ttl: number;
}

interface Result {
  message_id: number;
  subscription_id: string;
  status: number;
  error: string | null;
}

async function call<T>(deps: Deps, fn: string, args: Record<string, unknown>): Promise<T[]> {
  const { data, error } = await deps.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return (data ?? []) as T[];
}

interface StoredKeys {
  vapid_public: string;
  vapid_private: JsonWebKey;
}

/** The signing key: what the database holds, else one made now and left there.
 * The database keeps the first of two made at once, so its answer is used. */
export async function readKeys(deps: Deps): Promise<VapidKeys> {
  let [stored] = await call<StoredKeys>(deps, 'push_setup', {});
  if (!stored) {
    const made = await makeVapidKeys();
    [stored] = await call<StoredKeys>(deps, 'push_setup', {
      p_public: made.publicKey,
      p_private: made.privateKey,
      p_url: deps.url,
    });
  }
  if (!stored) throw new Error('the database kept no signing key');
  return { publicKey: stored.vapid_public, privateKey: stored.vapid_private };
}

async function deliver(deps: Deps, keys: VapidKeys, row: Delivery): Promise<Result> {
  const { message_id, subscription_id } = row;
  try {
    const answer = await sendPush(
      deps.fetch,
      row,
      { text: JSON.stringify(row.payload), ttl: row.ttl },
      keys,
      CONTACT,
    );
    const text = answer.ok ? '' : (await answer.text().catch(() => '')).trim().slice(0, 200);
    return {
      message_id,
      subscription_id,
      status: answer.status,
      error: answer.ok ? null : `HTTP ${answer.status} ${text}`.trim(),
    };
  } catch (e) {
    return {
      message_id,
      subscription_id,
      status: 0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Send what waits. A wrong secret claims nothing, so it does nothing. */
export async function send(secret: string, deps: Deps): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  let keys: VapidKeys | null = null;
  for (let round = 0; round < ROUNDS; round++) {
    const rows = await call<Delivery>(deps, 'push_claim', { p_secret: secret, p_limit: BATCH });
    if (rows.length === 0) break;
    keys ??= await readKeys(deps);
    const signing = keys;
    const results = await Promise.all(rows.map((row) => deliver(deps, signing, row)));
    await call(deps, 'push_settle', { p_results: results });
    const ok = results.filter((r) => r.status >= 200 && r.status < 300).length;
    sent += ok;
    failed += results.length - ok;
    if (rows.length < BATCH) break;
  }
  return { sent, failed };
}
