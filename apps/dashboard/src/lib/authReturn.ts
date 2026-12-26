/** The names a PKCE sign-in comes back with (auth-js). */
const RETURN_PARAMS = ['code', 'sb_flow_id'];

/** The address without a sign-in code nobody spent, or null when it has none.
 *
 * supabase-js takes the code off the address when it trades it for a session. One
 * still there was opened in another browser than the one that asked for it - a
 * confirmation email read on the phone, say - or is used up. */
export function withoutUnspentCode(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has('code')) return null;
  for (const name of RETURN_PARAMS) url.searchParams.delete(name);
  return url.toString();
}
