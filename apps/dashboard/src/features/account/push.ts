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

export interface PushStatus {
  on: boolean;
  last_error: string | null;
  characters: { name: string; on_roster: boolean }[];
}

export const PUSH_QUERY = ['my-push-status'] as const;

/** The words push-sw.js draws, by what happened: [title, text]. */
export function pushWords(t: Translate): Record<string, [string, string]> {
  return {
    rally: [t('Rally incoming: {name}'), t('{by} sets off in {minutes} min')],
    rally_untimed: [t('Rally incoming: {name}'), '{by}'],
    attack: [t('Under attack: {name}'), t('Hits: {count}. Latest: {by}')],
    shield_ending: [t('Shield ending: {name}'), t('It ends in {minutes} min.')],
    shield_ended: [t('Shield down: {name}'), t('It has just run out.')],
    shield_down: [t('Shield down: {name}'), t('Your base was seen without its shield.')],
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
  return 'on';
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  writeOwner(null);
  if (subscription === null) return;
  const { error } = await supabase.rpc('delete_push_subscription', {
    p_endpoint: subscription.endpoint,
  });
  if (error) throw new Error(error.message);
  await subscription.unsubscribe();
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
