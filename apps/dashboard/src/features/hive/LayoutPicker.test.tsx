// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LayoutPicker } from './LayoutPicker';
import { PRESET_LAYOUTS } from './presets';

afterEach(cleanup);

// jsdom has no layout, so this pins the markup the fix rests on: Safari counts
// the auto-fill columns of a <fieldset> grid from its max-width, which drew
// seven columns on a phone and made the page scroll sideways.
it('lays the shapes out in a box of their own, not in the fieldset', () => {
  render(<LayoutPicker bases={60} chosen="round" onChoose={vi.fn()} />);

  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(PRESET_LAYOUTS.length);
  for (const button of buttons) {
    expect(button.parentElement?.className).toBe('layout-picker__choices');
  }
});
