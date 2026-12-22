import { describe, expect, it } from 'vitest';
import { type Reach, type Recipient, isPageLink, pageLink, reachOf, suggest } from './data';

const member = (over: Partial<Recipient>): Recipient => ({
  player_id: over.name ?? 'x',
  name: 'x',
  member_rank: 1,
  has_account: true,
  alerts: true,
  ...over,
});

const ROSTER = [
  member({ name: 'Nâdïnê', member_rank: 5 }),
  member({ name: 'DarkNad', member_rank: 4, alerts: false }),
  member({ name: '달빛', member_rank: 4, has_account: false, alerts: false }),
  member({ name: 'Echo', member_rank: null }),
];
const REACH: Reach = { posts: 9, alliance: 8, alliance_alerts: 5, site: null, site_alerts: null };

describe('suggest', () => {
  it('finds a name without its accents, the ones that start with it first', () => {
    expect(suggest(ROSTER, 'nad', []).map((m) => m.name)).toEqual(['Nâdïnê', 'DarkNad']);
  });
  it('finds Korean, and offers nothing before anything is typed', () => {
    expect(suggest(ROSTER, '달', []).map((m) => m.name)).toEqual(['달빛']);
    expect(suggest(ROSTER, ' ', [])).toEqual([]);
  });
  it('leaves out who is already chosen', () => {
    expect(suggest(ROSTER, 'nad', ['Nâdïnê']).map((m) => m.name)).toEqual(['DarkNad']);
  });
});

describe('reachOf', () => {
  it('counts accounts and phones apart, and no one without an account', () => {
    expect(reachOf({ to: 'ranks', ranks: [4, 5], players: [] }, REACH, ROSTER)).toEqual({
      people: 2,
      alerts: 1,
    });
    expect(reachOf({ to: 'players', ranks: [], players: ['달빛', 'Echo'] }, REACH, ROSTER)).toEqual(
      { people: 1, alerts: 1 },
    );
    expect(reachOf({ to: 'alliance', ranks: [], players: [] }, REACH, ROSTER)).toEqual({
      people: 8,
      alerts: 5,
    });
    expect(reachOf({ to: 'site', ranks: [], players: [] }, REACH, ROSTER).people).toBe(0);
  });
});

describe('the link', () => {
  it('is cut from an address of this site and nothing else', () => {
    expect(pageLink(' https://cbfw.us/#/calendar ', 'http://x')).toBe('#/calendar');
    expect(isPageLink(pageLink('https://evil.example/#/calendar', 'http://x'))).toBe(false);
    expect(isPageLink('javascript:alert(1)')).toBe(false);
    expect(isPageLink('')).toBe(true);
  });
});
