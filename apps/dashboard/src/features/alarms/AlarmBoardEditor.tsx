import { useId, useState } from 'react';
import { Select } from '../../components/ui/Select';
import { BoardTranslations } from './BoardTranslations';
import { PingPicker } from './PingPicker';
import { type AlarmBoard, MESSAGE_MAX, TEAM_BOARD } from './alarmLogic';
import { useDeleteBoard, useSaveBoard, useSavePing } from './alarms';
import { removeBoardText } from './boardLogic';
import { boardChoice, boardColumns, roleIsBad } from './ping';

/** One board's settings, for an officer (spec §1, §4, §8): its kind, where its
 * alarms go, the role they ping, when they go out and what they say — and
 * removing it. Split from `AlarmBoardsPanel` when boards gained delete. */

const minutesText = (values: readonly number[]) => values.join(', ');
/** `720, 60 5` → [720, 60, 5]; anything else becomes NaN and `stepMinutes` refuses it. */
const minutesOf = (text: string) =>
  text
    .split(/[\s,]+/)
    .filter((part) => part !== '')
    .map(Number);

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface AlarmBoardEditorProps {
  board: AlarmBoard;
  boards: readonly AlarmBoard[];
  channels: readonly string[];
  onDone: () => void;
}

/** "Delete board" / "Stop watching", asked twice: what happens to the board's
 *  entries is said before anything is removed. */
function RemoveBoard({ board, onDone }: { board: AlarmBoard; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const remove = useDeleteBoard();
  const text = removeBoardText(board);

  async function commit() {
    setProblem(null);
    try {
      await remove.mutateAsync(board.category);
      onDone();
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  return (
    <>
      <div className="alarm-actions">
        {confirming ? (
          <>
            <span>{text.confirm}</span>
            <button disabled={remove.isPending} onClick={commit} type="button">
              {text.yes}
            </button>
            <button onClick={() => setConfirming(false)} type="button">
              Cancel
            </button>
          </>
        ) : (
          <button className="linklike" onClick={() => setConfirming(true)} type="button">
            {text.action}
          </button>
        )}
      </div>
      {problem !== null && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

export function AlarmBoardEditor({ board, boards, channels, onDone }: AlarmBoardEditorProps) {
  const formId = useId();
  const [kind, setKind] = useState(board.kind);
  const [channel, setChannel] = useState(board.channel ?? '');
  const [ping, setPing] = useState(() => boardChoice(board));
  const [everyBoard, setEveryBoard] = useState(false);
  const [roster, setRoster] = useState(board.pingRoster);
  const [start, setStart] = useState(minutesText(board.startReminders));
  const [close, setClose] = useState(minutesText(board.closeReminders));
  const [onOpen, setOnOpen] = useState(board.alarmOnOpen);
  const [template, setTemplate] = useState(board.messageTemplate ?? '');
  const [translations, setTranslations] = useState(board.messageTranslations);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSaveBoard();
  const savePing = useSavePing();
  const badRole = roleIsBad(ping);

  async function commit() {
    setProblem(null);
    try {
      const pinged = boardColumns(ping);
      await save.mutateAsync({
        category: board.category,
        kind,
        channel: channel === '' ? null : channel,
        ...pinged,
        pingRoster: roster,
        startReminders: minutesOf(start),
        closeReminders: minutesOf(close),
        alarmOnOpen: onOpen,
        messageTemplate: template,
        messageTranslations: translations,
      });
      if (everyBoard) {
        await savePing.mutateAsync({
          ...pinged,
          categories: boards.map((b) => b.category).filter((c) => c !== board.category),
        });
      }
      onDone();
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  return (
    <div className="alarm-panel">
      <div className="row">
        <div className="field">
          <label htmlFor={`${formId}-kind`}>Kind</label>
          <Select
            id={`${formId}-kind`}
            onChange={(value) => setKind(value === 'window' ? 'window' : 'point')}
            value={kind}
          >
            <option value="point">A moment: alarms before it starts</option>
            <option value="window">A window: when it opens and before it closes</option>
          </Select>
        </div>
        <div className="field">
          <label htmlFor={`${formId}-channel`}>Discord channel</label>
          <Select id={`${formId}-channel`} onChange={setChannel} value={channel}>
            <option value="">The alliance reminder channel</option>
            {channels.map((name) => (
              <option key={name} value={name}>
                #{name}
              </option>
            ))}
            {/* Kept so an unrelated save does not blank the routing. */}
            {channel !== '' && !channels.includes(channel) && (
              <option value={channel}>#{channel} (switched off)</option>
            )}
          </Select>
        </div>
      </div>

      <PingPicker onChange={setPing} value={ping} />
      <label>
        <input
          checked={everyBoard}
          onChange={(e) => setEveryBoard(e.target.checked)}
          type="checkbox"
        />{' '}
        Use this ping for every board
      </label>
      <p className="subtle">
        Every alarm from this board pings it, unless an entry picks its own. "@everyone" typed in a
        message stays plain text: only this setting notifies.
      </p>
      {board.category === TEAM_BOARD && (
        <>
          <label>
            <input checked={roster} onChange={(e) => setRoster(e.target.checked)} type="checkbox" />{' '}
            Mention the team's members
          </label>
          <p className="subtle">
            Alarms in the last hour before a team's battle (60 minutes or fewer) mention its
            starters and substitutes from the newest sign-up reading. Members with no Discord linked
            are named under the alarm. An entry set to ping nobody mentions nobody.
          </p>
        </>
      )}

      <div className="row">
        <div className="field">
          <label htmlFor={`${formId}-start`}>Minutes before the start</label>
          <input id={`${formId}-start`} onChange={(e) => setStart(e.target.value)} value={start} />
        </div>
        {kind === 'window' && (
          <>
            <label>
              <input
                checked={onOpen}
                onChange={(e) => setOnOpen(e.target.checked)}
                type="checkbox"
              />{' '}
              Alarm when it opens
            </label>
            <div className="field">
              <label htmlFor={`${formId}-close`}>Minutes before it closes</label>
              <input
                id={`${formId}-close`}
                onChange={(e) => setClose(e.target.value)}
                value={close}
              />
            </div>
          </>
        )}
      </div>
      <p className="subtle">
        Comma-separated minutes: 720 is 12 hours, 60 one hour. Up to two weeks (20160).
      </p>

      <div className="field">
        <label htmlFor={`${formId}-template`}>Message (when an entry has none of its own)</label>
        <textarea
          id={`${formId}-template`}
          maxLength={MESSAGE_MAX}
          onChange={(e) => setTemplate(e.target.value)}
          rows={2}
          value={template}
        />
      </div>
      <p className="subtle">
        <code>{'{start}'}</code>, <code>{'{in}'}</code> and <code>{'{end}'}</code> become the
        entry's times, in each member's own zone.
      </p>
      <BoardTranslations
        id={`${formId}-template`}
        onChange={setTranslations}
        original={template}
        value={translations}
      />

      {problem !== null && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <div className="alarm-actions">
        <button
          disabled={save.isPending || savePing.isPending || badRole}
          onClick={commit}
          type="button"
        >
          {save.isPending || savePing.isPending ? 'Saving…' : 'Save'}
        </button>
        <button onClick={onDone} type="button">
          Cancel
        </button>
      </div>
      <RemoveBoard board={board} onDone={onDone} />
    </div>
  );
}
