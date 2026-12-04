// @vitest-environment node
// (jsdom breaks esbuild, which the config imports through the React plugin.)
import { describe, expect, it } from 'vitest';
import { packageOf, vendorChunk } from '../vite.config';

const PNPM = '/repo/node_modules/.pnpm';

describe('the library chunks', () => {
  it('reads the package through pnpm and npm layouts, scoped or not', () => {
    expect(packageOf(`${PNPM}/react-dom@19.0.0/node_modules/react-dom/cjs/client.js`)).toBe(
      'react-dom',
    );
    expect(
      packageOf(`${PNPM}/@supabase+auth-js@2.1.0/node_modules/@supabase/auth-js/dist/main.js`),
    ).toBe('@supabase/auth-js');
    expect(packageOf('/repo/node_modules/react/index.js')).toBe('react');
    expect(packageOf('/repo/apps/dashboard/src/App.tsx')).toBeNull();
  });

  it('puts React and the query cache in one chunk and Supabase in another', () => {
    expect(vendorChunk(`${PNPM}/react@19.0.0/node_modules/react/index.js`)).toBe('react');
    expect(
      vendorChunk(
        `${PNPM}/@tanstack+query-core@5.0.0/node_modules/@tanstack/query-core/build/index.js`,
      ),
    ).toBe('react');
    expect(
      vendorChunk(
        `${PNPM}/@supabase+realtime-js@2.0.0/node_modules/@supabase/realtime-js/dist/main.js`,
      ),
    ).toBe('supabase');
  });

  it('leaves the app and lazily loaded libraries where Rollup puts them', () => {
    // qrcode is only for the Gift Center login: naming it would load it first.
    expect(vendorChunk(`${PNPM}/qrcode@1.5.4/node_modules/qrcode/lib/browser.js`)).toBeUndefined();
    expect(vendorChunk('/repo/apps/dashboard/src/features/home/HomePage.tsx')).toBeUndefined();
  });
});
