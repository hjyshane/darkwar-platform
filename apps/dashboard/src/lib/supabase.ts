import type { Database } from '@dw/shared-types';
import { createClient } from '@supabase/supabase-js';
import { fetchWithAlliance } from './activeAlliance';
import { browserStores, clearUnchosenSession, createAuthStorage } from './authStorage';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './env';

/**
 * How long a sign-in lasts is the reader's choice — "Stay signed in" on the
 * sign-in screen. Ticked, it outlives the browser; unticked, it ends with the
 * tab. Why it is a choice, and how the storage follows it: `authStorage.ts`.
 *
 * `persistSession: false` was never an option for the short case: it signs
 * people out on F5, which is a different complaint.
 */
clearUnchosenSession(browserStores());

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: createAuthStorage(browserStores),
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  // Every request says which of our alliances it is about; see activeAlliance.ts.
  global: { fetch: fetchWithAlliance },
});
