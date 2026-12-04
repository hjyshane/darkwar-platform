import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClaimDialog } from './ClaimDialog';
import type { GiftCode, GiftMember } from './data';

// Made-up codes and player: nothing real in this file.
function code(code_id: string, name: string): GiftCode {
  return {
    code_id,
    code: name,
    status: 'working',
    source: 'officer',
    first_seen_at: '2026-12-01T00:00:00Z',
    checked_at: null,
    members: 10,
    queued: 0,
    running: 0,
    done: 0,
    already: 0,
    failed: 0,
    other: 0,
  };
}

function member(claims: Record<string, string>): GiftMember {
  return {
    game_uid: 1100000000000579,
    name: 'Duck',
    excluded: false,
    claims,
    extra: false,
    has_key: true,
    key_expired: false,
    auto_claim: false,
    key_store: 'global',
    rank: 3,
  };
}

const CODES = [code('a', 'FROST2'), code('b', 'MAPLE3'), code('c', 'SNOW1')];

function show(claims: Record<string, string>, over: { error?: string | null } = {}) {
  const onClaim = vi.fn();
  const onClose = vi.fn();
  render(
    <ClaimDialog
      member={member(claims)}
      codes={CODES}
      busy={false}
      error={over.error ?? null}
      onClaim={onClaim}
      onClose={onClose}
    />,
  );
  return { onClaim, onClose };
}

function box(name: string): HTMLInputElement {
  return screen.getByRole('checkbox', { name: new RegExp(name) }) as HTMLInputElement;
}

afterEach(() => {
  cleanup();
});

describe('ClaimDialog', () => {
  it('opens as a dialog named for the player', () => {
    show({});
    expect(screen.getByRole('dialog', { name: 'Claim for Duck' })).toBeTruthy();
  });

  it('ticks every code that can still be queued, and claims them all in one press', () => {
    const { onClaim } = show({});
    expect(box('FROST2').checked).toBe(true);
    expect(box('MAPLE3').checked).toBe(true);
    expect(box('SNOW1').checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Claim 3 codes' }));
    expect(onClaim).toHaveBeenCalledWith(['a', 'b', 'c']);
  });

  it('claims only the codes left ticked', () => {
    const { onClaim } = show({});
    fireEvent.click(box('MAPLE3'));
    fireEvent.click(box('SNOW1'));
    fireEvent.click(screen.getByRole('button', { name: 'Claim 1 code' }));
    expect(onClaim).toHaveBeenCalledWith(['a']);
  });

  it('shows a code received or on its way but does not let it be ticked; a failed one can be', () => {
    const { onClaim } = show({ a: 'done', b: 'queued', c: 'failed' });
    expect(box('FROST2').disabled).toBe(true);
    expect(box('FROST2').checked).toBe(false);
    expect(box('MAPLE3').disabled).toBe(true);
    expect(screen.getByText('received')).toBeTruthy();
    expect(screen.getByText('waiting')).toBeTruthy();
    expect(box('SNOW1').checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Claim 1 code' }));
    expect(onClaim).toHaveBeenCalledWith(['c']);
  });

  it('says so, and cannot be pressed, when there is nothing left to claim', () => {
    const { onClaim } = show({ a: 'done', b: 'already', c: 'running' });
    expect(screen.getByText(/Nothing left to claim/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Claim 0 codes' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClaim).not.toHaveBeenCalled();
  });

  it('cannot be pressed with every tick taken off', () => {
    show({});
    for (const name of ['FROST2', 'MAPLE3', 'SNOW1']) fireEvent.click(box(name));
    expect(
      (screen.getByRole('button', { name: 'Claim 0 codes' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('shows a refusal inside the dialog, where the officer is looking', () => {
    show({}, { error: 'not allowed to manage gift codes' });
    expect(screen.getByText('Not done: not allowed to manage gift codes')).toBeTruthy();
  });

  it('closes on Cancel', () => {
    const { onClose } = show({});
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});
