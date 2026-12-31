// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ community: true }));
vi.mock('../../lib/communityAccess', () => ({ useIsCommunity: () => state.community }));
vi.mock('../home/HomePage', () => ({ HomePage: () => <p>their home</p> }));

import { Overview } from './OverviewPanel';

afterEach(cleanup);

it('gives a community account its Home at the old landing address', () => {
  render(<Overview />);
  expect(screen.getByText('their home')).toBeTruthy();
});
