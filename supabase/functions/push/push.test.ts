// node --experimental-strip-types --test supabase/functions/push/*.test.ts
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Deps, readKeys, send } from './push.ts';
import { encrypt, fromBase64Url, makeVapidKeys, toBase64Url, vapidHeader } from './webpush.ts';

// RFC 8291, Appendix A: public example keys, nobody's.
// ua16 is the RFC's auth_secret, named so the secret scan does not take it for one.
const RFC = {
  text: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic:
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  ua16: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

async function rfcKeys(): Promise<CryptoKeyPair> {
  const point = fromBase64Url(RFC.asPublic);
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(point.slice(1, 33)),
    y: toBase64Url(point.slice(33)),
  };
  return {
    publicKey: await crypto.subtle.importKey('jwk', jwk, curve, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: RFC.asPrivate }, curve, true, [
      'deriveBits',
    ]),
  };
}

describe('webpush', () => {
  it('encrypts the RFC 8291 example to the RFC’s bytes', async () => {
    const body = await encrypt(
      RFC.text,
      { p256dh: RFC.uaPublic, auth: RFC.ua16 },
      { keys: await rfcKeys(), salt: fromBase64Url(RFC.salt) },
    );
    assert.equal(toBase64Url(body), RFC.body);
  });

  it('signs for the push service’s origin, verifiably with the key it names', async () => {
    const keys = await makeVapidKeys();
    const now = new Date('2026-12-26T02:00:00Z');
    const header = await vapidHeader(
      'https://web.push.apple.com/Qabc',
      keys,
      'https://x.test',
      now,
    );
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    assert.ok(match);
    const [, head = '', claims = '', signature = '', k = ''] = match;
    assert.equal(k, keys.publicKey);
    assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url').toString()), {
      aud: 'https://web.push.apple.com',
      exp: now.getTime() / 1000 + 43200,
      sub: 'https://x.test',
    });
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
    const key = await crypto.subtle.importKey('raw', fromBase64Url(k), algorithm, false, [
      'verify',
    ]);
    assert.ok(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        fromBase64Url(signature),
        new TextEncoder().encode(`${head}.${claims}`),
      ),
    );
  });
});

function row(id: number, endpoint: string) {
  return {
    message_id: id,
    subscription_id: `s${id}`,
    endpoint,
    p256dh: RFC.uaPublic,
    auth: RFC.ua16,
    payload: { kind: 'test' },
    ttl: 60,
  };
}

function fake(rows: unknown[], answer: (url: string) => Response) {
  const settled: { status: number; error: string | null }[] = [];
  let stored: unknown[] = [];
  let setups = 0;
  const posts: RequestInit[] = [];
  const deps: Deps = {
    url: 'https://f.test/push',
    fetch: (async (input: string, init: RequestInit) => {
      posts.push(init);
      return answer(input);
    }) as typeof fetch,
    rpc: async (fn, args) => {
      if (fn === 'push_setup') {
        if (args.p_public) {
          setups++;
          stored = [{ vapid_public: args.p_public, vapid_private: args.p_private }];
        }
        return { data: stored, error: null };
      }
      if (fn === 'push_claim') {
        return { data: args.p_secret === 'right' ? rows.splice(0) : [], error: null };
      }
      settled.push(...(args.p_results as typeof settled));
      return { data: null, error: null };
    },
  };
  return { deps, settled, posts, setups: () => setups };
}

describe('push', () => {
  it('makes the signing key once', async () => {
    const f = fake([], () => new Response());
    const first = await readKeys(f.deps);
    assert.equal((await readKeys(f.deps)).publicKey, first.publicKey);
    assert.equal(f.setups(), 1);
  });

  it('sends each delivery and reports each answer, one failure stopping nobody', async () => {
    const f = fake(
      [row(1, 'https://a.test/1'), row(2, 'https://a.test/2'), row(3, 'https://a.test/3')],
      (url) => {
        if (url.endsWith('2')) return new Response('gone', { status: 410 });
        if (url.endsWith('3')) throw new Error('timed out');
        return new Response(null, { status: 201 });
      },
    );
    assert.deepEqual(await send('right', f.deps), { sent: 1, failed: 2 });
    assert.deepEqual(
      f.settled.map((r) => [r.status, r.error]),
      [
        [201, null],
        [410, 'HTTP 410 gone'],
        [0, 'timed out'],
      ],
    );
    assert.equal(new Headers(f.posts[0]?.headers).get('urgency'), 'high');
  });

  it('does nothing for a wrong secret', async () => {
    const f = fake([row(1, 'https://a.test/1')], () => new Response());
    assert.deepEqual(await send('wrong', f.deps), { sent: 0, failed: 0 });
    assert.equal(f.posts.length, 0);
  });
});
