// Exclusive weapons and gear past level 100, drawn the way the game draws
// them instead of as a number nobody sees in game (user, 2026-10-04): five
// stars, each cut into five segments that fill one level at a time; then five
// pentagons — the awakening — cut and filled the same way.
//
// The arithmetic is lib/troops.ts's, confirmed in game there: a weapon fills
// one segment per level (level 22 = 4 stars and 2 segments; level 30 =
// awakening 1). Gear has no stars (user, 2026-10-05): its level runs 1 to
// 100, then the red pentagons fill. Promote 1-10 are the stage-ups the
// levelling passes through and draw nothing; from promote 11 each step is
// an awakening segment, 36 being five full pentagons (the largest value
// ever observed).

import { useId } from 'react';
import { useIcons } from '../../lib/gameIcons';
import { useT } from '../../lib/i18n';
import { type Translate, english } from '../../lib/i18n/core';
import {
  GEAR_PROMOTE_AT_MAX_LEVEL,
  WEAPON_LEVELS_PER_STEP,
  WEAPON_MAX_STAR,
} from '../../lib/troops';

const SEGMENTS = WEAPON_LEVELS_PER_STEP;

function points(shape: 'star' | 'pentagon'): string {
  const out: string[] = [];
  const n = shape === 'star' ? 10 : 5;
  for (let i = 0; i < n; i += 1) {
    const r = shape === 'star' && i % 2 === 1 ? 4.2 : 10;
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    out.push(`${(12 + r * Math.cos(a)).toFixed(2)},${(12 + r * Math.sin(a)).toFixed(2)}`);
  }
  return out.join(' ');
}

/** One wedge of five, from the top, clockwise. */
function wedge(i: number): string {
  const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / SEGMENTS;
  const a1 = -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / SEGMENTS;
  const p = (a: number) =>
    `${(12 + 13 * Math.cos(a)).toFixed(2)},${(12 + 13 * Math.sin(a)).toFixed(2)}`;
  return `M12,12 L${p(a0)} A13,13 0 0 1 ${p(a1)} Z`;
}

export function RankShape({ shape, filled }: { shape: 'star' | 'pentagon'; filled: number }) {
  const id = `rank-clip-${useId().replace(/:/g, '')}`;
  const outline = points(shape);
  // The game's own art when the reader has it (0233): the empty glyph,
  // already cut in five, with the full one shown through the filled wedges.
  // Stars only: the game's empty pentagon is red already, so filled and
  // empty segments could not be told apart (user, 2026-10-05). A pentagon
  // is drawn here: a red outline, hollow, the reached wedges red.
  const ui = useIcons('ui').data;
  const empty = shape === 'star' ? ui?.get('star_empty') : undefined;
  const full = shape === 'star' ? ui?.get('star_full') : undefined;
  if (empty && full) {
    return (
      <svg
        aria-hidden="true"
        className="rank-shape rank-star"
        height="20"
        viewBox="0 0 24 24"
        width="20"
      >
        <clipPath id={id}>
          {Array.from({ length: Math.min(filled, SEGMENTS) }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: five fixed wedges
            <path d={wedge(i)} key={i} />
          ))}
        </clipPath>
        <image height="24" href={empty} width="24" />
        {filled > 0 && <image clipPath={`url(#${id})`} height="24" href={full} width="24" />}
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={`rank-shape rank-${shape}`}
      height="18"
      viewBox="0 0 24 24"
      width="18"
    >
      <clipPath id={id}>
        <polygon points={outline} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        {Array.from({ length: SEGMENTS }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: five fixed wedges
          <path className={i < filled ? 'rank-on' : 'rank-off'} d={wedge(i)} key={i} />
        ))}
      </g>
      {shape === 'pentagon' &&
        // The five cuts, so a part-filled pentagon shows how far it is.
        outline
          .split(' ')
          .map((corner) => (
            <line
              className="rank-cut"
              key={corner}
              x1="12"
              x2={corner.split(',')[0]}
              y1="12"
              y2={corner.split(',')[1]}
            />
          ))}
      <polygon className="rank-outline" points={outline} />
    </svg>
  );
}

/** `segments` filled across `count` shapes of five. */
function Row({
  shape,
  count,
  segments,
}: { shape: 'star' | 'pentagon'; count: number; segments: number }) {
  return (
    <span className="rank-row">
      {Array.from({ length: count }, (_, i) => (
        <RankShape
          filled={Math.max(0, Math.min(SEGMENTS, segments - i * SEGMENTS))}
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed positions
          key={i}
          shape={shape}
        />
      ))}
    </span>
  );
}

export const WEAPON_STAR_END = WEAPON_MAX_STAR * SEGMENTS;
export const WEAPON_PENTAGONS = 5;
export const WEAPON_GLYPH_END = WEAPON_STAR_END + WEAPON_PENTAGONS * SEGMENTS;

/** Stars and pentagon segments of an exclusive weapon at a level. */
export function weaponSegments(level: number): { stars: number; awakening: number } {
  return {
    stars: Math.min(level, WEAPON_STAR_END),
    awakening: Math.max(0, Math.min(level, WEAPON_GLYPH_END) - WEAPON_STAR_END),
  };
}

export function WeaponRank({ level }: { level: number }) {
  const { stars, awakening } = weaponSegments(level);
  return (
    <span className="rank" title={weaponText(level)}>
      {awakening > 0 ? (
        <Row count={WEAPON_PENTAGONS} segments={awakening} shape="pentagon" />
      ) : (
        <Row count={WEAPON_MAX_STAR} segments={stars} shape="star" />
      )}
    </span>
  );
}

/** Stage-up and awakening segments of gear past level 100. */
export function gearSegments(promote: number): { stage: number; awakening: number } {
  return {
    stage: Math.min(promote, 10),
    awakening: Math.max(0, Math.min(promote - GEAR_PROMOTE_AT_MAX_LEVEL, 25)),
  };
}

export function GearPromote({ promote }: { promote: number }) {
  const t = useT();
  const { awakening } = gearSegments(promote);
  return (
    <span className="rank" title={gearPromoteText(promote, t)}>
      <Row count={5} segments={awakening} shape="pentagon" />
    </span>
  );
}

/** For a dropdown, which can hold only text: "★4 ▰2" / "⬠1 ▰3". */
export function weaponText(level: number): string {
  if (level > WEAPON_GLYPH_END) return `Lv. ${level}`;
  const { stars, awakening } = weaponSegments(level);
  if (awakening > 0) {
    const full = Math.floor(awakening / SEGMENTS);
    const part = awakening % SEGMENTS;
    return `★5 ⬠${full}${part ? ` ▰${part}` : ''}`;
  }
  const full = Math.floor(stars / SEGMENTS);
  const part = stars % SEGMENTS;
  return `★${full}${part ? ` ▰${part}` : ''}`;
}

export function gearPromoteText(promote: number, t: Translate = english): string {
  const { stage, awakening } = gearSegments(promote);
  if (promote >= GEAR_PROMOTE_AT_MAX_LEVEL) {
    const full = Math.floor(awakening / SEGMENTS);
    const part = awakening % SEGMENTS;
    return `⬠${full}${part ? ` ▰${part}` : ''}`;
  }
  return stage === 0 ? '⬠0' : t('stage {stage}', { stage });
}
