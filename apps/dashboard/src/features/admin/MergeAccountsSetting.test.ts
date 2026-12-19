// 0404: the line an admin reads after merging a game-made account.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

import { describeMoved } from './MergeAccountsSetting';

describe('describeMoved', () => {
  it('names what moved, plural where it is more than one', () => {
    expect(describeMoved({ characters: 1, game_sign_ins: 1, favourites: 2, comments: 0 })).toBe(
      '1 character, 1 game sign-in, 2 favourites',
    );
  });

  it('says so when only the account itself moved', () => {
    expect(describeMoved({ characters: 0, favourites: 0 })).toBe(
      'nothing besides the account itself',
    );
  });

  it('ignores keys it does not know and answers for a missing result', () => {
    expect(describeMoved({ surprise: 3, planner_plans: 1 })).toBe('1 plan');
    expect(describeMoved(null)).toBe('nothing');
  });
});
