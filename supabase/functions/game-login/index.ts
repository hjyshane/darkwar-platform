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
//   POST { action: 'password', uid, password }        -> session | refused | busy (0461)
//   POST { action: 'email_start', email }, signed in  -> code_sent | bad_email | busy | ...
//   POST { action: 'email_confirm', code }, signed in -> email_set | wrong_code | ...
//
// The browser trades `tokenHash` for a session with auth.verifyOtp. Accounts made
// here have a placeholder address (game-<uid>-<random>@game.cbfw.us, or the optional
// GAME_LOGIN_EMAIL_DOMAIN) that is never written to: they sign in with the game,
// or with the game UID and a password, until their owner adds an address
// (account.ts). Auth checks only its format (login.ts).
//
// Adding an address needs the secret RESEND_API_KEY (the mail provider Auth uses,
// docs/runbooks/going-public.md 4-1; a sending-only key is enough). Without it that
// one thing is unavailable.
//
// Deploy (owner's step, after `supabase db push` has applied 0461):
//   supabase functions deploy game-login
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  type AccountDeps,
  type Caller,
  confirmEmail,
  passwordSignIn,
  randomCode,
  startEmail,
} from './account.ts';
import {
  DEFAULT_EMAIL_DOMAIN,
  type Deps,
  placeholderDomain,
  placeholderEmail,
  placeholderKind,
  poll,
  start,
} from './login.ts';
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
  return sha256(`${day}|${address}|${key}`);
}

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Mail through Resend, or null when no key is set. */
function mailer(): AccountDeps['sendMail'] {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return null;
  const from = Deno.env.get('GAME_LOGIN_MAIL_FROM') || 'CBFW <noreply@cbfw.us>';
  return async (to, subject, text) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      // For the function's log only: the status says which of our settings is wrong.
      console.error(`adding an address: the mail service answered HTTP ${response.status}`);
      throw new Error('mail not sent');
    }
  };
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
  const domains = [DEFAULT_EMAIL_DOMAIN, placeholderDomain(domain)];
  const newPlaceholder = (uid: number) =>
    placeholderEmail(uid, crypto.randomUUID().replaceAll('-', ''), domain);

  const deps: Deps = {
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }),
    rpc: async (fn, args) => {
      const { data, error } = await admin.rpc(fn, args);
      return { data, error: error ? { message: error.message, code: error.code } : null };
    },
    createUser: async ({ uid, name, store }) => {
      const email = newPlaceholder(uid);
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
      const email = data.user?.email ?? null;
      const uid = data.user?.app_metadata?.game_uid;
      if (
        email === null ||
        data.user?.app_metadata?.made_by_game !== true ||
        typeof uid !== 'string' ||
        placeholderKind(email, uid, domains) !== 'plain'
      ) {
        return email;
      }
      // Made before placeholders had a random part: give it one now.
      const renamed = newPlaceholder(Number(uid));
      const changed = await admin.auth.admin.updateUserById(id, {
        email: renamed,
        email_confirm: true,
      });
      if (changed.error) throw new Error(changed.error.message);
      return renamed;
    },
    signInToken: async (email) => {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      if (error) throw new Error(error.message);
      const hash = data.properties?.hashed_token;
      if (!hash) throw new Error('no sign-in was issued');
      return hash;
    },
  };

  const accountDeps: AccountDeps = {
    rpc: deps.rpc,
    userEmail: deps.userEmail,
    passwordSession: async (email, password) => {
      // A client of its own: signing in on `admin` would turn it into that user.
      const visitor = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await visitor.auth.signInWithPassword({ email, password });
      if (error || !data.session) return null;
      return {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      };
    },
    sendMail: mailer(),
    setEmail: async (id, email) => {
      const { error } = await admin.auth.admin.updateUserById(id, { email, email_confirm: true });
      if (!error) return 'set';
      if (error.code === 'email_exists') return 'taken';
      throw new Error(error.message);
    },
    hash: (text) => sha256(`${text}|${key}`),
    newCode: () => randomCode(() => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  };

  /** Whose session this is, asked of Auth: the gateway checks no JWT here. The
   * account is never taken from the body. */
  const signedIn = async (): Promise<Caller | null> => {
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data, error } = await admin.auth.getUser(jwt);
    if (error || !data.user) return null;
    const uid = data.user.app_metadata?.game_uid;
    return {
      id: data.user.id,
      email: data.user.email ?? null,
      madeByGame: data.user.app_metadata?.made_by_game === true,
      gameUid: typeof uid === 'string' ? uid : null,
    };
  };

  const body = await req.json().catch(() => null);
  if (body?.action === 'start') {
    const store = isStore(body.store) ? body.store : 'global';
    return json(200, await start(store, deps, await callerHash(req, key)));
  }
  if (body?.action === 'poll' && isUuid(body.token)) {
    return json(200, await poll(body.token.toLowerCase(), deps));
  }
  if ((body?.action === 'add' || body?.action === 'verify') && isUuid(body.token)) {
    const caller = await signedIn();
    if (caller === null) return json(200, { state: 'failed', problem: 'sign in first' });
    return json(200, await poll(body.token.toLowerCase(), deps, caller.id, body.action));
  }
  if (body?.action === 'password') {
    const source = await callerHash(req, key);
    return json(200, await passwordSignIn(body.uid, body.password, source, accountDeps));
  }
  if (body?.action === 'email_start' || body?.action === 'email_confirm') {
    const caller = await signedIn();
    if (caller === null) return json(200, { state: 'unavailable' });
    return json(
      200,
      body.action === 'email_start'
        ? await startEmail(caller, body.email, domains, accountDeps)
        : await confirmEmail(caller, body.code, domains, accountDeps),
    );
  }
  return json(400, { state: 'failed', problem: 'not something this function does' });
});
