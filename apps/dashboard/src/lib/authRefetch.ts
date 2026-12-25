/** What an auth event means for the answers already on screen.
 *
 * supabase-js says SIGNED_IN for a real sign-in and also every time the tab
 * becomes visible again, when it re-reads the stored session. Treating both as
 * a new reader refetched every query on every return to the tab, whatever
 * `refetchOnWindowFocus` said.
 *
 * - `all`: somebody else is reading now (signed in, signed out, or another
 *   account). RLS answers differently, so nothing cached can be trusted.
 * - `stale`: the same person came back. A phone suspends the Realtime socket of
 *   a hidden tab, so changes may have been missed: ask again, but only for what
 *   is on screen and past its staleTime.
 * - `none`: nothing about the reader changed.
 *
 * `previous` is undefined until the first event. */
export function refetchOnAuthEvent(
  event: string,
  previous: string | null | undefined,
  next: string | null,
): 'all' | 'stale' | 'none' {
  if (event === 'SIGNED_OUT') {
    return 'all';
  }
  if (event !== 'SIGNED_IN') {
    return 'none';
  }
  return previous === next ? 'stale' : 'all';
}
