import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { RecipientPicker } from './RecipientPicker';

const roster = [
  { player_id: 'a', name: 'Alpha', member_rank: 4, has_account: true, alerts: true },
  { player_id: 'b', name: 'Albert', member_rank: 1, has_account: false, alerts: false },
];

function Harness({ onSubmit }: { onSubmit: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  return (
    <form onSubmit={onSubmit}>
      <RecipientPicker chosen={chosen} onChange={setChosen} roster={roster} />
    </form>
  );
}

describe('RecipientPicker', () => {
  it('offers names as they are typed; Enter adds one without sending the form', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'al' } });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Remove Alpha' })).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not add a member who has no account', () => {
    render(<Harness onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'albert' } });
    fireEvent.click(screen.getByRole('option'));
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });
});
