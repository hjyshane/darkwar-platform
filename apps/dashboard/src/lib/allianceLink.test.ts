import { afterEach, expect, it, vi } from 'vitest';
import { getActiveAlliance, setActiveAlliance } from './activeAlliance';
import { followAllianceLinks, splitAlliance } from './allianceLink';

const B = 'b9daa299-20e1-41a2-84e7-e14a3b544bde';

afterEach(() => {
  setActiveAlliance(null);
  window.location.hash = '';
});

it('takes the alliance out of an address and leaves the rest', () => {
  expect(splitAlliance(`#/guides/1?alliance=${B}`)).toEqual({ hash: '#/guides/1', alliance: B });
  expect(splitAlliance(`#/hive?week=2&alliance=${B}`)).toEqual({
    hash: '#/hive?week=2',
    alliance: B,
  });
  expect(splitAlliance('#/hive?alliance=x')).toEqual({ hash: '#/hive?alliance=x', alliance: null });
  expect(splitAlliance('#/hive')).toEqual({ hash: '#/hive', alliance: null });
});

it('switches before a later listener reads the address, and only when it differs', () => {
  const onSwitch = vi.fn();
  window.history.replaceState(null, '', `#/guides/1?alliance=${B}`);
  followAllianceLinks(onSwitch);
  expect(getActiveAlliance()).toBe(B);
  expect(window.location.hash).toBe('#/guides/1');
  expect(onSwitch).toHaveBeenCalledTimes(1);

  const seen: string[] = [];
  const router = () => seen.push(window.location.hash);
  window.addEventListener('hashchange', router);
  window.history.replaceState(null, '', `#/notices/2?alliance=${B}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  window.removeEventListener('hashchange', router);
  expect(seen).toEqual(['#/notices/2']);
  expect(onSwitch).toHaveBeenCalledTimes(1);
});
