// Typing a server number into the map's picker (2026-12-14).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerPicker } from './ServerPicker';
import { type ScannedServer, resolveTypedServer } from './mapLocations';

const AT = '2026-12-14T15:46:58Z';
const NOW = new Date('2026-12-14T16:46:58Z');
const server = (serverId: number): ScannedServer => ({ serverId, sweptAt: AT });
const SERVERS = [578, 579, 580, 150, 15].map(server);

afterEach(cleanup);

describe('resolveTypedServer', () => {
  it('opens a server no other swept number starts with', () => {
    expect(resolveTypedServer('578', SERVERS)).toEqual({ kind: 'go', serverId: 578 });
    expect(resolveTypedServer('150', SERVERS)).toEqual({ kind: 'go', serverId: 150 });
  });

  it('waits on a swept server that a longer one starts with', () => {
    expect(resolveTypedServer('15', SERVERS)).toEqual({ kind: 'exact', serverId: 15 });
  });

  it('waits on the start of a number', () => {
    expect(resolveTypedServer('57', SERVERS)).toEqual({ kind: 'partial' });
    expect(resolveTypedServer('5', SERVERS)).toEqual({ kind: 'partial' });
  });

  it('names a number no swept server is or begins with', () => {
    expect(resolveTypedServer('590', SERVERS)).toEqual({ kind: 'unknown', serverId: 590 });
    expect(resolveTypedServer('5801', SERVERS)).toEqual({ kind: 'unknown', serverId: 5801 });
  });

  it('reads only the digits', () => {
    expect(resolveTypedServer('#580 ', SERVERS)).toEqual({ kind: 'go', serverId: 580 });
    expect(resolveTypedServer('  ', SERVERS)).toEqual({ kind: 'empty' });
  });
});

/** A keystroke: an InputEvent that inserts text, as every browser sends it. */
function type(input: HTMLInputElement, value: string) {
  fireEvent.input(input, { target: { value }, inputType: 'insertText' });
}

function setup(serverId = 580) {
  const onServer = vi.fn();
  render(<ServerPicker now={NOW} onServer={onServer} serverId={serverId} servers={SERVERS} />);
  const input = screen.getByLabelText('State') as HTMLInputElement;
  return { input, onServer };
}

describe('ServerPicker', () => {
  it('shows the server on screen, and every swept server as a suggestion', () => {
    const { input } = setup();
    expect(input.value).toBe('580');
    const options = [...document.querySelectorAll('datalist option')].map((o) =>
      o.getAttribute('value'),
    );
    expect(options).toEqual(['578', '579', '580', '150', '15']);
    expect(input.getAttribute('inputmode')).toBe('numeric');
  });

  it('empties on focus, so the whole list shows and typing starts fresh', () => {
    const { input } = setup();
    fireEvent.focus(input);
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('580');
  });

  it('opens a server as soon as its number is typed in full', () => {
    const { input, onServer } = setup();
    fireEvent.focus(input);
    type(input, '57');
    expect(onServer).not.toHaveBeenCalled();
    type(input, '578');
    expect(onServer).toHaveBeenCalledWith(578);
  });

  it('opens one that a longer number starts with on Enter', () => {
    const { input, onServer } = setup();
    fireEvent.focus(input);
    type(input, '15');
    expect(onServer).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onServer).toHaveBeenCalledWith(15);
  });

  it('opens one that a longer number starts with when picked in Chrome or Edge', () => {
    // Chromium sends a datalist pick as a plain Event, with no inputType.
    const { input, onServer } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '15' } });
    expect(onServer).toHaveBeenCalledWith(15);
    expect(input.value).toBe('580');
  });

  it('opens one that a longer number starts with when picked in Firefox or Safari', () => {
    const { input, onServer } = setup();
    fireEvent.focus(input);
    fireEvent.input(input, { target: { value: '15' }, inputType: 'insertReplacementText' });
    expect(onServer).toHaveBeenCalledWith(15);
  });

  it('does nothing on Enter while the number is unfinished', () => {
    const { input, onServer } = setup();
    fireEvent.focus(input);
    type(input, '57');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onServer).not.toHaveBeenCalled();
  });

  it('says so when a number was never swept, and asks for nothing', () => {
    const { input, onServer } = setup();
    fireEvent.focus(input);
    type(input, '590');
    expect(screen.getByText('Server 590 has not been swept.')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onServer).not.toHaveBeenCalled();
  });

  it('puts the server back when left without a choice', () => {
    const { input, onServer } = setup();
    fireEvent.focus(input);
    type(input, '57');
    fireEvent.blur(input);
    expect(input.value).toBe('580');
    fireEvent.focus(input);
    type(input, '5');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('580');
    expect(onServer).not.toHaveBeenCalled();
  });

  it('does not reload the server already on screen', () => {
    const { input, onServer } = setup(580);
    fireEvent.focus(input);
    type(input, '580');
    expect(onServer).not.toHaveBeenCalled();
    expect(input.value).toBe('580');
  });
});
