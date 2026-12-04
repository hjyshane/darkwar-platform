import { afterEach, describe, expect, it } from 'vitest';
import { ALL_ROUTES } from './routeTable';
import {
  EVENTS_STRIP_GUIDE,
  type Guide,
  NOTHING_SEEN,
  PAGE_GUIDES,
  RANKING_BOARDS_GUIDE,
  SHELL_GUIDE,
  allGuides,
  clipToViewport,
  dueGuides,
  guidesFor,
  isDue,
  isOnScreen,
  markDone,
  nextStep,
  parseSeen,
  placeCard,
  readSeen,
  resetSeenMemory,
  turnOff,
  writeSeen,
} from './tour';

/** Every anchor written in the app's source (tests aside): `data-tour="…"` on
 * an element, or `tour="…"` on a component that writes it onto its root. */
function anchorsInSource(): Set<string> {
  const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.*', '!../dev/**'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
  const found = new Set<string>();
  for (const source of Object.values(sources)) {
    for (const match of source.matchAll(/\b(?:data-)?tour="([a-z0-9-]+)"/g)) {
      found.add(match[1] as string);
    }
  }
  return found;
}

function memoryStore() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

const VIEW = { width: 1200, height: 800 };

afterEach(() => resetSeenMemory());

describe('the guides', () => {
  it('point only at elements that exist in the source', () => {
    // A renamed or deleted element would otherwise drop its step in silence:
    // the guide skips what it cannot find.
    const written = anchorsInSource();
    const missing = allGuides()
      .flatMap((guide) => guide.steps.flatMap((step) => step.anchor))
      .filter((anchor) => !written.has(anchor));
    expect(missing).toEqual([]);
  });

  it('give every step an anchor, a title and a body', () => {
    for (const guide of allGuides()) {
      expect(guide.steps.length).toBeGreaterThan(0);
      for (const step of guide.steps) {
        expect(step.anchor.length).toBeGreaterThan(0);
        expect(step.title.trim()).not.toBe('');
        expect(step.body.trim()).not.toBe('');
      }
    }
  });

  it('use each id once, and are keyed by real routes', () => {
    const ids = allGuides().map((guide) => guide.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const route of Object.keys(PAGE_GUIDES)) {
      expect(ALL_ROUTES).toContain(route);
    }
  });

  it('put the strip above a screen before the screen itself', () => {
    expect(guidesFor('frankie')).toEqual([EVENTS_STRIP_GUIDE, PAGE_GUIDES.frankie]);
    expect(guidesFor('arena')).toEqual([RANKING_BOARDS_GUIDE, PAGE_GUIDES.arena]);
    expect(guidesFor('home')).toEqual([PAGE_GUIDES.home]);
    expect(guidesFor('login')).toEqual([]);
  });
});

describe('seen', () => {
  const page: Guide = { id: 'page', version: 1, steps: [] };

  it('is due until done, and again after a new version', () => {
    expect(isDue(NOTHING_SEEN, page)).toBe(true);
    const seen = markDone(NOTHING_SEEN, page);
    expect(isDue(seen, page)).toBe(false);
    expect(isDue(seen, { ...page, version: 2 })).toBe(true);
  });

  it('opens nothing by itself once turned off', () => {
    expect(isDue(turnOff(NOTHING_SEEN), page)).toBe(false);
    expect(dueGuides(turnOff(NOTHING_SEEN), 'home')).toEqual([]);
  });

  it("walks the frame's guide alone first, then the screen's as one run", () => {
    expect(dueGuides(NOTHING_SEEN, 'frankie')).toEqual([
      [SHELL_GUIDE],
      [EVENTS_STRIP_GUIDE, PAGE_GUIDES.frankie],
    ]);
    // The strip, seen on another event screen, is not shown again.
    const seen = markDone(markDone(NOTHING_SEEN, SHELL_GUIDE), EVENTS_STRIP_GUIDE);
    expect(dueGuides(seen, 'capitalClash')).toEqual([[PAGE_GUIDES.capitalClash]]);
    expect(dueGuides(seen, 'login')).toEqual([]);
  });

  it('reads back what it wrote, and survives storage it cannot parse', () => {
    const storage = memoryStore();
    writeSeen(turnOff(markDone(NOTHING_SEEN, page)), storage);
    resetSeenMemory();
    expect(readSeen(storage)).toEqual({ off: true, done: { page: 1 } });
    expect(parseSeen('not json')).toEqual(NOTHING_SEEN);
    expect(parseSeen('{"done":{"a":"1","b":2}}')).toEqual({ off: false, done: { b: 2 } });
  });

  it('remembers for this visit when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    writeSeen(markDone(NOTHING_SEEN, page), broken);
    expect(isDue(readSeen(broken), page)).toBe(false);
  });
});

describe('geometry', () => {
  it('skips an element with no size or in a closed drawer', () => {
    expect(isOnScreen({ left: 10, top: 10, width: 100, height: 20 }, VIEW)).toBe(true);
    expect(isOnScreen({ left: 0, top: 0, width: 0, height: 0 }, VIEW)).toBe(false);
    expect(isOnScreen({ left: -288, top: 0, width: 288, height: 800 }, VIEW)).toBe(false);
    // Below the fold is fine: the guide scrolls to it.
    expect(isOnScreen({ left: 10, top: 2000, width: 100, height: 20 }, VIEW)).toBe(true);
  });

  it('pads the hole and keeps it inside the viewport', () => {
    expect(clipToViewport({ left: 100, top: 100, width: 50, height: 20 }, VIEW)).toEqual({
      left: 94,
      top: 94,
      width: 62,
      height: 32,
    });
    expect(clipToViewport({ left: 0, top: 0, width: 220, height: 2000 }, VIEW)).toEqual({
      left: 2,
      top: 2,
      width: 224,
      height: 796,
    });
    expect(clipToViewport({ left: 0, top: 900, width: 100, height: 20 }, VIEW)).toBeNull();
  });

  const card = { width: 300, height: 160 };

  it('puts the card below a wide element, above it near the bottom', () => {
    const top = placeCard({ left: 400, top: 50, width: 400, height: 40 }, card, VIEW);
    expect(top).toEqual({ left: 450, top: 102, side: 'below' });
    const low = placeCard({ left: 400, top: 700, width: 400, height: 40 }, card, VIEW);
    expect(low.side).toBe('above');
    expect(low.top).toBe(700 - 12 - 160);
  });

  it('puts the card to the right of a tall element', () => {
    const sidebar = placeCard({ left: 0, top: 0, width: 220, height: 800 }, card, VIEW);
    expect(sidebar.side).toBe('right');
    expect(sidebar.left).toBe(232);
  });

  it('keeps the card on screen at the edges', () => {
    const corner = placeCard({ left: 1150, top: 10, width: 40, height: 30 }, card, VIEW);
    expect(corner.left).toBe(VIEW.width - card.width - 12);
  });

  it('lays the card over the page when no side has room', () => {
    const full = placeCard({ left: 0, top: 0, width: 1200, height: 800 }, card, VIEW);
    expect(full).toEqual({ left: 450, top: 800 - 160 - 12, side: 'over' });
    const none = placeCard(null, card, VIEW);
    expect(none.side).toBe('over');
  });

  it('counts steps to the end', () => {
    expect(nextStep(0, 3)).toBe(1);
    expect(nextStep(2, 3)).toBeNull();
  });
});
