import { useContext, useId, useState } from 'react';
import { useT } from '../lib/i18n';
import {
  type Extent,
  type Point,
  type Series,
  areaPaths,
  axisInverted,
  extents,
  linePath,
  mergedTimes,
  nearestIndex,
  onAxis,
  readingAt,
  scaleX,
  scaleY,
  ticks,
  wholeNumbers,
} from '../lib/series';
import { ChartWidth } from './ChartFlow';
import { Explain } from './Explain';

/** A line chart, in SVG, with no charting library.
 *
 * Not austerity — the CSP on the deployed page forbids external hosts, the
 * landing budget is 150kb of JS, and every runtime this needs (`extents`,
 * `linePath`, `ticks`) is a dozen lines in `lib/series.ts` with tests on it.
 * A library would add a bundle, a theme adapter and a second styling language
 * to solve arithmetic that is already solved.
 *
 * Two ways to move the crosshair, both setting ONE index into the merged
 * timeline, so the crosshair, the dots and the readout can never disagree:
 * hovering the plot, and a range slider under it.
 *
 * The slider is not a fallback. A `tabIndex` on the SVG is what this had first,
 * and it is the wrong shape twice over — the element has `role="img"`, which is
 * not focusable in any accessibility tree, and a phone has no hover at all, so
 * the exact figures would have been mouse-only. A range input is a real control
 * that arrow keys, screen readers and thumbs all already understand.
 *
 * The series carry a palette SLOT rather than a colour, so the hues stay in CSS
 * and follow the theme. Below the plot there is a real table of the same
 * numbers, visually hidden — a chart is an image, and an image is not a fact
 * anybody can read with a screen reader.
 */
export interface LineChartProps {
  series: Series[];
  /** What the whole chart is of. Becomes the accessible name. */
  label: string;
  /** Formats a value on the LEFT axis. The chart never guesses: 4,350,390 as
   * "4.35M" is right for power and wrong for a tower level. */
  formatValue: (value: number) => string;
  /** Formats a value on the right axis. Required in practice whenever a series
   * sets `axis: 'right'` — that axis exists because the two quantities are
   * different, so one formatter for both would defeat the purpose. Falls back to
   * `formatValue` rather than throwing. */
  formatRight?: (value: number) => string;
  /** Formats a moment for the axis and the readout. */
  formatTime: (t: number) => string;
  height?: number;
  /** How to read the chart, folded behind ⓘ at the end of the legend. For
   * "captured when somebody opened the board, so the gaps are ours and not
   * theirs". */
  note?: string;
}

export function LineChart({
  series,
  label,
  formatValue,
  formatRight,
  formatTime,
  height = 220,
  note,
}: LineChartProps) {
  const t = useT();
  const clipId = useId();
  const [active, setActive] = useState<number | null>(null);

  // One line, isolated by clicking its legend entry; clicking it again brings
  // the rest back. Held as the series NAME rather than an index, so a chart
  // whose series change under it (a sort re-picking alliances) cannot isolate
  // the wrong line — a stale name just means nothing is isolated.
  const width = useContext(ChartWidth);
  const [only, setOnly] = useState<string | null>(null);
  const isolated = only !== null && series.some((line) => line.name === only) ? only : null;
  // Everything the axes, extents and paths see. The legend and the hidden
  // table deliberately keep ALL series: the legend is how you leave isolation,
  // and a screen reader should not lose columns because a line is hidden.
  const visible = isolated === null ? series : series.filter((line) => line.name === isolated);

  const left = onAxis(visible, 'left');
  const right = onAxis(visible, 'right');
  const rightFormat = formatRight ?? formatValue;

  const box = {
    width,
    height,
    // Left room enough for a formatted power figure; bottom for one row of
    // dates. Hard-coded rather than measured: measuring text means a layout
    // pass per render, and the two formatters here produce short strings.
    //
    // The right gutter opens up only when something is measured against it, so a
    // single-axis chart does not carry an empty margin.
    padLeft: 64,
    padRight: right.length > 0 ? 60 : 12,
    padTop: 12,
    padBottom: 28,
  };

  // One extent per axis, over the VISIBLE lines only — which is what makes
  // isolating a line rescale the axis to fit it. Sharing one extent would put
  // a 17-billion total and a 180-million mean on the same scale, which is the
  // whole thing two axes fix.
  const range = extents(left.length > 0 ? left : visible);
  const rightRange = right.length > 0 ? extents(right) : null;
  const leftInverted = axisInverted(left);
  const rightInverted = axisInverted(right);
  // Ranks, member counts and "how many reached level 35" are whole numbers, and a
  // fractional gridline on them is both meaningless and — once the formatter
  // rounds it — a duplicate label. Read off the DATA rather than declared by each
  // caller: every series that is whole is whole, and a chart cannot forget to say
  // so. A single axis of 1 to 2 is where it showed: gridlines 1, 1.5, 2 printed
  // "1", "2", "2".
  const leftStep = wholeNumbers(left.length > 0 ? left : visible) ? 1 : 0;
  const rightStep = wholeNumbers(right) ? 1 : 0;
  const times = mergedTimes(visible);
  // Clamped, because isolating a line can shrink the merged timeline while the
  // cursor index was set against the longer one.
  const activeIndex = active === null ? null : Math.min(active, times.length - 1);
  const activeTime = activeIndex === null ? null : (times[activeIndex] ?? null);

  // Which axis a line belongs to, resolved once so the path, the dots and the
  // readout cannot disagree about it.
  //
  // Takes the left extent as an argument for the same reason `pick` does: the
  // null check below is what makes it non-null, and a closure reading it from
  // above has forgotten that narrowing by the time it runs.
  function axisOf(line: Series, y: Extent): { y: Extent; invert: boolean } {
    return (line.axis ?? 'left') === 'right' && rightRange !== null
      ? { y: rightRange.y, invert: rightInverted }
      : { y, invert: leftInverted };
  }

  // The cursor arrives as a fraction of the rendered width; the plot lives in
  // viewBox units and is inset by the axis gutter, so it has to go back through
  // both before it means a time.
  //
  // Takes the extent as an argument rather than closing over it: the null check
  // below is what makes it non-null, and a closure reads it after that narrowing
  // has been forgotten.
  function pick(widthFraction: number, x: { min: number; max: number }): void {
    const plotWidth = box.width - box.padLeft - box.padRight;
    const offset = widthFraction * box.width - box.padLeft;
    const t = x.min + (offset / plotWidth) * (x.max - x.min);
    const stops: Point[] = times.map((time) => ({ t: time, v: 0 }));
    setActive(nearestIndex(stops, t));
  }

  if (range === null) {
    return (
      <p className="empty">
        Nothing to plot yet — every reading in this range is missing its value.
      </p>
    );
  }

  // OUR OWN AVERAGE, drawn only while one line is isolated.
  //
  // Isolating a rival answers "what did they do"; the question underneath it is
  // "compared to us", and the whole-chart view answers that by having our line
  // in it. Once everything else is hidden there is nothing left to compare
  // against, so the emphasised series (`emphasis` is how a caller marks ours)
  // contributes its mean as a reference. A chart with no emphasised series —
  // the player pages — gets nothing, which is correct rather than a fallback.
  const ownValues =
    isolated === null
      ? []
      : series
          .filter((line) => line.emphasis === true && (line.axis ?? 'left') !== 'right')
          .flatMap((line) => line.points.map((point) => point.v))
          .filter((value): value is number => value !== null);
  const ownMean =
    ownValues.length > 0
      ? ownValues.reduce((sum, value) => sum + value, 0) / ownValues.length
      : null;

  return (
    <figure className="chart">
      {/* No tabIndex and no key handler: the slider below is the control. The
          crosshair is deliberately NOT cleared when the pointer leaves — with
          two inputs driving one index, clearing on mouseleave would wipe a
          position the reader had just set with the slider. */}
      <svg
        aria-label={label}
        className="chart-svg"
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          pick((event.clientX - rect.left) / rect.width, range.x);
        }}
        role="img"
        viewBox={`0 0 ${box.width} ${box.height}`}
      >
        <defs>
          {/* Values outside the extent cannot happen, but a rounding error at
              the edge drawing half a pixel into the axis label looks like a
              bug in the data. */}
          <clipPath id={clipId}>
            <rect
              height={box.height - box.padTop - box.padBottom}
              width={box.width - box.padLeft - box.padRight}
              x={box.padLeft}
              y={box.padTop}
            />
          </clipPath>
        </defs>

        {/* Gridlines come from the LEFT axis only. Drawing both sets would put
            two unrelated grids over each other and neither would be readable —
            the right axis gets labels against the same lines it does not own,
            which is the ordinary convention for a twin-axis chart. */}
        {ticks(range.y, 4, leftStep).map((value) => {
          const y = scaleY(value, range.y, box, leftInverted);
          return (
            <g key={`y${value}`}>
              <line
                className="chart-grid"
                x1={box.padLeft}
                x2={box.width - box.padRight}
                y1={y}
                y2={y}
              />
              <text className="chart-axis" dy="0.32em" textAnchor="end" x={box.padLeft - 8} y={y}>
                {formatValue(value)}
              </text>
            </g>
          );
        })}

        {rightRange !== null &&
          ticks(rightRange.y, 4, rightStep).map((value) => (
            <text
              key={`r${value}`}
              className="chart-axis"
              dy="0.32em"
              x={box.width - box.padRight + 8}
              y={scaleY(value, rightRange.y, box, rightInverted)}
            >
              {rightFormat(value)}
            </text>
          ))}

        {/* Which line is which, in words. Two unlabelled scales are worse than
            one: the reader cannot tell which number belongs to which line, and
            the colours only help once you already know.

            THE LEFT LABEL IS ALWAYS DRAWN NOW. It used to be conditional on there
            being a right axis, so a single-axis chart naming four lines — the four
            hero and pet ranks — named none of them and left colour as the only
            way to tell them apart. Colour is never the only signal here (NFR-011),
            and that was the chart where naming matters most. */}
        <text className="chart-axis" x={4} y={box.padTop - 2}>
          {left.map((line) => line.name).join(' · ')}
          {leftInverted ? ` ${t('(up is better)')}` : ''}
        </text>
        {right.length > 0 && (
          <text className="chart-axis" textAnchor="end" x={box.width - 4} y={box.padTop - 2}>
            {right.map((line) => line.name).join(' · ')}
            {rightInverted ? ` ${t('(up is better)')}` : ''}
          </text>
        )}

        {/* Two labels, not a tick per capture. The x axis exists to say what
            range you are looking at; the exact moment of a reading comes from
            the readout, where there is room for it. */}
        <text className="chart-axis" x={box.padLeft} y={box.height - 8}>
          {formatTime(range.x.min)}
        </text>
        <text
          className="chart-axis"
          textAnchor="end"
          x={box.width - box.padRight}
          y={box.height - 8}
        >
          {formatTime(range.x.max)}
        </text>

        <g clipPath={`url(#${clipId})`}>
          {activeTime !== null && (
            <line
              className="chart-crosshair"
              x1={scaleX(activeTime, range.x, box)}
              x2={scaleX(activeTime, range.x, box)}
              y1={box.padTop}
              y2={box.height - box.padBottom}
            />
          )}
          {ownMean !== null && (
            <g className="chart-own-mean">
              <line
                x1={box.padLeft}
                x2={box.width - box.padRight}
                y1={scaleY(ownMean, range.y, box, leftInverted)}
                y2={scaleY(ownMean, range.y, box, leftInverted)}
              />
              {/* Named, because a dashed line nobody can identify is noise. */}
              <text dy="-4" x={box.padLeft + 4} y={scaleY(ownMean, range.y, box, leftInverted)}>
                our average {formatValue(ownMean)}
              </text>
            </g>
          )}
          {/* Fill under the one line the chart is ABOUT: ours, or the single line
              left after isolating. Under five lines it is a stack of overlapping
              colour; under a rank axis (up is better) the base would mean
              "worst". Neither is drawn. */}
          {visible
            .filter(
              (line) =>
                (line.emphasis === true || visible.length === 1) &&
                axisOf(line, range.y).invert === false,
            )
            .map((line) => {
              const { y, invert } = axisOf(line, range.y);
              return (
                <g key={`fill-${line.name}`} className={`chart-slot-${line.slot % 10}`}>
                  {areaPaths(line.points, range.x, y, box, invert).map((d) => (
                    <path key={d} className="chart-area" d={d} />
                  ))}
                </g>
              );
            })}
          {visible.map((line) => {
            const { y, invert } = axisOf(line, range.y);
            return (
              <path
                key={line.name}
                className={`chart-line chart-slot-${line.slot % 10}${line.emphasis ? ' chart-emphasis' : ''}${(line.axis ?? 'left') === 'right' ? ' chart-right-axis' : ''}`}
                d={linePath(line.points, range.x, y, box, invert)}
              />
            );
          })}
          {/* NO DOTS. Not one per capture, and not one at the cursor either.

              A dot per capture drew the SCHEDULE rather than the data: the boards
              are read whenever somebody opens them, so the dots bunched where the
              collector was busy and thinned out where it was not, and the eye read
              that rhythm as something the alliance had done.

              The single dot at the cursor that replaced them had a subtler version
              of the same fault — it appeared and vanished as the cursor moved,
              because only the line captured at that exact moment had a reading
              there, so the dot flickered between series and looked like the data
              jumping. The crosshair says where you are and the readout below says
              what every line reads there, which is the job the dot was doing badly.

              A gap still breaks the line (linePath), so a missing capture stays
              visible as a gap. */}
        </g>
      </svg>

      {/* One reading per step, not a time scale: the captures are irregular, so
          a slider over milliseconds would spend most of its travel in the gaps
          between them. `aria-valuetext` is what makes it speak the moment rather
          than "7 of 12". */}
      {times.length > 1 && (
        <label className="chart-scrub">
          <span className="visually-hidden">{t('Reading to read off {label}', { label })}</span>
          <input
            aria-valuetext={activeTime === null ? t('none selected') : formatTime(activeTime)}
            max={times.length - 1}
            min={0}
            onChange={(event) => setActive(Number(event.target.value))}
            step={1}
            type="range"
            value={activeIndex ?? 0}
          />
        </label>
      )}

      {/* EVERY LINE, ALWAYS — with or without a cursor.
       *
       * This used to print only the lines that had a reading at the cursor's exact
       * moment, which meant the legend changed length as the cursor moved and
       * often listed one line out of five. That is the moment you most need to
       * know which colour is which, and it was the moment the answer disappeared.
       *
       * A line with no reading AT the cursor shows its nearest one, marked `≈`
       * with the moment it was really taken in the title. Not silence, which
       * hides a line, and not a dash, which claims we looked and found nothing:
       * the boards are read whenever somebody opens them, so two lines sharing a
       * moment is the exception rather than the rule. A line with no reading
       * anywhere is the only dash. */}
      <figcaption>
        <div className="chart-readout">
          <strong>
            {activeTime === null
              ? t('Latest reading — hover the chart, or drag the slider.')
              : formatTime(activeTime)}
          </strong>
          {/* Said once, in words. The legend entries look like the text they
              always were, so nothing about them announces that they are now
              controls — and an interaction nobody discovers is one that does
              not exist. */}
          {series.length > 1 && (
            <span className="chart-hint">
              {isolated === null
                ? t('Click a name below to show only that line')
                : t('Showing one line — click its name again for all of them')}
            </span>
          )}
          {series.map((line) => {
            const reading = readingAt(line.points, activeTime);
            const format = (line.axis ?? 'left') === 'right' ? rightFormat : formatValue;
            const dimmed = isolated !== null && line.name !== isolated;
            return (
              // A BUTTON, because the legend is now the control that isolates a
              // line: click one to see only it (the axis rescales to fit), click
              // it again for everybody. The other entries stay rendered and
              // clickable while dimmed — they are how you switch lines without
              // going back through "all" first.
              <button
                key={line.name}
                aria-pressed={line.name === isolated}
                className={`chart-legend chart-slot-${line.slot % 10}${dimmed ? ' chart-legend-dimmed' : ''}`}
                onClick={() => setOnly((current) => (current === line.name ? null : line.name))}
                title={
                  line.name === isolated
                    ? t('Showing only this line. Press to show every line again.')
                    : t('Press to show only this line.')
                }
                type="button"
              >
                {line.name}{' '}
                {reading === null ? (
                  <span title={t('Never observed in this range')}>—</span>
                ) : reading.exact ? (
                  format(reading.v)
                ) : (
                  <span title={t('Nearest reading, taken {time}', { time: formatTime(reading.t) })}>
                    ≈{format(reading.v)}
                  </span>
                )}
              </button>
            );
          })}
          {/* It used to stand in for the readout's headline, in bold, until
              the cursor moved: a paragraph between the reader and the lines.
              Now it waits at the end of the legend (UI review P1-10). */}
          {note && (
            <Explain>
              <p>{note}</p>
            </Explain>
          )}
        </div>
      </figcaption>

      {/* The same numbers as a table, for anything that cannot read an SVG.
          One column per series; rows in time order.

          Hidden by a wrapper, not by putting the class on the table: a table
          is never narrower than its cells whatever width it is given, so a
          "1px" table of dates and figures stood 500-1,100px wide off the
          chart's edge and slid the player page sideways on a phone. A div
          honours the 1px and its overflow clips what is inside. */}
      <div className="visually-hidden">
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">{t('When')}</th>
              {series.map((line) => (
                <th key={line.name} scope="col">
                  {line.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((time) => (
              <tr key={time}>
                <th scope="row">{formatTime(time)}</th>
                {series.map((line) => {
                  const at = line.points.find((point) => point.t === time);
                  const format = (line.axis ?? 'left') === 'right' ? rightFormat : formatValue;
                  return (
                    <td key={line.name}>
                      {at === undefined || at.v === null ? t('not observed') : format(at.v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
