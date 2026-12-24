// The service worker behind push alerts (0418). It is registered only
// when a member turns them on (features/account/push.ts), and it does nothing
// but draw a push and open the site on a tap: no fetch handler, so it can never
// serve a stale page.
//
// The message says what happened ({ kind, name, by, count, at, from, url }); the words are
// the ones the page left in the cache in the member's language. No words left
// (storage cleared): the English below.

const FALLBACK = {
  rally: ['Rally incoming: {name}', '{by} sets off in {minutes} min'],
  rally_untimed: ['Rally incoming: {name}', '{by}'],
  attack: ['Under attack: {name}', 'Hits: {count}. Latest: {by}'],
  shield_ending: ['Shield ending: {name}', 'It ends in {minutes} min.'],
  shield_ended: ['Shield down: {name}', 'It has just run out.'],
  shield_down: ['Shield down: {name}', 'Your base was seen without its shield.'],
  enemy_ending: ['Enemy shield ending: {name}', 'It ends in {minutes} min. {by}'],
  enemy_ended: ['Enemy shield down: {name}', 'It should have just run out. {by}'],
  enemy_down: ['Enemy shield down: {name}', 'Seen without its shield. {by}'],
  enemy_moved: ['Enemy base moved: {name}', 'It is now at {by}'],
  enemy_scan: ['Scan done: {name}', 'Marked bases seen: {count}\n{by}'],
  gift_key: [
    'Gift Center key expired: {name}',
    'Your gift codes are waiting. Tap to link it again.',
  ],
  notice: ['New notice', '{name}'],
  guide: ['New guide', '{name}'],
  message: ['{name}', '{by}\n— {from}'],
  news: ['{name}', '{by}'],
  other: ['Dark War dashboard', '{name}'],
  test: ['Alerts work', 'This is how an alert looks on this device.'],
};

async function words() {
  try {
    const cache = await caches.open('dw-push');
    const kept = await cache.match('/push-text.json');
    return kept ? { ...FALLBACK, ...(await kept.json()) } : FALLBACK;
  } catch {
    return FALLBACK;
  }
}

function shape(data, now) {
  const left = typeof data.at === 'number' ? data.at * 1000 - now : null;
  if (data.kind === 'rally' && left === null) return 'rally_untimed';
  if (data.kind === 'shield_ending' && left !== null && left <= 0) return 'shield_ended';
  if (data.kind === 'enemy_ending' && left !== null && left <= 0) return 'enemy_ended';
  return data.kind in FALLBACK ? data.kind : 'other';
}

/** Where a tap goes: a page of this site, whatever the message says. */
function pageOf(url) {
  return typeof url === 'string' && url.startsWith('#/') ? `/${url}` : null;
}

async function draw(data) {
  const now = Date.now();
  const [title, body] = (await words())[shape(data, now)];
  const values = {
    name: data.name ?? '',
    by: data.by ?? '',
    from: data.from ?? '',
    count: data.count ?? 1,
    minutes: Math.max(1, Math.round(((data.at ?? 0) * 1000 - now) / 60_000)),
  };
  const fill = (text) => text.replace(/\{(\w+)\}/g, (whole, key) => String(values[key] ?? whole));
  await self.registration.showNotification(fill(title), {
    body: fill(body).trim(),
    icon: '/icon-192.png',
    // One line per character and kind, the newest, sounding again each time.
    tag: `${data.kind}:${data.name ?? ''}`,
    renotify: true,
    data: { url: pageOf(data.url) },
  });
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    // Something must be shown for every push, or the browser takes the right away.
  }
  event.waitUntil(draw(data));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? null;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (open) => {
      const [page] = open;
      if (!page) return self.clients.openWindow(url ?? '/');
      // Focus first: it is only allowed straight from the tap.
      await page.focus();
      // A page this worker does not control yet refuses; a new one then.
      return url && page.navigate(url).catch(() => self.clients.openWindow(url));
    }),
  );
});
