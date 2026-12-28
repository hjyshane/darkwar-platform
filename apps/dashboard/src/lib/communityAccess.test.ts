import { describe, expect, it } from 'vitest';
import { communityMayOpen, isCommunityRole } from './communityAccess';
import { isEventGuideTabOpen } from './route';
import { sessionRole } from './useSession';

describe('community role (0282)', () => {
  it('opens the game-wide pages and the alliance and player pages', () => {
    for (const route of [
      'home',
      'season',
      'textStudio',
      'welcome',
      'overview',
      'killDay',
      'rankings',
      'crossRankings',
      'migration',
      'map',
      'planner',
      // Their typed halves only (personalPlans/typedPages.test.tsx).
      'siegeSim',
      'tradeShop',
      'calendar',
      'eventGuide',
      'serverGuide',
      'shopValue',
      'alliance',
      'player',
    ] as const) {
      expect(communityMayOpen(route)).toBe(true);
    }
  });

  it('keeps the alliance and its people closed', () => {
    for (const route of [
      'members',
      'hive',
      'events',
      'capturePlan',
      'sheets',
      'blackMoney',
      'participation',
      'frankie',
      'giftCodes',
      'notices',
      'guides',
      'server',
      'admin',
      'alarms',
    ] as const) {
      expect(communityMayOpen(route)).toBe(false);
    }
  });

  it('is only the community role', () => {
    expect(isCommunityRole('community')).toBe(true);
    expect(isCommunityRole('member')).toBe(false);
    expect(isCommunityRole(undefined)).toBe(false);
  });

  it('drops our times from the event guide, and nothing else', () => {
    expect(isEventGuideTabOpen('events', true)).toBe(false);
    expect(isEventGuideTabOpen('duel', true)).toBe(true);
    expect(isEventGuideTabOpen('today', true)).toBe(true);
    expect(isEventGuideTabOpen('survival', true)).toBe(true);
    expect(isEventGuideTabOpen('events', false)).toBe(true);
  });

  it('is not turned into a viewer on the way in', () => {
    expect(sessionRole('community')).toBe('community');
    expect(sessionRole('member')).toBe('member');
    expect(sessionRole('collector_service')).toBe('viewer');
    expect(sessionRole(null)).toBe('viewer');
  });
});
