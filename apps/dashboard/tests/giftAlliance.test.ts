// An admin's Gift codes tabs: each gift call names the tab's alliance in its own
// `x-alliance-id`, through the real Supabase client and fetchWithAlliance,
// while the site-wide choice stays on another alliance.
import { afterEach, expect, test, vi } from 'vitest';
import { fetchGiftCodes, setGiftAlliance } from '../src/features/giftCodes/data';
import { setActiveAlliance } from '../src/lib/activeAlliance';

const SITE = '00000000-0000-4000-8000-00000000a001';
const TAB = '00000000-0000-4000-8000-00000000a002';

const fetchSpy = vi.fn(
  async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response('[]', { headers: { 'content-type': 'application/json' } }),
);
vi.stubGlobal('fetch', fetchSpy);

afterEach(() => {
  setGiftAlliance(null);
  setActiveAlliance(null);
  fetchSpy.mockClear();
});

function sentAlliance(): string | null {
  return new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('x-alliance-id');
}

test('a gift call made for a tab names that alliance, whatever the site is on', async () => {
  setActiveAlliance(SITE);
  setGiftAlliance(TAB);
  await fetchGiftCodes();
  expect(sentAlliance()).toBe(TAB);
});

test('with no tab, a gift call goes out for the alliance on screen', async () => {
  setActiveAlliance(SITE);
  await fetchGiftCodes();
  expect(sentAlliance()).toBe(SITE);
});
