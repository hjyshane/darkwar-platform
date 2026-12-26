import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BannerPanel } from './BannerPanel';
import { DrawPad } from './DrawPad';
import { NeonPanel } from './NeonPanel';
import { PicturePanel } from './PicturePanel';
import { SignaturePanel } from './SignaturePanel';

// jsdom has no canvas. Everything here must work without one; what is drawn
// is covered by art.test.ts and by looking.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const code = () => (screen.getByRole('textbox', { name: 'Code' }) as HTMLTextAreaElement).value;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

/** jsdom has no PointerEvent, and drops which pointer and button it was. */
class Pointer extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}

const STROKES = [[{ x: 0.5, y: 0.5 }]];

describe('the art tools', () => {
  it('neon: the colour and the background reach the code', () => {
    render(<NeonPanel active />);
    press('Pink');
    expect(code()).toContain('<color=#ff6ec7>');
    fireEvent.change(screen.getByLabelText('Background'), { target: { value: '#112233' } });
    expect(code()).toContain('<mark=#112233>');
    press('Steady');
    expect(screen.queryByRole('button', { name: 'Fast' })).toBeNull();
  });

  it('banner: a smaller size writes fewer rows', () => {
    render(<BannerPanel active />);
    expect(code().match(/<br>/g)).toHaveLength(22);
    press('Low');
    expect(code().match(/<br>/g)).toHaveLength(15);
  });

  it('signature: drawing swaps the letters for a pad, and a stroke can be taken back', () => {
    vi.stubGlobal('PointerEvent', Pointer);
    render(<SignaturePanel active />);
    expect(screen.getByRole('textbox', { name: 'Name' })).toBeTruthy();
    press('Draw it');
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    const pad = screen.getByRole('img', { name: 'Sign here' }) as HTMLCanvasElement;
    pad.setPointerCapture = () => {};
    const back = screen.getByRole('button', { name: 'Take back a stroke' }) as HTMLButtonElement;
    expect(back.disabled).toBe(true);
    // The right button does not draw, and a second finger adds no stroke.
    fireEvent.pointerDown(pad, { pointerId: 1, button: 2 });
    expect(back.disabled).toBe(true);
    fireEvent.pointerDown(pad, { pointerId: 1 });
    fireEvent.pointerDown(pad, { pointerId: 2 });
    fireEvent.pointerMove(pad, { pointerId: 1 });
    fireEvent.pointerUp(pad, { pointerId: 1 });
    expect(back.disabled).toBe(false);
    fireEvent.click(back);
    expect(back.disabled).toBe(true);
  });

  it('signature: the pad is drawn again when its height changes', () => {
    const context = {
      canvas: { width: 1, height: 1 },
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    };
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(
      context as unknown as RenderingContext,
    );
    const pad = (rows: number) => <DrawPad onChange={() => {}} rows={rows} strokes={STROKES} />;
    const { rerender } = render(pad(26));
    expect(context.stroke).toHaveBeenCalledTimes(1);
    rerender(pad(16));
    expect(context.stroke).toHaveBeenCalledTimes(2);
  });

  it('picture: says when a file is not a picture, and shows the code when it is', async () => {
    const open = vi.fn().mockRejectedValueOnce(new Error('no'));
    vi.stubGlobal('createImageBitmap', open);
    render(<PicturePanel active />);
    const input = screen.getByLabelText('Choose a picture');
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be opened/);
    open.mockResolvedValueOnce({ width: 10, height: 10 });
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByRole('textbox', { name: 'Code' });
    expect(code()).toContain('<mspace=0.5em>');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('picture: a slow one never replaces one chosen after it', async () => {
    const close = vi.fn();
    let finish: (image: unknown) => void = () => {};
    const slow = new Promise((resolve) => {
      finish = resolve;
    });
    const open = vi.fn().mockReturnValueOnce(slow).mockResolvedValueOnce({ width: 10, height: 10 });
    vi.stubGlobal('createImageBitmap', open);
    render(<PicturePanel active />);
    const input = screen.getByLabelText('Choose a picture');
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByRole('textbox', { name: 'Code' });
    finish({ width: 9, height: 9, close });
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
  });
});
