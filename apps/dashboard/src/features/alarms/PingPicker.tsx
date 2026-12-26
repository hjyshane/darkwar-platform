import { useId, useState } from 'react';
import { DiscordDirectoryNotice, DiscordRoleSelect } from '../../components/DiscordDirectory';
import { Select } from '../../components/ui/Select';
import {
  pickableRoles,
  useDirectoryAutoRefresh,
  useDiscordDirectory,
} from '../../lib/discordDirectory';
import { type EntryPingMode, type PingChoice, roleIsBad } from './ping';

/** Whom an alarm pings (0380): nobody, @everyone, or a role by its ID — and,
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
  // The server's roles by name (0411), read once a role is wanted.
  const directory = useDiscordDirectory(value.mode === 'role');
  useDirectoryAutoRefresh(value.mode === 'role' ? directory.data : undefined);
  const roles = pickableRoles(directory.data);
  const [typing, setTyping] = useState(false);
  const byName = value.mode === 'role' && roles.length > 0 && !typing;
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
        {byName && (
          <DiscordRoleSelect
            id={`${formId}-role`}
            label="Role"
            onChange={(role) => onChange({ ...value, role })}
            placeholder="Pick a role…"
            roles={roles}
            value={value.role.trim()}
          />
        )}
        {value.mode === 'role' && !byName && (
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
      {byName && (
        <button className="link-button switch-link" onClick={() => setTyping(true)} type="button">
          Type a role ID instead
        </button>
      )}
      {value.mode === 'role' && !byName && (
        <p className="subtle">
          In Discord: Settings → Advanced → Developer Mode on, then right-click the role → Copy Role
          ID.
        </p>
      )}
      {value.mode === 'role' && directory.data !== undefined && (
        <DiscordDirectoryNotice directory={directory.data} />
      )}
      {value.mode === 'everyone' && (
        <p className="subtle">Every member of the server who can see the channel is notified.</p>
      )}
      {value.mode === 'role' && value.role.trim() !== '' && roleIsBad(value) && (
        <p className="error" role="alert">
          A role ID is 17 to 20 digits.
        </p>
      )}
    </>
  );
}
