// The tab members land on: their own steps, by day. Names are invented.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SERVER_ZONE } from '../../lib/timezone';
import { MyStepsTab } from './MyStepsTab';
import type { Step } from './checks';
import type { Draft } from './draft';
import { SITES } from './sites';

const APRIL = '2027-04-05T02:00:00Z';
const NAMES: Record<string, string> = { p1: 'Kim', p2: 'Lee', p3: 'Park' };
const nameOf = (id: string) => NAMES[id] ?? '?';
const player = (playerId: string) => ({ playerId, gameUid: 1, name: nameOf(playerId) });
const EVERYONE = ['p1', 'p2', 'p3'].map(player);

const ours = (day: number, siteId: number, over: Partial<Step> = {}): Step => ({
  day,
  siteId,
  takenBy: 'us',
  groups: [],
  people: [],
  ...over,
});

const draft = (steps: Step[]): Draft => ({
  name: 'Opening',
  seasonId: 5,
  camp: 1,
  steps,
  groupOf: new Map([
    ['p1', 'A'],
    ['p3', 'C'],
  ]),
});

// Day 3: an ally's step, one of ours that Kim does not go to, then Kim's.
const STEPS: Step[] = [
  { day: 3, siteId: 928, takenBy: 'ally', groups: [], people: [] },
  ours(3, 993, { groups: ['C'] }),
  ours(3, 1048, { groups: ['A'], people: ['p1', 'p2'] }),
];

function show(over: Partial<Parameters<typeof MyStepsTab>[0]> = {}) {
  render(
    <MyStepsTab
      draft={draft(STEPS)}
      everyone={null}
      nameOf={nameOf}
      players={[player('p1')]}
      sites={SITES}
      startsAt={APRIL}
      zone={SERVER_ZONE}
      {...over}
    />,
  );
}

const lines = () => screen.queryAllByRole('listitem');
const line = (at: number) => within(lines()[at] as HTMLElement);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('MyStepsTab', () => {
  it("shows a step's day, place in our order, site and who else goes", () => {
    show();
    expect(screen.getByRole('heading', { name: /^Day 3, Wed Apr 7/ })).toBeTruthy();
    expect(lines()).toHaveLength(1);
    // Second of our steps that day; the ally's is not counted.
    expect(lines()[0]?.querySelector('.capture-step__number')?.textContent).toBe('2');
    expect(lines()[0]?.textContent).toMatch(/Outpost Lv\.\d \d+:\d+/);
    expect(line(0).getByText('With Group A, Lee')).toBeTruthy();
  });

  it('gives the launch in server time and in the reader’s zone', () => {
    show({ zone: 'Asia/Seoul' });
    expect(screen.getByText('12:00 server')).toBeTruthy();
    expect(screen.getByText('23:00 your time')).toBeTruthy();
  });

  it('names the other date where the launch falls on one', () => {
    show({ zone: 'Australia/Sydney' });
    expect(screen.getByText('Thu, Apr 8 00:00 your time')).toBeTruthy();
  });

  it('says the time once to a reader on server time', () => {
    show();
    expect(screen.getByText('12:00 server')).toBeTruthy();
    expect(screen.queryByText(/your time/)).toBeNull();
  });

  it('gives no time of the reader’s own while the start is unknown', () => {
    show({ startsAt: null, zone: 'Asia/Seoul' });
    expect(screen.getByRole('heading', { name: 'Day 3' })).toBeTruthy();
    expect(screen.getByText('12:00 server')).toBeTruthy();
    expect(screen.queryByText(/your time/)).toBeNull();
    expect(screen.queryByText('Next')).toBeNull();
  });

  it('gives a line for each linked character in a step, with its name', () => {
    show({ players: [player('p1'), player('p2')] });
    expect(lines()).toHaveLength(2);
    expect(line(0).getByText('Kim')).toBeTruthy();
    expect(line(0).getByText('With Group A, Lee')).toBeTruthy();
    expect(line(1).getByText('Lee')).toBeTruthy();
    expect(line(1).getByText('With Group A, Kim')).toBeTruthy();
  });

  it('names the character that goes when another linked one has no steps', () => {
    show({
      players: [player('p1'), player('p2')],
      draft: draft([ours(3, 1048, { groups: ['A'] })]),
    });
    expect(lines()).toHaveLength(1);
    expect(line(0).getByText('Kim')).toBeTruthy();
  });

  it('calls a character with no name unnamed rather than drawing an empty tag', () => {
    show({ players: [{ playerId: 'p1', gameUid: 1, name: '' }, player('p2')] });
    expect(line(0).getByText('unnamed')).toBeTruthy();
  });

  it('gives one line, unnamed, to a character in the group and named too', () => {
    show();
    expect(lines()).toHaveLength(1);
    expect(screen.queryByText('Kim')).toBeNull();
  });

  it('asks an account with no character to link one', () => {
    show({ players: [] });
    expect(screen.getByText(/^Link your account to a character to see your steps\./)).toBeTruthy();
    expect(screen.getByRole('link').getAttribute('href')).toBe('#/account');
  });

  it('says when a linked character has no steps', () => {
    show({ players: [player('p2')], draft: draft([ours(1, 1046, { groups: ['B'] })]) });
    expect(screen.getByText('You have no steps in this plan.')).toBeTruthy();
  });

  it('has no View as for members', () => {
    show();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it("shows another member's steps in place of the reader's, and back", () => {
    show({ everyone: EVERYONE });
    const viewAs = screen.getByLabelText('View as');
    fireEvent.change(viewAs, { target: { value: 'p3' } });
    expect(lines()).toHaveLength(1);
    expect(screen.getByText('With Group C')).toBeTruthy();
    expect(screen.queryByText('With Group A, Lee')).toBeNull();
    fireEvent.change(viewAs, { target: { value: '' } });
    expect(screen.getByText('With Group A, Lee')).toBeTruthy();
  });

  it('says whose steps are missing when viewing as somebody without any', () => {
    show({ everyone: EVERYONE, draft: draft([ours(1, 1046, { groups: ['A'] })]) });
    fireEvent.change(screen.getByLabelText('View as'), { target: { value: 'p2' } });
    expect(screen.getByText('Lee has no steps in this plan.')).toBeTruthy();
    expect(screen.queryByText('You have no steps in this plan.')).toBeNull();
  });

  it('offers View as to a planner with no character', () => {
    show({ players: [], everyone: EVERYONE });
    expect(screen.getByRole('link')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('View as'), { target: { value: 'p3' } });
    expect(lines()).toHaveLength(1);
    expect(screen.queryByRole('link')).toBeNull();
  });

  const WEEK = draft([1, 3, 5].map((day) => ours(day, 1045 + day, { groups: ['A'] })));
  const marked = () =>
    screen
      .getAllByRole('heading')
      .map((heading) => heading.textContent ?? '')
      .filter((text) => text.includes('Next'));

  it('marks the first day whose launch is still to come', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Day 3 launches at 14:00 UTC on Apr 7: one minute to go.
    vi.setSystemTime(new Date('2027-04-07T13:59:00Z'));
    show({ draft: WEEK });
    expect(marked()).toEqual([expect.stringMatching(/^Day 3, /)]);
  });

  it.each([
    ['2027-04-07T14:01:00Z', /^Day 3, /],
    ['2027-04-07T14:59:00Z', /^Day 3, /],
    ['2027-04-07T15:00:00Z', /^Day 5, /],
  ])('keeps the mark on a day until its launch hour is over (%s)', (at, day) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(at));
    show({ draft: WEEK });
    expect(marked()).toEqual([expect.stringMatching(day)]);
  });

  it('marks nothing once every shown day has launched', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-05-01T00:00:00Z'));
    show({ draft: WEEK });
    expect(screen.getAllByRole('heading')).toHaveLength(3);
    expect(marked()).toEqual([]);
  });

  it('copies coordinates, and says when it could not', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('no'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    show();
    const site = SITES.get(1048);
    fireEvent.click(screen.getByRole('button', { name: `Copy coordinates ${site?.x}:${site?.y}` }));
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(`${site?.x}:${site?.y}`);
    fireEvent.click(screen.getByRole('button', { name: `Copy coordinates ${site?.x}:${site?.y}` }));
    expect(await screen.findByText('Could not copy')).toBeTruthy();
  });

  it('keeps a step whose site has gone, with nothing to copy', () => {
    show({ draft: draft([ours(1, 1, { groups: ['A'] })]) });
    expect(screen.getByText('No longer on the map')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
