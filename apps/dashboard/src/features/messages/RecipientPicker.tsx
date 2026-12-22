import { useId, useState } from 'react';
import { useT } from '../../lib/i18n';
import { type Recipient, suggest } from './data';

/** Choose members by typing: matches drop down with each letter, and a click or
 * Enter adds one. A member with no account here is offered but cannot be added,
 * so the writer learns why rather than thinking the name is misspelt. */
export function RecipientPicker({
  roster,
  chosen,
  onChange,
}: {
  roster: readonly Recipient[];
  chosen: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const t = useT();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const found = suggest(roster, typed, chosen);
  const active = Math.min(at, found.length - 1);
  const add = (member: Recipient | undefined) => {
    if (member === undefined || !member.has_account) return;
    onChange([...chosen, member.player_id]);
    setTyped('');
    setAt(0);
  };

  return (
    <div className="field recipient-picker">
      <label htmlFor={id}>{t('Members')}</label>
      {chosen.length > 0 && (
        <ul className="recipient-chips">
          {chosen.map((player) => {
            const name = roster.find((m) => m.player_id === player)?.name ?? '—';
            return (
              <li key={player}>
                {name}
                <button
                  aria-label={t('Remove {name}', { name })}
                  onClick={() => onChange(chosen.filter((x) => x !== player))}
                  type="button"
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <input
        aria-activedescendant={found.length > 0 ? `${id}-${active}` : undefined}
        aria-autocomplete="list"
        aria-controls={`${id}-list`}
        aria-expanded={found.length > 0}
        autoComplete="off"
        id={id}
        onChange={(event) => {
          setTyped(event.target.value);
          setAt(0);
        }}
        onKeyDown={(event) => {
          // Enter here picks a name; it must never send the message.
          if (event.key === 'Enter') {
            event.preventDefault();
            if (!event.nativeEvent.isComposing) add(found[active]);
          } else if (event.key === 'ArrowDown' && found.length > 0) {
            event.preventDefault();
            setAt((active + 1) % found.length);
          } else if (event.key === 'ArrowUp' && found.length > 0) {
            event.preventDefault();
            setAt((active - 1 + found.length) % found.length);
          } else if (event.key === 'Escape') {
            setTyped('');
          } else if (event.key === 'Backspace' && typed === '') {
            onChange(chosen.slice(0, -1));
          }
        }}
        placeholder={t('Type a name')}
        role="combobox"
        type="text"
        value={typed}
      />
      <div className="recipient-list" id={`${id}-list`} role="listbox">
        {found.map((member, index) => (
          <button
            aria-disabled={!member.has_account}
            aria-selected={index === active}
            id={`${id}-${index}`}
            key={member.player_id}
            onClick={() => add(member)}
            role="option"
            tabIndex={-1}
            type="button"
          >
            <span>{member.name}</span>
            <span className="subtle">
              {member.member_rank === null ? '' : `R${member.member_rank} · `}
              {!member.has_account
                ? t('no account here')
                : member.alerts
                  ? t('alerts on')
                  : t('alerts off')}
            </span>
          </button>
        ))}
      </div>
      {typed.trim() !== '' && found.length === 0 && (
        <p className="muted">{t('No member by that name.')}</p>
      )}
    </div>
  );
}
