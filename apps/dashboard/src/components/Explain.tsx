import type { ReactNode } from 'react';
import { useT } from '../lib/i18n';

/** How a figure is counted, what a dash or a gap means: folded behind one
 * quiet "ⓘ How to read this" line so the figures come first.
 *
 * WHY. The dashboard says plainly what it does not know, and that stays: the
 * text is all still here, word for word, one press away. What changed is that
 * it no longer sits in full above the chart or table it explains, where a
 * reader had to get through a paragraph to reach the numbers (UI review P1-10,
 * 2026-12-04).
 *
 * A native <details>: keyboard and screen readers get a disclosure for free,
 * and a closed one keeps its text in the page for find-in-page. Only for
 * explanations that hold whatever the data is. A message that something is
 * wrong right now (a short capture, a failed read) stays out in the open. */
export function Explain({ children, tour }: { children: ReactNode; tour?: string }) {
  const t = useT();
  return (
    <details className="explain" data-tour={tour}>
      <summary>
        <span aria-hidden="true" className="explain-mark">
          ⓘ
        </span>
        {t('How to read this')}
      </summary>
      <div className="explain-body">{children}</div>
    </details>
  );
}
