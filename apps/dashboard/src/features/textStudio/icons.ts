// The game's own icons a text can carry, `<sprite index=N>`. The numbers are
// places in the client's emoji sheet, `ds_emoji` (142 of them, read from build
// 1.250.672 on 2026-12-26). The other 140 are ordinary emoji.

export interface GameIcon {
  index: number;
  label: string;
  /** What the preview shows in its place: the game's picture is not here. */
  stand: string;
}

export const ICONS: readonly GameIcon[] = [
  { index: 140, label: 'Blue shield', stand: '🛡️' },
  { index: 141, label: 'Dawn badge', stand: '🏅' },
];
