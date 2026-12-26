// The game's own icons a text can carry, `<sprite index=N>`. The two numbers
// are the ones atlantisdws.com's generator writes (read 2026-12-25); the
// client's icon sheet has not been read here, so no others are offered.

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
