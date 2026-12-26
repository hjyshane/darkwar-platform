import type { Translate } from '../../lib/i18n';
import { isIos } from '../../lib/iosManifest';
import { supabase } from '../../lib/supabase';

/** Alerts pushed to this browser (0418). The push-sw.js service worker
 * draws them; the `push` Edge Function sends them. */

export type PushSupport =
  /** This browser can take a push. */
  | 'ready'
  /** An iPhone in a browser tab: the site has to be on the Home Screen first. */
  | 'ios-install'
  /** An iPhone app with no push: iOS before 16.4. */
  | 'ios-old'
  | 'none';

export function pushSupport(win: Window = window): PushSupport {
  if ('serviceWorker' in win.navigator && 'PushManager' in win && 'Notification' in win) {
    return 'ready';
  }
  if (!isIos(win.navigator)) return 'none';
  return (win.navigator as { standalone?: boolean }).standalone === true
    ? 'ios-old'
    : 'ios-install';
}

export type PushTopic = 'base' | 'gift_key' | 'posts' | 'messages' | 'news' | 'enemy';

export interface PushStatus {
  on: boolean;
  last_error: string | null;
  characters: { name: string; on_roster: boolean }[];
  /** Topics switched off. Absent before 0419: no switches. */
  muted?: PushTopic[];
}

export const PUSH_QUERY = ['my-push-status'] as const;

/** The words push-sw.js draws, by what happened: [title, text]. */
export function pushWords(t: Translate): Record<string, [string, string]> {
  return {
    rally: [t('Rally incoming: {name}'), t('{by} sets off in {minutes} min')],
    rally_untimed: [t('Rally incoming: {name}'), '{by}'],
    attack: [t('Under attack: {name}'), t('Hits: {count}. Latest: {by}')],
    shield_down: [t('Shield down: {name}'), t('Your base was seen without its shield.')],
    enemy_down: [t('Enemy shield down: {name}'), t('Seen without its shield. {by}')],
    enemy_moved: [t('Enemy base moved: {name}'), t('It is now at {by}')],
    enemy_scan: [t('Scan done: {name}'), `${t('Marked bases seen: {count}')}\n{by}`],
    gift_key: [
      t('Gift Center key expired: {name}'),
      t('Your gift codes are waiting. Tap to link it again.'),
    ],
    sign_in: [
      t('New sign-in: {name}'),
      t('Your account was opened with the game. Not you? Tap here.'),
    ],
    notice: [t('New notice'), '{name}'],
    guide: [t('New guide'), '{name}'],
    message: ['{name}', '{by}\n— {from}'],
    news: ['{name}', '{by}'],
    other: ['Dark War dashboard', '{name}'],
    test: [t('Alerts work'), t('This is how an alert looks on this device.')],
  };
}

/** Leave the words where the service worker finds them: it has no catalogue. */
export async function keepPushWords(t: Translate): Promise<void> {
  const cache = await caches.open('dw-push');
  await cache.put('/push-text.json', new Response(JSON.stringify(pushWords(t))));
}

/** Which account turned alerts on here, so only its session renews them. */
const OWNER_KEY = 'dw-push-owner';

function readOwner(): string | null {
  try {
    return window.localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

function writeOwner(userId: string | null): void {
  try {
    if (userId === null) window.localStorage.removeItem(OWNER_KEY);
    else window.localStorage.setItem(OWNER_KEY, userId);
  } catch {
    // Alerts still work; they are just not renewed by themselves.
  }
}

/** Whether this account has alerts on here, as far as this browser knows: true
 * also while a dropped subscription is being renewed. */
export function turnedOnHere(userId: string): boolean {
  return readOwner() === userId;
}

/** The card that introduces alerts (PushIntro) is not shown again here. */
const INTRO_KEY = 'dw-push-intro';

export function introDone(): boolean {
  try {
    return window.localStorage.getItem(INTRO_KEY) !== null;
  } catch {
    return false;
  }
}

export function markIntroDone(): void {
  try {
    window.localStorage.setItem(INTRO_KEY, 'done');
  } catch {
    // It comes back at the next visit; nothing worse.
  }
}

function forgetIntro(): void {
  try {
    window.localStorage.removeItem(INTRO_KEY);
  } catch {
    // The account page still offers alerts.
  }
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ready') return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Null before 0418 is pushed (PGRST202: no such function): no section. */
export async function fetchPushStatus(): Promise<PushStatus | null> {
  const subscription = await currentSubscription();
  const { data, error } = await supabase.rpc('my_push_status', {
    p_endpoint: subscription?.endpoint,
  });
  if (error?.code === 'PGRST202') return null;
  if (error) throw new Error(error.message);
  return data as unknown as PushStatus;
}

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64Url.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Subscribe this browser and hand its address to the database. */
async function subscribe(t: Translate, userId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('push', { body: { action: 'key' } });
  const key: unknown = data?.key;
  if (error || typeof key !== 'string') {
    throw new Error(t('Alerts are not set up on the server yet. Try again later.'));
  }
  await navigator.serviceWorker.register('/push-sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  const subscription = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(key),
  });
  const { endpoint, keys } = subscription.toJSON();
  const saved = await supabase.rpc('save_push_subscription', {
    p_endpoint: endpoint ?? '',
    p_p256dh: keys?.p256dh ?? '',
    p_auth: keys?.auth ?? '',
  });
  if (saved.error) throw new Error(saved.error.message);
  writeOwner(userId);
  await keepPushWords(t);
}

/** Turn alerts on here. 'denied' when the member, now or earlier, said no. */
export async function enablePush(t: Translate, userId: string): Promise<'on' | 'denied'> {
  // First, before anything is awaited: Safari asks only straight from a tap.
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') return 'denied';
  await subscribe(t, userId);
  markIntroDone();
  return 'on';
}

/** Turn alerts off here. `forGood` is the member's own choice; signing out is
 * not one, so it brings the card that offers them back at the next sign-in. */
export async function disablePush({ forGood = true }: { forGood?: boolean } = {}): Promise<void> {
  const subscription = await currentSubscription();
  writeOwner(null);
  if (forGood) markIntroDone();
  else if (subscription !== null) forgetIntro();
  if (subscription === null) return;
  // Signing out drops the browser's side first and whatever the server answers:
  // the next person on this device must not get these alerts.
  if (!forGood) await subscription.unsubscribe();
  const { error } = await supabase.rpc('delete_push_subscription', {
    p_endpoint: subscription.endpoint,
  });
  if (error) throw new Error(error.message);
  if (forGood) await subscription.unsubscribe();
}

export async function setPushTopic(topic: PushTopic, on: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_push_topic', { p_topic: topic, p_on: on });
  if (error) throw new Error(error.message);
}

export async function testPush(): Promise<string> {
  const subscription = await currentSubscription();
  if (subscription === null) return 'not_on';
  const { data, error } = await supabase.rpc('send_push_test', {
    p_endpoint: subscription.endpoint,
  });
  if (error) throw new Error(error.message);
  return String(data);
}

/** On opening the site with alerts on: the words in today's language, and the
 * subscription again if the browser dropped or changed it, which it may do
 * without telling anyone. */
export async function renewPush(t: Translate, userId: string): Promise<void> {
  if (readOwner() !== userId || pushSupport() !== 'ready') return;
  if (Notification.permission !== 'granted') return;
  await keepPushWords(t);
  const status = await fetchPushStatus();
  if (status !== null && !status.on) await subscribe(t, userId);
}
