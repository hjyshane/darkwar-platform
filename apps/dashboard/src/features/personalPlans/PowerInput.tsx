// One box for a power, typed the way the game writes it ("2.83G").

import { useId, useState } from 'react';
import { useT } from '../../lib/i18n';
import { readPower, writePower } from './typedPower';

/** `live` hands the number over at every key; otherwise on leaving the box or
 * Enter, for a row in a sorted table, which would move away under the cursor.
 * Text that is not a number is kept on screen, said to be wrong, and counted
 * as nothing typed. */
export function PowerInput({
  value,
  onChange,
  label,
  placeholder,
  live = false,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  /** Accessible name; the caller draws the visible one. */
  label: string;
  placeholder?: string;
  live?: boolean;
}) {
  const t = useT();
  const hint = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? writePower(value);
  const wrong = text.trim() !== '' && readPower(text) === null;
  const commit = () => {
    if (draft === null) return;
    const read = readPower(draft);
    if (read !== value) onChange(read);
    // Wrong text stays for its author to see and correct.
    if (draft.trim() === '' || read !== null) setDraft(null);
  };
  return (
    <span className="power-input">
      <input
        aria-describedby={wrong ? hint : undefined}
        aria-invalid={wrong || undefined}
        aria-label={label}
        autoComplete="off"
        onBlur={commit}
        onChange={(event) => {
          setDraft(event.target.value);
          if (live) onChange(readPower(event.target.value));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
        placeholder={placeholder}
        size={9}
        value={text}
      />
      {wrong && (
        <small className="power-wrong" id={hint}>
          {t('Not a number. Write it like 788M or 2.83G.')}
        </small>
      )}
    </span>
  );
}
