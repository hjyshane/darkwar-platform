// The one sentence at the top of a profile: who this is in figures.
//
// Every clause states a fact we hold and names its source number; a clause
// whose data is missing is dropped, never replaced with filler. Figures come
// out as their own segments so the page can set them in `Verdict`'s code
// style — the composition is pure and tested here, the markup is phase B.

import { compactNumber } from '../../lib/compactNumber';
import { formatAge } from '../../lib/freshness';
import { type Translate, english } from '../../lib/i18n/core';
import { shieldedWhenSeen } from './playerLocation';
import type { ServerRankFacts } from './serverRank';

/** How old the newest world read may be before "shield off" stops being an
 * answer worth printing. A week: beyond that the sighting predates whatever
 * the player did since, and the LED already says "no map read in 7 days". */
export const SHIELD_READ_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The newest `world_city_snapshots` sighting, as the verdict needs it. */
export interface ShieldFacts {
  readAt: string;
  /** As the map tile carries it, only for `shieldedWhenSeen`. */
  shieldEndAt: string | null;
}

/** A board the game itself ranks (hero and pet totals, 0018), named by the
 * noun the sentence uses: "heroes #2". */
export interface RankedBoard {
  noun: string;
  rank: number;
}

export interface VerdictFacts {
  serverId: number;
  rank: ServerRankFacts | null;
  shield: ShieldFacts | null;
  boards: readonly RankedBoard[];
  now: Date;
}

export type VerdictSegment = { kind: 'text'; text: string } | { kind: 'figure'; text: string };

const text = (value: string): VerdictSegment => ({ kind: 'text', text: value });
const figure = (value: string): VerdictSegment => ({ kind: 'figure', text: value });
const power = compactNumber(1);

/** A translated sentence cut at its `{name}`s, each one a figure. The sentence
 * stays whole for the translator, so a language can put the figures in the
 * order its grammar wants. */
function sentence(template: string, figures: Readonly<Record<string, string>>): VerdictSegment[] {
  return template
    .split(/(\{\w+\})/)
    .filter((part) => part !== '')
    .map((part) => {
      const value = figures[/^\{(\w+)\}$/.exec(part)?.[1] ?? ''];
      return value === undefined ? text(part) : figure(value);
    });
}

function rankClause(facts: VerdictFacts, t: Translate): VerdictSegment[] | null {
  const rank = facts.rank;
  if (rank === null) return null;
  const server = String(facts.serverId);
  if (rank.rank === 1) {
    return rank.leadOverBelow === null
      ? sentence(t('Strongest on {server}.'), { server })
      : sentence(t('Strongest on {server} by {lead}.'), {
          server,
          lead: power.format(rank.leadOverBelow),
        });
  }
  const place = `#${rank.rank}`;
  return rank.gapToAbove === null
    ? sentence(t('{rank} on {server}.'), { rank: place, server })
    : sentence(t('{rank} on {server}, {gap} behind {above}.'), {
        rank: place,
        server,
        gap: power.format(rank.gapToAbove),
        above: `#${rank.rank - 1}`,
      });
}

function shieldClause(facts: VerdictFacts, t: Translate): VerdictSegment[] | null {
  const shield = facts.shield;
  if (shield === null) return null;
  const now = facts.now.getTime();
  if (now - new Date(shield.readAt).getTime() > SHIELD_READ_MAX_AGE_MS) return null;
  const up = shieldedWhenSeen(shield.shieldEndAt, shield.readAt);
  return sentence(up ? t('Shielded when seen {age}.') : t('No shield when seen {age}.'), {
    age: formatAge(shield.readAt, facts.now, t),
  });
}

function capitalise(noun: string): string {
  return noun.charAt(0).toUpperCase() + noun.slice(1);
}

function boardClause(facts: VerdictFacts, t: Translate): VerdictSegment[] | null {
  if (facts.boards.length === 0) return null;
  const boards = facts.boards.map((board) => ({ ...board, noun: t(board.noun) }));
  const best = boards.filter((board) => board.rank === 1);
  const rest = boards.filter((board) => board.rank !== 1);
  const weakest = rest.reduce<RankedBoard | null>(
    (worst, board) => (worst === null || board.rank > worst.rank ? board : worst),
    null,
  );
  const segments: VerdictSegment[] = [];
  if (best.length > 0) {
    segments.push(
      text(best.map((board, i) => (i === 0 ? capitalise(board.noun) : board.noun)).join(', ')),
    );
    segments.push(text(' '), figure('#1'));
  }
  if (weakest !== null) {
    segments.push(text(best.length > 0 ? `; ${weakest.noun} ` : `${capitalise(weakest.noun)} `));
    segments.push(figure(`#${weakest.rank}`));
  }
  segments.push(text('.'));
  return segments;
}

/** Rank, then shield, then boards; clauses without data are absent. */
export function composeVerdict(facts: VerdictFacts, t: Translate = english): VerdictSegment[] {
  const clauses = [rankClause(facts, t), shieldClause(facts, t), boardClause(facts, t)].filter(
    (clause): clause is VerdictSegment[] => clause !== null,
  );
  return clauses.flatMap((clause, i) => (i === 0 ? clause : [text(' '), ...clause]));
}

/** The sentence as plain text, for tests and for `title` attributes. */
export function verdictText(segments: readonly VerdictSegment[]): string {
  return segments.map((segment) => segment.text).join('');
}
