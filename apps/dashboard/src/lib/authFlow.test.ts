// @vitest-environment jsdom
import { createClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withoutUnspentCode } from './authReturn';
import { browserStores, chooseStaySignedIn, createAuthStorage } from './authStorage';

/** The real supabase-js over our storage, as lib/supabase.ts makes it, with a
 * server that trades any code for a session. */
function client() {
  const sent: { url: string; body: Record<string, string> }[] = [];
  const answer = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
    const session = {
      access_token: 'a.b.c',
      refresh_token: 'r',
      token_type: 'bearer',
      expires_in: 3600,
      user: { id: 'u1', email: 'm@test.invalid' },
    };
    return new Response(JSON.stringify(session), {
      headers: { 'content-type': 'application/json' },
    });
  });
  const made = createClient('https://abcdefgh.supabase.co', 'key', {
    auth: {
      storage: createAuthStorage(browserStores),
      detectSessionInUrl: true,
      autoRefreshToken: false,
      flowType: 'pkce',
    },
    global: { fetch: answer as typeof fetch },
  });
  return { auth: made.auth, sent };
}

async function askGoogle() {
  const { data } = await client().auth.signInWithOAuth({
    provider: 'google',
    options: { skipBrowserRedirect: true },
  });
  return new URL(data.url ?? '');
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('coming back from a sign-in', () => {
  it('trades the code with the secret this browser kept, also in a new tab', async () => {
    chooseStaySignedIn(browserStores(), false);
    const asked = await askGoogle();
    expect(asked.searchParams.get('code_challenge')).toBeTruthy();
    sessionStorage.clear(); // a new tab has none of the first one's

    window.history.replaceState(null, '', '/?code=one-time');
    const { auth, sent } = client();
    expect((await auth.getSession()).data.session?.user.id).toBe('u1');
    expect(sent[0]?.url).toContain('grant_type=pkce');
    expect(sent[0]?.body.auth_code).toBe('one-time');
    expect(sent[0]?.body.code_verifier).toBeTruthy();
    expect(withoutUnspentCode(window.location.href)).toBeNull();
  });

  it('leaves a code asked for in another browser on the address, signed out', async () => {
    window.history.replaceState(null, '', '/?code=one-time');
    const { auth, sent } = client();
    expect((await auth.getSession()).data.session).toBeNull();
    expect(sent).toEqual([]);
    expect(withoutUnspentCode(window.location.href)).not.toBeNull();
  });

  it('does not take a session from the address', async () => {
    window.history.replaceState(
      null,
      '',
      '/#access_token=a.b.c&refresh_token=r&expires_in=3600&token_type=bearer',
    );
    expect((await client().auth.getSession()).data.session).toBeNull();
  });
});
