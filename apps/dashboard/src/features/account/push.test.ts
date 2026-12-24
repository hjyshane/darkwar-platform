import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import source from '../../../public/push-sw.js?raw';
import { pointAtIosManifest } from '../../lib/iosManifest';
import { pushSupport, pushWords } from './push';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Safari/604.1';
const PIXEL = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36';

function win(userAgent: string, extra: object = {}, api: object = {}): Window {
  return { navigator: { userAgent, maxTouchPoints: 5, ...extra }, ...api } as unknown as Window;
}
const API = { PushManager: {}, Notification: {} };

describe('pushSupport', () => {
  it('is ready wherever the browser has push, the iPhone app included', () => {
    expect(pushSupport(win(PIXEL, { serviceWorker: {} }, API))).toBe('ready');
    expect(pushSupport(win(IPHONE, { serviceWorker: {}, standalone: true }, API))).toBe('ready');
  });

  it('sends an iPhone tab to the Home Screen, and an old iPhone app to an update', () => {
    expect(pushSupport(win(IPHONE, { serviceWorker: {}, standalone: false }))).toBe('ios-install');
    expect(pushSupport(win(IPHONE, { serviceWorker: {}, standalone: true }))).toBe('ios-old');
  });

  it('says so elsewhere', () => {
    expect(pushSupport(win(PIXEL, { serviceWorker: {} }))).toBe('none');
  });
});

describe('the iPhone manifest', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.head.innerHTML = '';
  });

  it.each([
    [IPHONE, '/manifest-ios.webmanifest'],
    [PIXEL, '/manifest.webmanifest'],
  ])('%s', (userAgent, href) => {
    document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest">';
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    pointAtIosManifest();
    expect(document.querySelector('link')?.getAttribute('href')).toBe(href);
    vi.restoreAllMocks();
  });
});

describe('push-sw.js', () => {
  type Handler = (event: unknown) => void;
  let handlers: Record<string, Handler>;
  let shown: { title: string; body: string }[];
  let kept: string | null;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-26T03:00:00Z') });
    handlers = {};
    shown = [];
    kept = null;
    const self = {
      addEventListener: (name: string, handler: Handler) => {
        handlers[name] = handler;
      },
      registration: {
        showNotification: async (title: string, { body }: { body: string }) => {
          shown.push({ title, body });
        },
      },
    };
    const caches = {
      open: async () => ({ match: async () => (kept === null ? undefined : new Response(kept)) }),
    };
    new Function('self', 'caches', source)(self, caches);
  });
  afterEach(() => vi.useRealTimers());

  async function push(data: unknown) {
    let work: Promise<unknown> = Promise.resolve();
    handlers.push?.({
      data: { json: () => (typeof data === 'string' ? JSON.parse(data) : data) },
      waitUntil: (p: Promise<unknown>) => {
        work = p;
      },
    });
    await work;
    return shown.at(-1);
  }
  const at = Date.parse('2026-12-26T03:03:00Z') / 1000;

  it('says when a rally sets off', async () => {
    expect(await push({ kind: 'rally', name: 'Ann', by: 'Bo [WKD] #585', count: 1, at })).toEqual({
      title: 'Rally incoming: Ann',
      body: 'Bo [WKD] #585 sets off in 3 min',
    });
  });

  it('leaves the time out of a rally that came without one', async () => {
    const drawn = await push({ kind: 'rally', name: 'Ann', by: 'Bo', count: 1, at: null });
    expect(drawn?.body).toBe('Bo');
  });

  it('calls a shield past its end down', async () => {
    const drawn = await push({ kind: 'shield_ending', name: 'Ann', at: at - 600 });
    expect(drawn?.title).toBe('Shield down: Ann');
  });

  it('names an enemy base, where it stands, and how long its shield has', async () => {
    const enemy = { name: '[THR] Bo', by: '#566 X:1 Y:2', at };
    expect(await push({ kind: 'enemy_ending', ...enemy })).toEqual({
      title: 'Enemy shield ending: [THR] Bo',
      body: 'It ends in 3 min. #566 X:1 Y:2',
    });
    // Delivered late: the end has passed.
    expect((await push({ kind: 'enemy_ending', ...enemy, at: at - 600 }))?.title).toBe(
      'Enemy shield down: [THR] Bo',
    );
    expect((await push({ kind: 'enemy_moved', ...enemy }))?.body).toBe('It is now at #566 X:1 Y:2');
    const scan = { kind: 'enemy_scan', name: '#566', count: 1 };
    expect(await push({ ...scan, by: '→ [THR] Bo #566 X:1 Y:2' })).toEqual({
      title: 'Scan done: #566',
      body: 'Marked bases seen: 1\n→ [THR] Bo #566 X:1 Y:2',
    });
    expect((await push({ ...scan, count: 0, by: '' }))?.body).toBe('Marked bases seen: 0');
  });

  it('speaks the language the page left', async () => {
    kept = JSON.stringify(pushWords((text) => `KO ${text}`));
    const drawn = await push({ kind: 'attack', name: 'Ann', by: 'Bo', count: 4, at });
    expect(drawn).toEqual({ title: 'KO Under attack: Ann', body: 'KO Hits: 4. Latest: Bo' });
  });

  it('shows something for a push it cannot read', async () => {
    expect(await push('not json')).toBeDefined();
  });

  it('has the page’s own English to fall back on', () => {
    const fallback = new Function('self', `${source}; return FALLBACK;`)({
      addEventListener: () => undefined,
    });
    expect(fallback).toEqual(pushWords((text) => text));
  });
});
