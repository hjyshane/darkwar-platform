import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Explain } from './Explain';

afterEach(cleanup);

describe('Explain', () => {
  it('starts folded behind one line, with every word still in the page', () => {
    const { container } = render(
      <Explain>
        <p>A dash means not seen yet, not unbuilt.</p>
      </Explain>,
    );
    const details = container.querySelector('details');
    expect(details?.hasAttribute('open')).toBe(false);
    expect(container.querySelector('summary')?.textContent).toBe('ⓘHow to read this');
    // The mark is decoration; the words are the name.
    expect(container.querySelector('.explain-mark')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('A dash means not seen yet, not unbuilt.')).toBeTruthy();
  });

  it('carries a tour anchor when given one', () => {
    const { container } = render(
      <Explain tour="how-counted">
        <p>Counted per day.</p>
      </Explain>,
    );
    expect(container.querySelector('details')?.getAttribute('data-tour')).toBe('how-counted');
  });
});
