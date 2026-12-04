import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../lib/i18n';
import type { Route } from '../../lib/route';
import {
  type Box,
  type Guide,
  SHELL_GUIDE,
  type Side,
  type TourStep,
  clipToViewport,
  dueGuides,
  guidesFor,
  isOnScreen,
  markDone,
  nextStep,
  placeCard,
  readSeen,
  turnOff,
  writeSeen,
} from '../../lib/tour';

/** How long a screen gets to draw the things its guide points at: the page is
 * fetched the first time it is opened, then its data. */
const PROBE_MS = 5000;
const PROBE_EVERY_MS = 200;
/** Once something is found, how long with nothing new before the rest are
 * taken to be absent (a role that does not see them, a tab not open). A guide
 * opened from the button is on a screen already drawn, so it waits less. */
const SETTLE_MS = 1000;
const SETTLE_MANUAL_MS = 300;

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** The element a step points at, or null when none of its anchors is on screen. */
export function findAnchor(step: TourStep): HTMLElement | null {
  const view = viewport();
  for (const name of step.anchor) {
    for (const element of document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)) {
      if (isOnScreen(element.getBoundingClientRect(), view)) return element;
    }
  }
  return null;
}

interface Walk {
  /** The guides that had something on screen: what finishing marks seen. A
   * guide with nothing found stays due, so it is not spent on a screen that
   * had not loaded or on a reader who does not get its elements. */
  guides: Guide[];
  steps: TourStep[];
}

/** Wait for the screen to draw what a run of guides points at, then keep the
 * steps that found something, as one walk. Null when nothing was found. */
function settleSteps(
  run: readonly Guide[],
  signal: AbortSignal,
  settleMs: number,
): Promise<Walk | null> {
  const total = run.reduce((sum, guide) => sum + guide.steps.length, 0);
  return new Promise((resolve) => {
    const started = Date.now();
    let found = -1;
    let changedAt = started;
    const tick = () => {
      if (signal.aborted) return;
      const present = run.map((guide) => ({
        guide,
        steps: guide.steps.filter((step) => findAnchor(step) !== null),
      }));
      const count = present.reduce((sum, entry) => sum + entry.steps.length, 0);
      const now = Date.now();
      if (count !== found) {
        found = count;
        changedAt = now;
      }
      const all = found === total;
      const settled = found > 0 && now - changedAt >= settleMs;
      if (all || settled || now - started >= PROBE_MS) {
        const shown = present.filter((entry) => entry.steps.length > 0);
        resolve(
          shown.length === 0
            ? null
            : {
                guides: shown.map((entry) => entry.guide),
                steps: shown.flatMap((entry) => entry.steps),
              },
        );
        return;
      }
      window.setTimeout(tick, PROBE_EVERY_MS);
    };
    tick();
  });
}

interface Running extends Walk {
  index: number;
  /** Opened from the guide button: no "stop showing these". */
  manual: boolean;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** The first-visit guides: the frame's once, then each screen's the first time
 * it is opened (lib/tour.ts has the steps).
 *
 * The page is dimmed with a hole cut around the element a step describes, and
 * the card sits beside it. The overlay takes the clicks while it is up, so a
 * stray click cannot land on a control under the dimming; Escape, Skip or the
 * last step's Done close it, and closing is what marks a guide seen. Leaving
 * the screen first closes it unfinished, and it is still due next time.
 *
 * `replay` going up opens the current screen's guide again (the frame's on a
 * screen with none), whether or not it was seen. */
export function Tour({ route, replay }: { route: Route; replay: number }) {
  const t = useT();
  const [running, setRunning] = useState<Running | null>(null);
  const queue = useRef<{ runs: Guide[][]; manual: boolean }>({ runs: [], manual: false });
  const probe = useRef<AbortController | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const advance = useCallback(async (): Promise<void> => {
    const signal = probe.current?.signal;
    const run = queue.current.runs.shift();
    if (run === undefined || signal === undefined || signal.aborted) {
      returnFocus.current?.focus({ preventScroll: true });
      returnFocus.current = null;
      return;
    }
    const { manual } = queue.current;
    const walk = await settleSteps(run, signal, manual ? SETTLE_MANUAL_MS : SETTLE_MS);
    if (signal.aborted) return;
    if (walk === null) {
      // Asked for, and this screen's guide has nothing on screen to point at
      // (a role that sees none of it): the frame's, rather than nothing.
      if (manual && !run.includes(SHELL_GUIDE) && queue.current.runs.length === 0) {
        queue.current.runs.push([SHELL_GUIDE]);
      }
      return advance();
    }
    if (returnFocus.current === null && document.activeElement instanceof HTMLElement) {
      returnFocus.current = document.activeElement;
    }
    setRunning({ ...walk, index: 0, manual });
  }, []);

  const open = useCallback(
    (runs: Guide[][], manual: boolean) => {
      probe.current?.abort();
      probe.current = new AbortController();
      queue.current = { runs: [...runs], manual };
      setRunning(null);
      void advance();
    },
    [advance],
  );

  // Arriving at a screen: whatever is still due opens by itself.
  useEffect(() => {
    open(dueGuides(readSeen(), route), false);
    return () => probe.current?.abort();
  }, [route, open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `replay` is the trigger
  useEffect(() => {
    if (replay === 0) return;
    const own = guidesFor(route);
    open([own.length > 0 ? own : [SHELL_GUIDE]], true);
  }, [replay]);

  const finish = (how: 'done' | 'off') => {
    if (running !== null) {
      const seen = running.guides.reduce(markDone, readSeen());
      writeSeen(how === 'off' ? turnOff(seen) : seen);
    }
    setRunning(null);
    if (how === 'off') queue.current.runs = [];
    // The screen's own guide, when this was the frame's.
    void advance();
  };

  if (running === null) return null;
  return createPortal(
    <TourCard
      key={running.guides.map((guide) => guide.id).join(' ')}
      onBack={() =>
        setRunning((current) =>
          current === null ? null : { ...current, index: Math.max(0, current.index - 1) },
        )
      }
      onFinish={finish}
      onNext={() =>
        setRunning((current) => {
          if (current === null) return null;
          const next = nextStep(current.index, current.steps.length);
          return next === null ? current : { ...current, index: next };
        })
      }
      running={running}
      t={t}
    />,
    document.body,
  );
}

function TourCard({
  running,
  onNext,
  onBack,
  onFinish,
  t,
}: {
  running: Running;
  onNext: () => void;
  onBack: () => void;
  onFinish: (how: 'done' | 'off') => void;
  t: ReturnType<typeof useT>;
}) {
  const { steps, index, manual } = running;
  const step = steps[index] as TourStep;
  const last = nextStep(index, steps.length) === null;
  const card = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [hole, setHole] = useState<Box | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number; side: Side } | null>(null);
  const ids = useId();

  // Bring the element into view once, then follow it: the page may still be
  // settling (a table filling in pushes things down), and the reader may
  // scroll underneath the dimming. Measured before the first paint, so a step
  // never flashes the whole page dark before its hole is cut.
  useLayoutEffect(() => {
    const target = findAnchor(step);
    if (target !== null) {
      const box = target.getBoundingClientRect();
      const view = viewport();
      if (box.top < 0 || box.top + box.height > view.height) {
        target.scrollIntoView?.({
          block: box.height > view.height * 0.6 ? 'start' : 'center',
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      }
    }
    const read = () => {
      const element = findAnchor(step);
      const next =
        element === null ? null : clipToViewport(element.getBoundingClientRect(), viewport());
      setHole((current) =>
        current !== null &&
        next !== null &&
        current.left === next.left &&
        current.top === next.top &&
        current.width === next.width &&
        current.height === next.height
          ? current
          : next,
      );
    };
    read();
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    const timer = window.setInterval(measure, 250);
    window.addEventListener('scroll', measure, { capture: true, passive: true });
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(timer);
      window.removeEventListener('scroll', measure, { capture: true });
      window.removeEventListener('resize', measure);
    };
  }, [step]);

  // The card is measured where it was drawn, then placed beside the hole.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step is new text, so a new size
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null) return;
    const size = { width: element.offsetWidth, height: element.offsetHeight };
    const next = placeCard(hole, size, viewport());
    setPlace((current) =>
      current !== null &&
      current.left === next.left &&
      current.top === next.top &&
      current.side === next.side
        ? current
        : next,
    );
  }, [hole, step]);

  // Each step takes the focus afresh, once the card is shown: it is drawn
  // hidden until placed, and a browser will not focus a hidden button — the
  // focus would stay on the page, where Enter presses whatever had it.
  const shown = place !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step takes the focus again
  useEffect(() => {
    if (shown) primary.current?.focus({ preventScroll: true });
  }, [index, shown]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // No key reaches the page under the guide. Its shortcuts listen on
      // window too, and this listener runs first (capture): Ctrl K would
      // otherwise open the palette beneath the dimming and take the typing.
      // Only propagation stops — a focused card button still answers Enter.
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        onFinish('done');
      } else if (event.key === 'ArrowRight' && !last) {
        event.preventDefault();
        onNext();
      } else if (event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault();
        onBack();
      } else if (event.key === 'Tab' && card.current !== null) {
        // Focus stays on the card while the page under it is out of reach.
        const controls = [...card.current.querySelectorAll<HTMLElement>('button')];
        const first = controls[0];
        const end = controls[controls.length - 1];
        if (first === undefined || end === undefined) return;
        const at = document.activeElement;
        if (!card.current.contains(at)) {
          event.preventDefault();
          first.focus();
        } else if (event.shiftKey && at === first) {
          event.preventDefault();
          end.focus();
        } else if (!event.shiftKey && at === end) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [index, last, onBack, onFinish, onNext]);

  return (
    <div className="tour-layer">
      {/* Takes the clicks meant for the dimmed page. */}
      <div aria-hidden="true" className="tour-blocker" />
      {hole === null ? (
        <div aria-hidden="true" className="tour-dim" />
      ) : (
        <div
          aria-hidden="true"
          className="tour-hole"
          style={{ left: hole.left, top: hole.top, width: hole.width, height: hole.height }}
        />
      )}
      <dialog
        aria-describedby={`${ids}-body`}
        aria-labelledby={`${ids}-title`}
        aria-modal="true"
        className="tour-card"
        data-side={place?.side}
        open
        ref={card}
        style={
          place === null
            ? { left: 0, top: 0, visibility: 'hidden' }
            : { left: place.left, top: place.top }
        }
      >
        {steps.length > 1 && (
          <p className="tour-count">
            {t('{step} of {steps}', { step: index + 1, steps: steps.length })}
          </p>
        )}
        <h2 className="tour-title" id={`${ids}-title`}>
          {t(step.title)}
        </h2>
        <p className="tour-body" id={`${ids}-body`}>
          {t(step.body)}
        </p>
        <div className="tour-actions">
          {!last && (
            <button className="linklike" onClick={() => onFinish('done')} type="button">
              {t('Skip')}
            </button>
          )}
          <span className="tour-spacer" />
          {index > 0 && (
            <button onClick={onBack} type="button">
              {t('Back')}
            </button>
          )}
          <button
            className="primary"
            onClick={() => (last ? onFinish('done') : onNext())}
            ref={primary}
            type="button"
          >
            {last ? t('Done') : t('Next')}
          </button>
        </div>
        {!manual && (
          <button className="linklike tour-off" onClick={() => onFinish('off')} type="button">
            {t('Stop showing these guides')}
          </button>
        )}
      </dialog>
    </div>
  );
}
