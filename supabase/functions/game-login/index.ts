// Edge Function: sign in, or make an account, by scanning the store's login QR
// with the game (0365). Called signed out, so the gateway's JWT check is off for
// it (supabase/config.toml); what it can do is bounded by the database: only a
// ticket it got from the store minutes ago signs anyone in, once.
//
//   POST { action: 'start', store: 'global' | 'vn' }  -> { state: 'started', token, store }
//   POST { action: 'poll', token }                    -> waiting | moved | expired | taken
//                                                       | signed_in { tokenHash } | failed
//   POST { action: 'add', token }, signed in          -> as poll, but the character joins
//                                                       the caller's account (0458):
//                                                       added { name } | not_added { why }
//
// The browser trades `tokenHash` for a session with auth.verifyOtp. Accounts made
// here have a placeholder address (game-<uid>@game.cbfw.us, or the optional
// GAME_LOGIN_EMAIL_DOMAIN) that is never written to: no mail is sent for them,
// and they sign in with the game. Auth checks only its format (login.ts).
//
// Deploy (owner's step, after `supabase db push` has applied 0458):
//   supabase functions deploy game-login
import { createClient } from 'npm:@supabase/supabase-js@2';
import { type Deps, placeholderEmail, poll, start } from './login.ts';
import { isStore, isUuid } from './store.ts';

// x-alliance-id: the dashboard's fetch adds it to every request once an alliance
// is chosen (activeAlliance.ts) - on ace-ascension.us, or one remembered from an
// earlier visit. Leave it out and the preflight fails before the POST is sent.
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

/** Who is asking, as a hash that means nothing outside this project and changes every
 * day. Only the address the platform's own proxy wrote: a caller can put anything in
 * x-forwarded-for. */
async function callerHash(req: Request, key: string): Promise<string | null> {
  const address = req.headers.get('cf-connecting-ip');
  if (!address) return null;
  const day = new Date().toISOString().slice(0, 10);
  const bytes = new TextEncoder().encode(`${day}|${address}|${key}`);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { state: 'failed', problem: 'POST only' });

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const key = serviceKey();
  if (url === '' || key === '') {
    return json(503, { state: 'failed', problem: 'game sign-in is not set up on the server' });
  }
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const domain = Deno.env.get('GAME_LOGIN_EMAIL_DOMAIN');

  const deps: Deps = {
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }),
    rpc: async (fn, args) => {
      const { data, error } = await admin.rpc(fn, args);
      return { data, error: error ? { message: error.message, code: error.code } : null };
    },
    createUser: async ({ uid, name, store }) => {
      const email = placeholderEmail(uid, domain);
      const { data, error } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        // app_metadata only the service role can write: the dashboard reads
        // made_by_game to leave out the email and password forms.
        app_metadata: { game_uid: String(uid), game_store: store, made_by_game: true },
        user_metadata: { name },
      });
      if (error || !data.user) throw new Error(error?.message ?? 'no account was made');
      return { id: data.user.id, email };
    },
    deleteUser: async (id) => {
      await admin.auth.admin.deleteUser(id);
    },
    userEmail: async (id) => {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error) throw new Error(error.message);
      return data.user?.email ?? null;
    },
    signInToken: async (email) => {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      if (error) throw new Error(error.message);
      const hash = data.properties?.hashed_token;
      if (!hash) throw new Error('no sign-in was issued');
      return hash;
    },
  };

  const body = await req.json().catch(() => null);
  if (body?.action === 'start') {
    const store = isStore(body.store) ? body.store : 'global';
    return json(200, await start(store, deps, await callerHash(req, key)));
  }
  if (body?.action === 'poll' && isUuid(body.token)) {
    return json(200, await poll(body.token.toLowerCase(), deps));
  }
  if (body?.action === 'add' && isUuid(body.token)) {
    // The gateway checks no JWT here, so Auth is asked whose session this is. The
    // account is never taken from the body.
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data, error } = await admin.auth.getUser(jwt);
    if (error || !data.user) {
      return json(200, { state: 'failed', problem: 'sign in first' });
    }
    return json(200, await poll(body.token.toLowerCase(), deps, data.user.id));
  }
  return json(400, { state: 'failed', problem: 'ask to start, to poll or to add' });
});
