import { useId, useState } from 'react';
import { useChannelNames } from '../../lib/channels';
import { NewBoardForm, WatchGameEvent } from './AlarmBoardAdd';
import { AlarmBoardEditor } from './AlarmBoardEditor';
import {
  type AlarmBoard,
  TEAM_BOARD,
  boardDefaultSteps,
  nothingWillBeSent,
  silenceReason,
  stepLabel,
} from './alarmLogic';
import { useOrphanedGameEntries, useReminderRouting, useRestoreGameBoard } from './alarms';
import { type BoardSeed, type GameBoardToRestore, gameBoardsToRestore } from './gameEvents';
import { pingText } from './ping';

/** Boards, for an officer (spec §1, §4, §8): each kind of event, where its
 * alarms go, the role they ping, when they go out and what they say.
 *
 * A CHANGE HERE REACHES ENTRIES FILED AFTERWARDS ONLY. 0322 copies a board's
 * steps onto an entry when it is filed, so the entries already listed keep
 * theirs; "Back to board defaults" on one brings it up to date.
 *
 * The editor (with delete) is `AlarmBoardEditor`; the two ways to add a board
 * are in `AlarmBoardAdd`.
 */

export interface AlarmBoardsPanelProps {
  boards: readonly AlarmBoard[];
  /** The boards query failed: an empty list here is not "no boards". */
  failed: boolean;
  loading: boolean;
  /** The alliance's server, for "watch a game event"; null while unknown. */
  serverId: number | null;
  zone: string;
}

export function AlarmBoardsPanel({
  boards,
  failed,
  loading,
  serverId,
  zone,
}: AlarmBoardsPanelProps) {
  const headingId = useId();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { data: channels } = useChannelNames();
  const { data: routing } = useReminderRouting();
  // Still loading or failed: only the boards that are gone are offered.
  const { data: orphanKeys } = useOrphanedGameEntries(!failed && !loading);

  const steps = (board: AlarmBoard) => {
    const labels = boardDefaultSteps(board).map((step) => stepLabel(step, zone));
    return labels.length === 0 ? 'no alarms' : `alarms ${labels.join(', ')}`;
  };

  return (
    <section aria-labelledby={headingId} className="panel alarm-boards" data-tour="alarms-boards">
      <div className="toolbar alarm-toolbar">
        <h3 id={headingId}>Boards</h3>
        {/* A new board's key is checked against the list: not before it loads. */}
        {!failed && !loading && (
          <button aria-expanded={adding} onClick={() => setAdding(!adding)} type="button">
            New board
          </button>
        )}
      </div>
      <p className="subtle">
        A change reaches entries filed from now on. Entries already listed keep their alarms until
        "Back to board defaults" is pressed on them.
      </p>
      {adding && <NewBoardForm boards={boards} onDone={() => setAdding(false)} />}
      {failed && (
        <p className="error" role="alert">
          The boards could not be read.
        </p>
      )}
      <ul className="alarm-board-list">
        {boards.map((board) => (
          <li className="alarm-entry" key={board.category}>
            <div className="alarm-head">
              <span className="alarm-title">{board.label}</span>
              <span className="alarm-source">{board.kind}</span>
              <span>
                {board.channel === null ? 'alliance reminder channel' : `#${board.channel}`}
              </span>
              <span className="subtle">
                {steps(board)} ·{' '}
                {pingText({ everyone: board.pingEveryone, role: board.pingRoleId })}
                {board.category === TEAM_BOARD && board.pingRoster && ' · mentions the team'}
              </span>
              <button
                aria-expanded={editing === board.category}
                aria-label={`${editing === board.category ? 'Close' : 'Edit'}: ${board.label}`}
                className="linklike"
                onClick={() => setEditing(editing === board.category ? null : board.category)}
                type="button"
              >
                {editing === board.category ? 'Close' : 'Edit'}
              </button>
            </div>
            {channels !== undefined &&
              routing !== undefined &&
              nothingWillBeSent(board.channel, channels, routing) && (
                <p className="alarm-warn">Nothing will be sent: {silenceReason(board.channel)}</p>
              )}
            {editing === board.category && (
              <AlarmBoardEditor
                board={board}
                boards={boards}
                channels={channels ?? []}
                onDone={() => setEditing(null)}
              />
            )}
          </li>
        ))}
      </ul>
      {loading && <p className="empty loading">Loading…</p>}
      {!failed && !loading && boards.length === 0 && <p className="empty">No boards yet.</p>}
      {/* Judged on a loaded list only: one still loading lacks every board. */}
      {!failed && !loading && (
        <RestoreGameBoards offered={gameBoardsToRestore(boards, orphanKeys ?? [])} />
      )}
      {serverId === null ? (
        <p className="subtle">
          The alliance's server is not known yet, so the game's events cannot be listed to watch.
        </p>
      ) : (
        <WatchGameEvent boards={boards} serverId={serverId} zone={zone} />
      )}
    </section>
  );
}

/** The game's boards this alliance no longer has — deleted, or "stopped
 * watching" — and those it has again whose entries are still off them, each
 * with Restore. A deleted board cannot be undone any other way: the picks make
 * it again on their next reading but leave its entries off it, and nothing
 * makes the calendar's again. */
function RestoreGameBoards({ offered }: { offered: readonly GameBoardToRestore[] }) {
  const [problem, setProblem] = useState<string | null>(null);
  const restore = useRestoreGameBoard();

  if (offered.length === 0) {
    return null;
  }

  const entries = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;

  async function commit(seed: BoardSeed) {
    setProblem(null);
    try {
      await restore.mutateAsync(seed);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <fieldset className="alarm-panel alarm-restore">
      <legend>Game boards to restore</legend>
      <ul className="alarm-board-list">
        {offered.map(({ seed, missing, orphans }) => (
          <li className="alarm-head" key={seed.category}>
            <span className="alarm-title">{seed.label}</span>
            <span className="subtle">
              {missing ? 'board deleted' : 'board here'}
              {orphans > 0 && ` · ${entries(orphans)} off it`}
            </span>
            <button
              aria-label={`Restore: ${seed.label}`}
              disabled={restore.isPending}
              onClick={() => commit(seed)}
              type="button"
            >
              {restore.isPending && restore.variables?.category === seed.category
                ? 'Restoring…'
                : 'Restore'}
            </button>
          </li>
        ))}
      </ul>
      <p className="subtle">
        Restore makes the board again if it is gone, and puts back on it the game's entries that
        lost it, each with the alarms it has. A board made again starts with the usual alarms, the
        alliance reminder channel and no ping: set those with Edit.
      </p>
      {problem !== null && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
