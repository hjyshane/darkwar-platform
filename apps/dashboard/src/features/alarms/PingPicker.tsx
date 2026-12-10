import { useId } from 'react';
import { Select } from '../../components/ui/Select';
import { type EntryPingMode, type PingChoice, roleIsBad } from './ping';

/** Whom an alarm pings (0379): nobody, @everyone, or a role by its ID — and,
 *  for an entry, its board's ping. Used by the board editor, the add form and
 *  an entry's alarm panel. */

export interface PingPickerProps<M extends EntryPingMode> {
  value: PingChoice<M>;
  onChange: (next: PingChoice<M>) => void;
  /** For an entry: the first option follows the board, and says what that is. */
  boardText?: string;
}

export function PingPicker<M extends EntryPingMode>({
  value,
  onChange,
  boardText,
}: PingPickerProps<M>) {
  const formId = useId();
  return (
    <>
      <div className="row">
        <div className="field">
          <label htmlFor={`${formId}-mode`}>Ping</label>
          <Select
            id={`${formId}-mode`}
            onChange={(mode) => onChange({ ...value, mode: mode as M })}
            value={value.mode}
          >
            {boardText !== undefined && <option value="board">Board's ping ({boardText})</option>}
            <option value="none">No ping</option>
            <option value="everyone">@everyone</option>
            <option value="role">A role</option>
          </Select>
        </div>
        {value.mode === 'role' && (
          <div className="field">
            <label htmlFor={`${formId}-role`}>Role ID</label>
            <input
              id={`${formId}-role`}
              inputMode="numeric"
              maxLength={20}
              onChange={(e) => onChange({ ...value, role: e.target.value })}
              value={value.role}
            />
          </div>
        )}
      </div>
      {value.mode === 'role' && (
        <p className="subtle">
          In Discord: Settings → Advanced → Developer Mode on, then right-click the role → Copy Role
          ID.
        </p>
      )}
      {value.mode === 'everyone' && (
        <p className="subtle">Every member of the server who can see the channel is notified.</p>
      )}
      {value.mode === 'role' && value.role.trim() !== '' && roleIsBad(value) && (
        <p className="error">A role ID is 17 to 20 digits.</p>
      )}
    </>
  );
}
