// What the profile header SAYS, as data: every wording, threshold and tone in
// one pure function, so the reading at the top of a player page is tested
// with fixtures and the component that draws it has nothing to decide.
//
// The rule throughout: a fact appears only when its data exists. Unknown is a
// dash or an absent line, never a zero and never filler.

import { formatCoordinate } from '@dw/ui';
import type { CellTone } from '../../components/console/Cell';
import type { LedTone } from '../../components/console/Led';
import type { Tick } from '../../components/console/Ticks';
import { compactNumber } from '../../lib/compactNumber';
import { formatAge } from '../../lib/freshness';
import { type Translate, english } from '../../lib/i18n/core';
import { TERMS } from '../../lib/terms';
import { arenaSummary } from './arenaSummary';
import { type BoardRow, composeBoards, rankedBoards } from './composition';
import {
  type Delta,
  type HistoryRow,
  killsDelta,
  powerDelta,
  retentionWindowDays,
} from './deltaWindow';
import type { PlayerArenaEntry } from './playerArena';
import { type PlayerLocation, shieldedWhenSeen, stateOf } from './playerLocation';
import type { ServerRankFacts } from './serverRank';
import { tenureCell } from './tenure';
import { SHIELD_READ_MAX_AGE_MS, type VerdictSegment, composeVerdict } from './verdict';

/** How old the newest power reading may be before the data light warns. */
export const DATA_STALE_AFTER_MS = 48 * 60 * 60 * 1000;

/** The part of the player row the header reads. */
export interface HeaderPlayer {
  serverId: number;
  hqLevel: number | null;
  power: number | null;
  kills: number | null;
  /** Decides the delta window: our rows are kept months, others days. */
  isOwnAlliance: boolean;
  onlineState: string | null;
  offlineSince: string | null;
  /** Why presence could not be read. Set, the light must not claim that nobody
   * ever looked. */
  presenceError?: string | null;
  /** When presence was read. */
  observedAt: string | null;
  /** When the newest power reading was taken. */
  powerAt: string | null;
}

export interface HeaderInputs {
  player: HeaderPlayer;
  rank: ServerRankFacts | null;
  location: PlayerLocation | null;
  /** Why the position could not be read. Set, nothing may claim that nobody
   * swept the ground. */
  locationError?: string | null;
  boardRows: readonly BoardRow[];
  history: readonly HistoryRow[];
  firstSeenInAlliance: string | null;
  arena: readonly PlayerArenaEntry[];
  now: Date;
}

export interface LedModel {
  key: 'shield' | 'online' | 'data';
  tone: LedTone;
  text: string;
  /** The long form, for hover: what the light is read from. */
  title: string;
}

export interface CellModel {
  label: string;
  /** Null renders as a dash. */
  value: string | null;
  unit?: string;
  context?: string;
  tone?: CellTone;
}

export interface PositionModel extends CellModel {
  /** The server whose map the context line links to; null with no sighting. */
  serverId: number | null;
  /** Seen, but more than a day ago: where they were, not where they are. */
  stale: boolean;
}

export interface HeaderModel {
  leds: LedModel[];
  verdict: VerdictSegment[];
  power: CellModel;
  rank: CellModel;
  position: PositionModel;
  kills: CellModel;
  lastSeen: CellModel;
  sixth: CellModel;
  ticks: Tick[];
  /** The day of the newest board reading, for the section label. */
  boardsAsOf: string | null;
  lineups: PlayerArenaEntry[];
}

const exact = new Intl.NumberFormat('en-US');
const compact1 = compactNumber(1);
const compact2 = compactNumber(2);

const day = (iso: string): string => iso.slice(0, 10);

/** `formatLastOnline` in the reader's language: null is unknown, never offline. */
export function lastOnlineText(
  onlineState: string | null,
  lastOnlineAt: string | null,
  now: Date,
  t: Translate = english,
): string {
  if (onlineState === null) return '—';
  if (onlineState === 'online') return t('Online now');
  return lastOnlineAt === null ? t('Offline') : formatAge(lastOnlineAt, now, t);
}

function shieldLed(
  location: PlayerLocation | null,
  error: string | null,
  now: Date,
  t: Translate,
): LedModel {
  const at = now.getTime();
  if (location === null && error !== null) {
    return {
      key: 'shield',
      tone: 'neutral',
      text: t('NOT LOADED'),
      title: t('Could not load this part: {error}', { error }),
    };
  }
  if (location === null) {
    return {
      key: 'shield',
      tone: 'neutral',
      text: t('NO MAP READ'),
      title: t('Nobody has swept this player’s ground, so the shield is unknown.'),
    };
  }
  const age = formatAge(location.capturedAt, now, t);
  if (at - new Date(location.capturedAt).getTime() > SHIELD_READ_MAX_AGE_MS) {
    return {
      key: 'shield',
      tone: 'neutral',
      text: t('NO MAP READ'),
      title: t('The last map read was {age}, too old to say anything about the shield.', { age }),
    };
  }
  if (shieldedWhenSeen(location.shieldEndAt, location.capturedAt)) {
    return {
      key: 'shield',
      tone: 'ok',
      text: t('SHIELDED {age}', { age }),
      title: t('Shield up as of the map read {age}. When it ends cannot be known.', { age }),
    };
  }
  return {
    key: 'shield',
    tone: 'bad',
    text: t('NO SHIELD {age}', { age }),
    title: t('Shield down as of the map read {age}. It may have been raised since.', { age }),
  };
}

function onlineLed(player: HeaderPlayer, now: Date, t: Translate): LedModel {
  if (player.onlineState === null) {
    return {
      key: 'online',
      tone: 'neutral',
      text: t('PRESENCE UNKNOWN'),
      title: player.presenceError
        ? t('Could not load this part: {error}', { error: player.presenceError })
        : t('Presence has never been read for this player.'),
    };
  }
  const title =
    player.observedAt === null
      ? t('Presence as last read.')
      : t('Presence as read {age}.', { age: formatAge(player.observedAt, now, t) });
  if (player.onlineState === 'online') {
    return { key: 'online', tone: 'ok', text: t('ONLINE'), title };
  }
  return {
    key: 'online',
    tone: 'neutral',
    text:
      player.offlineSince === null
        ? t('OFFLINE')
        : t('SEEN {age}', { age: formatAge(player.offlineSince, now, t) }),
    title,
  };
}

function dataLed(powerAt: string | null, now: Date, t: Translate): LedModel {
  if (powerAt === null) {
    return {
      key: 'data',
      tone: 'neutral',
      text: t('NO POWER READ'),
      title: t('No power reading is held for this player.'),
    };
  }
  const stale = now.getTime() - new Date(powerAt).getTime() > DATA_STALE_AFTER_MS;
  return {
    key: 'data',
    tone: stale ? 'warn' : 'ok',
    text: t('DATA {age}', { age: formatAge(powerAt, now, t) }),
    title: stale
      ? t('The newest power reading is more than 48 hours old.')
      : t('The newest power reading is recent.'),
  };
}

function signed(change: number): string {
  return `${change > 0 ? '+' : ''}${compact1.format(change)}`;
}

/** The line under a figure: the change over the window, written with the
 * window; or the day of the only reading there is. */
function deltaContext(
  delta: Delta,
  fallbackAt: string | null,
  t: Translate,
): Pick<CellModel, 'context' | 'tone'> {
  if (delta === null) {
    return fallbackAt === null ? {} : { context: t('as of {date}', { date: day(fallbackAt) }) };
  }
  if (delta.kind === 'asOf') {
    return { context: t('as of {date}', { date: day(delta.at) }) };
  }
  return {
    context: t('{change} · {days}d', { change: signed(delta.change), days: delta.windowDays }),
    tone: delta.change > 0 ? 'up' : delta.change < 0 ? 'down' : 'neutral',
  };
}

function rankCell(rank: ServerRankFacts | null, t: Translate): CellModel {
  if (rank === null) return { label: t(TERMS.serverRank), value: null };
  const context =
    rank.rank === 1
      ? rank.leadOverBelow === null
        ? undefined
        : t('{power} over #2', { power: compact1.format(rank.leadOverBelow) })
      : rank.gapToAbove === null
        ? undefined
        : t('{power} to #{rank}', {
            power: compact1.format(rank.gapToAbove),
            rank: rank.rank - 1,
          });
  return {
    label: t(TERMS.serverRank),
    value: `#${exact.format(rank.rank)}`,
    // "Of the players we have read", which is what the total counts.
    unit: `/${exact.format(rank.total)}`,
    context,
  };
}

function positionCell(
  location: PlayerLocation | null,
  error: string | null,
  now: Date,
  t: Translate,
): PositionModel {
  const state = stateOf(location, now);
  if (state.kind === 'unknown') {
    return {
      label: t(TERMS.location),
      value: null,
      context: error === null ? t('not scanned') : t('not loaded'),
      serverId: null,
      stale: false,
    };
  }
  const stale = state.kind === 'stale';
  const server = t('server {server}', { server: state.at.serverId });
  return {
    label: t(TERMS.location),
    value: formatCoordinate(state.at),
    context: stale ? `${server} · ${formatAge(state.at.capturedAt, now, t)}` : server,
    serverId: state.at.serverId,
    stale,
  };
}

function sixthCell(
  firstSeenInAlliance: string | null,
  hqLevel: number | null,
  now: Date,
  t: Translate,
): CellModel {
  const cell = tenureCell(firstSeenInAlliance, hqLevel, now);
  if (cell === null) return { label: t(TERMS.hq), value: null };
  if (cell.kind === 'hq') return { label: t(TERMS.hq), value: String(cell.level) };
  return {
    label: t('In alliance'),
    value: t('{days}d', { days: cell.days }),
    context: t('since {date}', { date: day(cell.since) }),
  };
}

export function buildHeaderModel(inputs: HeaderInputs, t: Translate = english): HeaderModel {
  const { player, rank, location, now } = inputs;
  const locationError = inputs.locationError ?? null;
  const windowDays = retentionWindowDays(player.isOwnAlliance);
  const boards = composeBoards(inputs.boardRows, player.power);

  const ticks: Tick[] = boards.map((board) => ({
    key: board.metric,
    label: t(board.noun),
    value: compact2.format(board.value),
    share: board.share ?? undefined,
    rank: board.rank ?? undefined,
  }));
  const boardsAsOf = boards.reduce<string | null>(
    (newest, board) => (newest === null || board.capturedAt > newest ? board.capturedAt : newest),
    null,
  );

  return {
    leds: [
      shieldLed(location, locationError, now, t),
      onlineLed(player, now, t),
      dataLed(player.powerAt, now, t),
    ],
    verdict: composeVerdict(
      {
        serverId: player.serverId,
        rank,
        shield:
          location === null
            ? null
            : { readAt: location.capturedAt, shieldEndAt: location.shieldEndAt },
        boards: rankedBoards(boards),
        now,
      },
      t,
    ),
    power: {
      label: t(TERMS.power),
      value: player.power === null ? null : exact.format(player.power),
      ...deltaContext(powerDelta(inputs.history, windowDays), player.powerAt, t),
    },
    rank: rankCell(rank, t),
    position: positionCell(location, locationError, now, t),
    kills: {
      label: t(TERMS.kills),
      value: player.kills === null ? null : exact.format(player.kills),
      // No fallback date: the kills figure on the player row carries no
      // reading time of its own.
      ...deltaContext(killsDelta(inputs.history, windowDays), null, t),
    },
    lastSeen: {
      label: t(TERMS.lastOnline),
      value: lastOnlineText(player.onlineState, player.offlineSince, now, t),
      context:
        player.observedAt === null
          ? undefined
          : t('read {age}', { age: formatAge(player.observedAt, now, t) }),
    },
    sixth: sixthCell(inputs.firstSeenInAlliance, player.hqLevel, now, t),
    ticks,
    boardsAsOf: boardsAsOf === null ? null : day(boardsAsOf),
    lineups: arenaSummary(inputs.arena),
  };
}
