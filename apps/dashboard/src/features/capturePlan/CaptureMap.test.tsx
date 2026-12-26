// The season map of the capture plan: what each mark says, what can be tapped,
// and that dragging the map never plans a site.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaptureMap } from './CaptureMap';
import type { Step, Verdict } from './checks';
import { siteAt } from './labels';
import { SITES, type Site, baseArea } from './sites';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const all = [...SITES.values()];
const must = (site: Site | undefined): Site => {
  if (!site) throw new Error('no such site');
  return site;
};
const home = must(all.find((s) => s.camp === 1 && s.kind === 'outpost'));
const other = must(all.find((s) => s.camp === 2 && s.kind === 'outpost'));
const sharedPass = (opens: number) =>
  must(all.find((s) => s.kind === 'pass' && s.camp === null && s.opens === opens));
const campPass = (camp: number) => must(all.find((s) => s.kind === 'pass' && s.camp === camp));

const step = (site: Site, day: number, takenBy: Step['takenBy'] = 'us'): Step => ({
  siteId: site.id,
  day,
  takenBy,
  groups: [],
  people: [],
});

function show(props: Partial<Parameters<typeof CaptureMap>[0]> = {}) {
  const onTap = vi.fn();
  const view = render(
    <CaptureMap
      attackable={new Set()}
      camp={1}
      day={3}
      onTap={onTap}
      selected={null}
      sites={SITES}
      steps={[]}
      verdicts={new Map()}
      {...props}
    />,
  );
  const mark = (site: Site) => view.container.querySelector(`[data-site="${site.id}"]`) as Element;
  const buttons = () => view.container.querySelectorAll('svg [role="button"]');
  return { ...view, onTap, mark, buttons };
}

const name = (site: Site) => `Outpost Lv.1 ${siteAt(site)}`;

/** jsdom has no PointerEvent and would drop where the pointer is. */
const point = (on: Element, type: string, x: number) =>
  fireEvent(on, new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0 }));

describe('CaptureMap', () => {
  it('makes every site that can be planned a button, and nothing else', () => {
    expect(show().buttons()).toHaveLength(408);
  });

  it('names a planned site with its day, who takes it and what is wrong', () => {
    const verdicts = new Map<number, Verdict>([[home.id, { level: 'problem', reason: 'no-link' }]]);
    show({ steps: [step(home, 3), step(other, 2, 'ally')], verdicts });

    expect(
      screen.getByLabelText(`${name(home)}, Day 3, Not next to land our camp holds by then`),
    ).toBeTruthy();
    expect(screen.getByLabelText(`${name(other)}, Day 2, Ally takes it`)).toBeTruthy();
  });

  it('taps a site by click, Enter or Space', () => {
    const { onTap } = show();
    const button = screen.getByLabelText(name(home));

    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyDown(button, { key: 'a' });

    expect(onTap.mock.calls).toEqual([[home.id], [home.id], [home.id]]);
    expect(button.getAttribute('tabindex')).toBe('0');
  });

  it('does not tap a pass or a temple', () => {
    const { onTap, mark } = show();
    fireEvent.click(mark(sharedPass(8)));
    fireEvent.click(mark(must(all.find((s) => s.kind === 'temple'))));
    expect(onTap).not.toHaveBeenCalled();
  });

  it('does not plan a site the map was dragged from', () => {
    const { onTap } = show();
    const button = screen.getByLabelText(name(home));

    point(button, 'pointerdown', 100);
    point(button, 'pointermove', 140);
    point(button, 'pointerup', 140);
    fireEvent.click(button);
    expect(onTap).not.toHaveBeenCalled();

    point(button, 'pointerdown', 100);
    point(button, 'pointerup', 100);
    fireEvent.click(button);
    expect(onTap).toHaveBeenCalledWith(home.id);
  });

  it('numbers our and allied marks by day and fades the later ones', () => {
    const { mark } = show({ steps: [step(home, 3), step(other, 9, 'ally')] });

    expect(mark(home).textContent).toBe('3');
    expect(mark(home).classList.contains('capture-site--us')).toBe(true);
    expect(mark(home).classList.contains('capture-site--later')).toBe(false);
    expect(mark(other).textContent).toBe('9');
    expect(mark(other).classList.contains('capture-site--ally')).toBe(true);
    expect(mark(other).classList.contains('capture-site--later')).toBe(true);
  });

  it('gives a problem its own mark, and outlines what can be attacked', () => {
    const verdicts = new Map<number, Verdict>([[home.id, { level: 'problem', reason: 'no-link' }]]);
    const { mark } = show({ steps: [step(home, 3)], verdicts, attackable: new Set([other.id]) });

    expect(mark(home).querySelector('.capture-site__problem')?.textContent).toBe('!');
    expect(mark(other).querySelector('.capture-site__problem')).toBeNull();
    expect(mark(other).classList.contains('capture-site--attackable')).toBe(true);
  });

  it('says last, in its name, that a site can be attacked', () => {
    show({ steps: [step(other, 9)], attackable: new Set([home.id, other.id]) });

    expect(screen.getByLabelText(`${name(home)}, Can attack this day`)).toBeTruthy();
    expect(screen.getByLabelText(`${name(other)}, Day 9, Can attack this day`)).toBeTruthy();
    expect(screen.getAllByLabelText(/Can attack this day$/)).toHaveLength(2);
  });

  it('taps once however long Enter or Space is held', () => {
    const { onTap } = show();
    const button = screen.getByLabelText(name(home));

    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    // Still swallowed, or a held Space would scroll the page.
    expect(fireEvent.keyDown(button, { key: ' ', repeat: true })).toBe(false);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('fades a later day without fading its problem mark', () => {
    const style = document.createElement('style');
    style.textContent = readFileSync(
      join(process.cwd(), 'src', 'features', 'capturePlan', 'capturePlan.css'),
      'utf8',
    );
    document.head.append(style);
    const verdicts = new Map<number, Verdict>([[home.id, { level: 'problem', reason: 'no-link' }]]);
    const { mark } = show({ steps: [step(home, 9)], verdicts });
    const faded = (from: Element | null): boolean =>
      from !== null && (getComputedStyle(from).opacity === '0.45' || faded(from.parentElement));

    expect(faded(mark(home).querySelector('.capture-site__shape'))).toBe(true);
    expect(faded(mark(home).querySelector('.capture-site__number'))).toBe(true);
    expect(faded(mark(home).querySelector('.capture-site__problem circle'))).toBe(false);
    style.remove();
  });

  it('opens a pass for our camp only: common ones and our own', () => {
    const { mark } = show({ day: campPass(1).opens });
    const open = (site: Site) => mark(site).classList.contains('capture-pass--open');

    expect(open(campPass(1))).toBe(true);
    expect(open(campPass(2))).toBe(false);
    expect(open(sharedPass(30))).toBe(false);
  });

  it('draws nothing for a step whose site is not on the map', () => {
    const steps: Step[] = [{ siteId: -1, day: 1, takenBy: 'us', groups: [], people: [] }];
    expect(show({ steps }).buttons()).toHaveLength(408);
  });

  it('goes to our base and back to the whole map', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000);
    const { container } = show();
    const sheet = container.querySelector('.pan-map__sheet') as HTMLElement;
    const base = all.filter((s) => s.area === baseArea(SITES, 1));
    const xs = base.map((s) => s.x);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;

    fireEvent.click(screen.getByRole('button', { name: 'Our base' }));
    expect(sheet.style.width).toBe('250%');
    // Camp 1 is at the top edge, so the window stops there.
    expect(sheet.style.transform).toBe(`translate(${500 - x * 2.5}px, 0px)`);

    fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    expect(sheet.style.width).toBe('100%');
    expect(sheet.style.transform).toBe('translate(0px, 0px)');
  });
});
