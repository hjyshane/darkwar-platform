import { type ChangeEvent, type KeyboardEvent, useId, useState } from 'react';
import { formatAge } from '../../lib/freshness';
import { useT } from '../../lib/i18n';
import { type ScannedServer, resolveTypedServer } from './mapLocations';

/** Whether a change to the field was a suggestion picked from the list rather
 * than typing. Firefox and Safari send the pick as an InputEvent whose
 * inputType is `insertReplacementText`; Chrome and Edge send a plain Event
 * with no inputType at all. Typing, pasting and deleting are always
 * InputEvents with their own inputType, so anything else is a pick. */
function isPick(native: Event): boolean {
  if (typeof InputEvent === 'undefined' || !(native instanceof InputEvent)) {
    return true;
  }
  return native.inputType === 'insertReplacementText';
}

/** The map's server: a field to type a number into, with the swept servers as
 * its suggestions.
 *
 * It was a <select> of every swept server - 74 of them by December 2026, a long
 * wheel on a phone. Focusing the field empties it, so the whole list shows and
 * the number pad is ready; leaving it without choosing puts the current server
 * back. A number only one swept server can be opens that server as soon as it
 * is typed (resolveTypedServer); Enter or picking a suggestion opens the rest.
 */
export function ServerPicker({
  serverId,
  servers,
  now,
  onServer,
}: {
  serverId: number;
  servers: readonly ScannedServer[];
  now: Date;
  onServer: (id: number) => void;
}) {
  const t = useT();
  const inputId = useId();
  const listId = useId();
  const hintId = useId();
  // null while not editing: the field shows the server on screen.
  const [draft, setDraft] = useState<string | null>(null);
  const typed = draft === null ? null : resolveTypedServer(draft, servers);

  const open = (id: number, input: HTMLInputElement) => {
    setDraft(null);
    input.blur();
    if (id !== serverId) {
      onServer(id);
    }
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value;
    const result = resolveTypedServer(text, servers);
    if (result.kind === 'go' || (result.kind === 'exact' && isPick(event.nativeEvent))) {
      open(result.serverId, event.currentTarget);
      return;
    }
    setDraft(text);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const result = resolveTypedServer(draft ?? '', servers);
      if (result.kind === 'go' || result.kind === 'exact') {
        open(result.serverId, event.currentTarget);
      }
    } else if (event.key === 'Escape') {
      setDraft(null);
      event.currentTarget.blur();
    }
  };

  return (
    <div className="atlas-state">
      <label htmlFor={inputId}>{t('State')}</label>
      <input
        aria-describedby={typed?.kind === 'unknown' ? hintId : undefined}
        autoComplete="off"
        enterKeyHint="go"
        id={inputId}
        inputMode="numeric"
        list={listId}
        onBlur={() => setDraft(null)}
        onChange={onChange}
        onFocus={() => setDraft('')}
        onKeyDown={onKeyDown}
        placeholder={String(serverId)}
        size={4}
        type="text"
        value={draft ?? String(serverId)}
      />
      <datalist id={listId}>
        {servers.map((server) => (
          <option
            key={server.serverId}
            label={`${server.serverId} · ${formatAge(server.sweptAt, now, t)}`}
            value={server.serverId}
          />
        ))}
      </datalist>
      {typed?.kind === 'unknown' && (
        <output className="atlas-state__hint" id={hintId}>
          {t('Server {server} has not been swept.', { server: typed.serverId })}
        </output>
      )}
    </div>
  );
}
