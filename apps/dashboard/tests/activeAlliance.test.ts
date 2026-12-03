// The header is how 0193's active_alliance() learns which alliance a request
// is about. No header must mean the plain request — a single-alliance install
// and a signed-out visitor never choose, and must not send an empty value.
import { afterEach, expect, test, vi } from 'vitest';
import {
  fetchWithAlliance,
  getActiveAlliance,
  hostAlliance,
  isViewedAlliance,
  setActiveAlliance,
  subscribeActiveAlliance,
} from '../src/lib/activeAlliance';

const fetchSpy = vi.fn(
  async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'),
);
vi.stubGlobal('fetch', fetchSpy);

afterEach(() => {
  setActiveAlliance(null);
  fetchSpy.mockClear();
});

test('with nothing chosen the request goes out untouched', async () => {
  await fetchWithAlliance('https://x.test/rest/v1/alliances', { headers: { apikey: 'k' } });
  const init = fetchSpy.mock.calls[0]?.[1];
  expect(new Headers(init?.headers).has('x-alliance-id')).toBe(false);
});

test('a chosen alliance rides on every request, beside the existing headers', async () => {
  setActiveAlliance('00000000-0000-4000-8000-00000000a001');
  await fetchWithAlliance('https://x.test/rest/v1/rpc/x', { headers: { apikey: 'k' } });
  const headers = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
  expect(headers.get('x-alliance-id')).toBe('00000000-0000-4000-8000-00000000a001');
  expect(headers.get('apikey')).toBe('k');
});

test('a request that names its own alliance keeps it', async () => {
  setActiveAlliance('00000000-0000-4000-8000-00000000a001');
  await fetchWithAlliance('https://x.test/rest/v1/rpc/x', {
    headers: { 'x-alliance-id': '00000000-0000-4000-8000-00000000a002' },
  });
  const headers = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
  expect(headers.get('x-alliance-id')).toBe('00000000-0000-4000-8000-00000000a002');
});

test('the choice survives a reload through localStorage', () => {
  setActiveAlliance('00000000-0000-4000-8000-00000000a002');
  expect(window.localStorage.getItem('dw-active-alliance')).toBe(
    '00000000-0000-4000-8000-00000000a002',
  );
  expect(getActiveAlliance()).toBe('00000000-0000-4000-8000-00000000a002');
});

test('"ours" means one of ours AND the one being viewed', () => {
  // Nothing chosen: a single-alliance install or a signed-out visitor, where
  // is_own is the whole answer, as it was before two alliances could be ours.
  expect(isViewedAlliance('a', true)).toBe(true);
  expect(isViewedAlliance('a', false)).toBe(false);

  setActiveAlliance('b');
  expect(isViewedAlliance('b', true)).toBe(true);
  // The other own alliance: its member data is withheld now, so its page must
  // not offer those blocks, and a chart must not highlight it as ours.
  expect(isViewedAlliance('a', true)).toBe(false);
  expect(isViewedAlliance('b', false)).toBe(false);
});

test('the ACE host is pinned to Ascension, www included; every other host is not', () => {
  const ace = 'b9daa299-20e1-41a2-84e7-e14a3b544bde';
  expect(hostAlliance('ace-ascension.us')).toBe(ace);
  expect(hostAlliance('WWW.Ace-Ascension.us')).toBe(ace);
  expect(hostAlliance('cbfw.us')).toBeNull();
  expect(hostAlliance('localhost')).toBeNull();
  expect(hostAlliance('evil-ace-ascension.us')).toBeNull();
});

test('a switch tells subscribers, so the header toggle can show it', () => {
  const heard = vi.fn();
  const stop = subscribeActiveAlliance(heard);

  setActiveAlliance('00000000-0000-4000-8000-00000000a001');
  setActiveAlliance('00000000-0000-4000-8000-00000000a001'); // no change, no call
  setActiveAlliance('00000000-0000-4000-8000-00000000a002');
  stop();
  setActiveAlliance(null);

  expect(heard).toHaveBeenCalledTimes(2);
});
