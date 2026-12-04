import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Series } from '../lib/series';
import { LineChart } from './LineChart';

/** The legend-click isolation added alongside the ten-hue palette: clicking a
 * legend entry shows only that line and RESCALES the axis to it, clicking it
 * again brings everybody back. Tested at the component level because the
 * look-around build is the only place a chart renders outside production, and
 * its fixtures drift. */

function series(count: number): Series[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `line-${index}`,
    slot: index,
    points: [
      // line-0 lives in single digits; everybody else in the thousands, so
      // isolating line-0 must visibly change the axis labels.
      { t: 1_000, v: index === 0 ? 1 : 1_000 + index * 100 },
      { t: 2_000, v: index === 0 ? 9 : 2_000 + index * 100 },
    ],
  }));
}

function draw(count: number) {
  return render(
    <LineChart
      formatTime={(t) => String(t)}
      formatValue={(v) => String(v)}
      label="test chart"
      series={series(count)}
    />,
  );
}

afterEach(cleanup);

/** Indexing under noUncheckedIndexedAccess: a missing element is a broken
 * test, so it throws rather than teaching every call site about undefined. */
function at(list: HTMLElement[], index: number): HTMLElement {
  const element = list[index];
  if (element === undefined) {
    throw new Error(`no element at ${index} of ${list.length}`);
  }
  return element;
}

describe('LineChart legend isolation', () => {
  it('draws every line with a distinct slot class, past the old six-hue wrap', () => {
    const { container } = draw(8);
    const classes = [...container.querySelectorAll('path.chart-line')].map((p) =>
      [...p.classList].find((c) => c.startsWith('chart-slot-')),
    );
    expect(classes).toHaveLength(8);
    // Slot 6 and 7 used to wrap back to 0 and 1; now every line keeps its own.
    expect(new Set(classes).size).toBe(8);
  });

  it('clicking a legend entry isolates its line and rescales the axis', () => {
    const { container, getAllByRole } = draw(3);
    expect(container.querySelectorAll('path.chart-line')).toHaveLength(3);
    const axisBefore = [...container.querySelectorAll('text.chart-axis')].map((t) => t.textContent);

    const legend = getAllByRole('button').filter((b) => b.className.includes('chart-legend'));
    expect(legend).toHaveLength(3);
    fireEvent.click(at(legend, 0));

    expect(container.querySelectorAll('path.chart-line')).toHaveLength(1);
    expect(at(legend, 0).getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('.chart-legend-dimmed')).toHaveLength(2);
    // line-0 spans 1..9 while the shared extent spanned into the thousands, so
    // the gridline labels must have changed with the isolation.
    const axisAfter = [...container.querySelectorAll('text.chart-axis')].map((t) => t.textContent);
    expect(axisAfter).not.toEqual(axisBefore);
  });

  it('clicking the isolated entry again restores every line', () => {
    const { container, getAllByRole } = draw(3);
    const legend = getAllByRole('button').filter((b) => b.className.includes('chart-legend'));
    fireEvent.click(at(legend, 0));
    fireEvent.click(at(legend, 0));
    expect(container.querySelectorAll('path.chart-line')).toHaveLength(3);
    expect(container.querySelectorAll('.chart-legend-dimmed')).toHaveLength(0);
  });

  it('draws our own average only while a line is isolated', () => {
    const withOurs: Series[] = [
      {
        name: 'ours',
        slot: 0,
        emphasis: true,
        points: [
          { t: 1_000, v: 100 },
          { t: 2_000, v: 300 },
        ],
      },
      {
        name: 'them',
        slot: 1,
        points: [
          { t: 1_000, v: 500 },
          { t: 2_000, v: 700 },
        ],
      },
    ];
    const { container, getAllByRole } = render(
      <LineChart
        formatTime={(t) => String(t)}
        formatValue={(v) => String(v)}
        label="test chart"
        series={withOurs}
      />,
    );
    // Nothing while every line is drawn: our own line IS the comparison then.
    expect(container.querySelector('.chart-own-mean')).toBeNull();

    const legend = getAllByRole('button').filter((b) => b.className.includes('chart-legend'));
    fireEvent.click(at(legend, 1));

    const mean = container.querySelector('.chart-own-mean');
    expect(mean).not.toBeNull();
    // (100 + 300) / 2 — our mean, not the isolated line's.
    expect(mean?.textContent).toContain('200');
  });

  it('clicking a dimmed entry switches the isolation to it directly', () => {
    const { container, getAllByRole } = draw(3);
    const legend = getAllByRole('button').filter((b) => b.className.includes('chart-legend'));
    fireEvent.click(at(legend, 0));
    fireEvent.click(at(legend, 2));
    expect(container.querySelectorAll('path.chart-line')).toHaveLength(1);
    expect(at(legend, 2).getAttribute('aria-pressed')).toBe('true');
    expect(at(legend, 0).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the data table behind the chart', () => {
  it('is hidden by a wrapper, never by a class on the table itself', () => {
    // A table ignores the 1px width .visually-hidden gives it and stands as
    // wide as its cells, which slid the player page sideways on a phone. A
    // div holds the 1px and clips the table.
    const { getByRole } = draw(2);
    const table = getByRole('table', { name: 'test chart' });
    expect(table.classList.contains('visually-hidden')).toBe(false);
    const wrapper = table.parentElement;
    expect(wrapper?.tagName).toBe('DIV');
    expect(wrapper?.classList.contains('visually-hidden')).toBe(true);
    // Still a table to a screen reader: a header per series and a row per time.
    expect(table.querySelectorAll('thead th')).toHaveLength(3);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
  });
});
