import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** The libraries every page loads, by the chunk they go in.
 *
 * WHY. Two thirds of the first load was React and the Supabase client
 * (measured 2026-12-04: of a 648 KB entry, react-dom 177 KB and Supabase
 * 208 KB). They change when a dependency is bumped; the app changes with
 * every merged PR, and every merged PR is a release. In one chunk, each
 * release made every returning member download all of it again. Apart, a
 * release replaces only the app's own chunk: `/assets/*` is cached for a year
 * (public/_headers), so the libraries stay on the phone between releases.
 *
 * Only packages the entry already loads are named here. A catch-all for
 * node_modules would pull libraries that only a lazy page uses (qrcode, for
 * the Gift Center login) into the first load. */
const VENDOR: Record<string, 'react' | 'supabase'> = {
  react: 'react',
  'react-dom': 'react',
  scheduler: 'react',
  '@tanstack/query-core': 'react',
  '@tanstack/react-query': 'react',
  '@supabase/supabase-js': 'supabase',
  '@supabase/auth-js': 'supabase',
  '@supabase/postgrest-js': 'supabase',
  '@supabase/realtime-js': 'supabase',
  '@supabase/phoenix': 'supabase',
  '@supabase/storage-js': 'supabase',
  '@supabase/functions-js': 'supabase',
  'iceberg-js': 'supabase',
};

/** The package a module id belongs to, through pnpm's `.pnpm/<name>@<v>/` too. */
export function packageOf(id: string): string | null {
  const found = id.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)\//);
  return found ? (found[1] ?? null) : null;
}

export function vendorChunk(id: string): 'react' | 'supabase' | undefined {
  const name = packageOf(id);
  return name === null ? undefined : VENDOR[name];
}

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: { manualChunks: vendorChunk },
    },
  },
  test: {
    environment: 'jsdom',
    // Explicit imports are still used; globals only exist so
    // @testing-library/react can register its afterEach cleanup.
    globals: true,
  },
});
