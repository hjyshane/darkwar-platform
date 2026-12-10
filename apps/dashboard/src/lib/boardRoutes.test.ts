import { describe, expect, it } from 'vitest';
import {
  guideEditFromHash,
  guideEditHash,
  noticeEditFromHash,
  noticeEditHash,
  routeFromHash,
} from './route';

const ID = '33333333-3333-4333-8333-333333333399';

// The editors moved off the list onto their own addresses (0380). Each board
// has two: /new for a blank one and /<id>/edit for an existing post. A post's
// own address must stay a post, and neither editor may read as the other.
describe('the board editors', () => {
  const boards = [
    { route: 'guide', hash: guideEditHash, read: guideEditFromHash, other: noticeEditFromHash },
    { route: 'notice', hash: noticeEditHash, read: noticeEditFromHash, other: guideEditFromHash },
  ] as const;

  for (const board of boards) {
    it(`opens the ${board.route} editor for a new post and for an existing one`, () => {
      expect(board.read(board.hash())).toEqual({ id: null });
      expect(board.read(board.hash(ID))).toEqual({ id: ID });
      expect(routeFromHash(board.hash())).toBe(board.route);
      expect(routeFromHash(board.hash(ID))).toBe(board.route);
    });

    it(`does not mistake a ${board.route} or the other board for its editor`, () => {
      expect(board.read(board.hash(ID).replace(/\/edit$/, ''))).toBeNull();
      expect(board.other(board.hash())).toBeNull();
      expect(board.other(board.hash(ID))).toBeNull();
      expect(board.read(board.hash('not-a-uuid'))).toBeNull();
    });
  }
});
