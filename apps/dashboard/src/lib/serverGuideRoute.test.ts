import { describe, expect, it } from 'vitest';
import { communityMayOpen } from './communityAccess';
import { routeFromHash, serverGuideEditHash, serverGuideFromHash, serverGuideHash } from './route';

const ID = '33333333-3333-4333-8333-333333333399';

describe('the server guide addresses', () => {
  const addresses = [
    { hash: '#/server-guide', id: null, edit: false },
    { hash: serverGuideHash(ID), id: ID, edit: false },
    { hash: serverGuideEditHash(), id: null, edit: true },
    { hash: serverGuideEditHash(ID), id: ID, edit: true },
  ];

  for (const { hash, id, edit } of addresses) {
    it(`reads ${hash}`, () => {
      expect(serverGuideFromHash(hash)).toEqual({ id, edit });
      // One route, so a link to one guide is open to whoever the list is.
      expect(routeFromHash(hash)).toBe('serverGuide');
    });
  }

  it('is never an alliance guide, nor an alliance guide a server one', () => {
    expect(routeFromHash(`#/guides/${ID}`)).toBe('guide');
    expect(serverGuideFromHash(`#/guides/${ID}/edit`)).toEqual({ id: null, edit: false });
    expect(routeFromHash('#/server-guide/not-a-uuid')).not.toBe('serverGuide');
  });

  it('is open to community, while the alliance guides stay shut', () => {
    expect(communityMayOpen('serverGuide')).toBe(true);
    expect(communityMayOpen('guides')).toBe(false);
    expect(communityMayOpen('guide')).toBe(false);
    expect(communityMayOpen('notices')).toBe(false);
  });
});
