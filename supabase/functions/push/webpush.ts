// One web push, by hand: the body encrypted for the device (RFC 8291, the
// aes128gcm coding of RFC 8188) and the request signed as ours (VAPID, RFC 8292).
// WebCrypto only, so it runs the same in Deno and in the node test, which checks
// it against the RFC's own worked example.

export interface VapidKeys {
  /** The P-256 public point, base64url: what a browser subscribes with. */
  publicKey: string;
  privateKey: JsonWebKey;
}

export interface Device {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const utf8 = (text: string) => new TextEncoder().encode(text);

export function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array {
  const raw = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export async function makeVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

async function hkdf(
  secret: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const params = { name: 'HKDF', hash: 'SHA-256', salt, info };
  return new Uint8Array(await crypto.subtle.deriveBits(params, key, length * 8));
}

/** The request body for `device`. `fixed` is the test's: the RFC's key and salt. */
export async function encrypt(
  text: string,
  device: Pick<Device, 'p256dh' | 'auth'>,
  fixed?: { keys: CryptoKeyPair; salt: Uint8Array },
): Promise<Uint8Array> {
  const keys =
    fixed?.keys ??
    ((await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])) as CryptoKeyPair);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const theirs = fromBase64Url(device.p256dh);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const peer = await crypto.subtle.importKey('raw', theirs, CURVE, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, keys.privateKey, 256),
  );
  const secret = await hkdf(
    shared,
    fromBase64Url(device.auth),
    join(utf8('WebPush: info\0'), theirs, ours),
    32,
  );
  const contentKey = await hkdf(secret, salt, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(secret, salt, utf8('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  // One record; 2 marks it the last.
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aes,
      join(utf8(text), new Uint8Array([2])),
    ),
  );
  // Header: salt, record size 4096, then our public key and its length.
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed);
}

/** The Authorization header: a token for this push service, good for 12 hours. */
export async function vapidHeader(
  endpoint: string,
  keys: VapidKeys,
  contact: string,
  now: Date,
): Promise<string> {
  const part = (value: unknown) => toBase64Url(utf8(JSON.stringify(value)));
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
    sub: contact,
  };
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const { kty, crv, x, y, d } = keys.privateKey;
  const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, SIGN, false, ['sign']);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    utf8(unsigned),
  );
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${keys.publicKey}`;
}

export async function sendPush(
  fetcher: typeof fetch,
  device: Device,
  message: { text: string; ttl: number },
  keys: VapidKeys,
  contact: string,
  now = new Date(),
): Promise<Response> {
  return await fetcher(device.endpoint, {
    method: 'POST',
    // The address was checked when it was saved; a redirect would leave it.
    redirect: 'manual',
    headers: {
      authorization: await vapidHeader(device.endpoint, keys, contact, now),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(message.ttl),
      // Wake a sleeping phone: a rally sets off in three minutes.
      urgency: 'high',
    },
    body: (await encrypt(message.text, device)) as Uint8Array<ArrayBuffer>,
  });
}
