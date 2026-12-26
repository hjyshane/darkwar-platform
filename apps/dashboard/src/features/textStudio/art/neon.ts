// A sign made of lamps: every cell is one, on or off. A coarser grid than a
// picture's, with squarer cells and no `M` underneath. The measures are the
// ones public generators write (see grid.ts).

import { type Art, lightTag } from './grid';
import { type Light, OFF_FRAME, ON_FRAME } from './lights';

export const SIGN = { columns: 74, rows: 14, cell: { width: 8, height: 13 } } as const;

export interface Sign {
  /** Row by row: which lamps are on. */
  lamps: readonly boolean[];
  colour: string;
  background: string;
  /** 0 for a sign that does not flicker. */
  fps: number;
}

export function signCode(sign: Sign, limit: number): Art {
  const on: Light =
    sign.fps === 0
      ? { from: ON_FRAME, to: ON_FRAME, fps: 0, tint: sign.colour }
      : { from: 9, to: 11, fps: sign.fps, tint: sign.colour };
  const off: Light = { from: OFF_FRAME, to: OFF_FRAME, fps: 0, tint: '#ffffff' };
  const lights = new Map<number, Light>();
  const lines = Array.from({ length: SIGN.rows }, (_, row) => {
    let line = '';
    for (let column = 0; column < SIGN.columns; column++) {
      const index = row * SIGN.columns + column;
      const light = sign.lamps[index] ? on : off;
      lights.set(index, light);
      line += light === off ? `<sprite=${OFF_FRAME}>` : lightTag(on);
    }
    return `<mark=${sign.background}>${line}</mark>`;
  });
  const code = `<align=left><size=5><line-height=12.8><mspace=8><color=${sign.colour}>${lines.join('\n')}</color>`;
  return {
    code,
    fits: code.length <= limit,
    marks: SIGN.rows,
    drawn: {
      ...SIGN,
      colours: Array.from({ length: SIGN.columns * SIGN.rows }, () => sign.background),
      lights,
    },
  };
}
