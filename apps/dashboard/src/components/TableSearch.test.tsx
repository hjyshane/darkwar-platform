import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TableSearch } from './TableSearch';

afterEach(cleanup);

function count(props: { value: string; shown: number; filtered?: boolean }) {
  const { container } = render(
    <TableSearch label="Search" onChange={() => {}} total={4} unit="members" {...props} />,
  );
  return container.querySelector('output')?.textContent;
}

describe('TableSearch', () => {
  it('gives the total while nothing narrows the table', () => {
    expect(count({ value: '', shown: 4 })).toBe('4 members');
  });

  it('gives what survived a search', () => {
    expect(count({ value: 'be', shown: 1 })).toBe('1 of 4 members');
  });

  // Chips beside the box narrowed it to two; "4 members" would be the absence
  // of a filter reading as fact.
  it('gives what survived other filters with the box empty', () => {
    expect(count({ value: '', shown: 2, filtered: true })).toBe('2 of 4 members');
  });
});
