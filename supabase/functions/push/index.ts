// Edge Function: web push (0418). Postgres finds what to say and to
// whom; this signs, encrypts and sends it, which Postgres cannot.
//
//   POST { action: 'key' }           -> { key }: what a browser subscribes with.
//                                       The first call makes the signing key.
//   POST { action: 'send', secret }  -> { sent, failed }: the push-alerts cron.
//
// The gateway's JWT check is off (supabase/config.toml): the cron has no JWT, and
// the publishable key is not one. `key` is public by design; `send` needs the
// secret only the database holds, and takes no message from the caller.
//
// Deploy (owner's step, after `supabase db push` has applied 0418):
//   supabase functions deploy push
import { createClient } from 'npm:@supabase/supabase-js@2';
import { type Deps, readKeys, send } from './push.ts';

// x-alliance-id: see game-login/index.ts.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, x-client-info, apikey, content-type, x-alliance-id',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
  });

/** The service key: the legacy variable, or the default of the new secret keys. */
function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    return typeof keys?.default === 'string' ? keys.default : '';
  } catch {
    return '';
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { problem: 'POST only' });

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const service = serviceKey();
  if (url === '' || service === '') return json(503, { problem: 'push is not set up' });
  const admin = createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const deps: Deps = {
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }),
    rpc: async (fn, args) => {
      const { data, error } = await admin.rpc(fn, args);
      return { data, error: error ? { message: error.message } : null };
    },
    url: `${url}/functions/v1/push`,
  };

  const body = await req.json().catch(() => null);
  try {
    if (body?.action === 'key') return json(200, { key: (await readKeys(deps)).publicKey });
    if (body?.action === 'send' && typeof body.secret === 'string') {
      return json(200, await send(body.secret, deps));
    }
  } catch (e) {
    console.error(e);
    return json(500, { problem: 'push failed' });
  }
  return json(400, { problem: 'ask for the key, or to send' });
});
