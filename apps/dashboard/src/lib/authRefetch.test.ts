import { describe, expect, it } from 'vitest';
import { refetchOnAuthEvent } from './authRefetch';

describe('refetchOnAuthEvent', () => {
  it('refetches everything when the reader changes', () => {
    expect(refetchOnAuthEvent('SIGNED_IN', null, 'a')).toBe('all');
    expect(refetchOnAuthEvent('SIGNED_IN', 'a', 'b')).toBe('all');
    expect(refetchOnAuthEvent('SIGNED_OUT', 'a', null)).toBe('all');
  });

  it('refetches everything when nothing was known before', () => {
    expect(refetchOnAuthEvent('SIGNED_IN', undefined, 'a')).toBe('all');
  });

  it('refetches only stale answers when the same reader comes back to the tab', () => {
    expect(refetchOnAuthEvent('SIGNED_IN', 'a', 'a')).toBe('stale');
  });

  it('leaves the answers alone when only the session was read or renewed', () => {
    expect(refetchOnAuthEvent('INITIAL_SESSION', undefined, 'a')).toBe('none');
    expect(refetchOnAuthEvent('TOKEN_REFRESHED', 'a', 'a')).toBe('none');
    expect(refetchOnAuthEvent('USER_UPDATED', 'a', 'a')).toBe('none');
  });
});
