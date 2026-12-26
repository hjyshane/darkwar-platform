// The window a click on a base opens: who goes on it, a way to empty it, and a
// way to take the base itself away.
//
// A CLICK USED TO DELETE THE BASE, with whoever was on it. Pointing at a base
// is how anybody asks "who is here", so the commonest question cost a tile.
// Removing is still here, one deliberate press further on.

import { useEffect, useId, useRef, useState } from 'react';
import type { AssignableMember, Offset } from '../../lib/hiveFormation';
import { useT } from '../../lib/i18n';
import type { DraftSlot } from './FormationEditor';
import { rankClass } from './TileGrid';
import { type PaletteSort, seatRows, shortPower } from './memberPalette';

interface SeatPickerProps {
  /** This base's number on the map. */
  number: number | undefined;
  /** Who stands on it now. */
  occupant: AssignableMember | null;
  members: readonly AssignableMember[];
  placed: ReadonlyMap<string, DraftSlot>;
  leaveOut: ReadonlySet<string>;
  sort: PaletteSort;
  numberOf: (tile: Offset) => number | undefined;
  onChoose: (playerId: string) => void;
  onEmpty: () => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Drawn only while a base is chosen. Every choice is the caller's to act on
 * and to close: this holds the search box and nothing else. */
export function SeatPicker({
  number,
  occupant,
  members,
  placed,
  leaveOut,
  sort,
  numberOf,
  onChoose,
  onEmpty,
  onRemove,
  onClose,
}: SeatPickerProps) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState('');

  useEffect(() => {
    const node = dialog.current;
    if (node === null || node.open) {
      return;
    }
    // jsdom has no showModal; the attribute is enough for a test to read.
    if (typeof node.showModal === 'function') {
      node.showModal();
    } else {
      node.setAttribute('open', '');
    }
    // Ready to type — but not on a phone, where the keyboard would come up
    // over the list before anybody had seen it.
    if (window.matchMedia?.('(pointer: coarse)').matches !== true) {
      search.current?.focus();
    }
  }, []);

  const rows = seatRows(members, placed, {
    query,
    sort,
    leaveOut,
    occupantId: occupant?.playerId ?? null,
  });
  const first = rows[0];
  const nameOf = (member: AssignableMember) => member.name ?? t('unnamed');

  return (
    <dialog
      aria-labelledby={titleId}
      className="notice-dialog seat-picker"
      onClick={(event) => {
        // The backdrop is the dialog element itself. The second click of a
        // double-click on the base lands here too, and is not a "close".
        if (event.target === dialog.current && event.detail < 2) {
          onClose();
        }
      }}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          onClose();
        }
      }}
      ref={dialog}
    >
      <header className="seat-picker__head">
        <h3 id={titleId}>
          {number === undefined
            ? t('Who goes on this base?')
            : t('Who goes on base {number}?', { number })}
        </h3>
        <button aria-label={t('Close')} onClick={onClose} type="button">
          ×
        </button>
      </header>
      <p className="subtle seat-picker__now">
        {occupant === null
          ? t('Nobody is on it yet.')
          : t('{name} is on it now.', { name: nameOf(occupant) })}
      </p>
      <input
        aria-label={t('Find a member')}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          // Enter takes the top match, once something was typed: with an empty
          // box it would place whoever happens to sort first.
          if (
            event.key === 'Enter' &&
            !event.nativeEvent.isComposing &&
            query.trim() !== '' &&
            first !== undefined
          ) {
            event.preventDefault();
            onChoose(first.member.playerId);
          }
        }}
        placeholder={t('Find a member…')}
        ref={search}
        type="search"
        value={query}
      />
      {rows.length === 0 ? (
        <p className="subtle seat-picker__list seat-picker__empty">
          {query.trim() === ''
            ? t('Nobody on the roster yet.')
            : t('Nobody on the roster matches “{query}”.', { query: query.trim() })}
        </p>
      ) : (
        <ul className="seat-picker__list">
          {rows.map(({ member, tile }) => {
            const from = tile === null ? undefined : numberOf(tile);
            return (
              <li key={member.playerId}>
                <button
                  className="seat-picker__member"
                  onClick={(event) => {
                    // The tail of a double-click on the map is not a choice.
                    if (event.detail < 2) {
                      onChoose(member.playerId);
                    }
                  }}
                  type="button"
                >
                  <span
                    className={`hive-palette__rank hive-rank-chip--${rankClass(member.memberRank)}`}
                  >
                    {member.memberRank === null ? '–' : `R${member.memberRank}`}
                  </span>
                  <span className="hive-palette__name">{nameOf(member)}</span>
                  {leaveOut.has(member.playerId) && (
                    <span className="hive-palette__out">{t('left out')}</span>
                  )}
                  {from === undefined ? (
                    <span className="hive-palette__power">{shortPower(member.power)}</span>
                  ) : (
                    <span className="seat-picker__from">
                      {t('moves from #{number}', { number: from })}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="seat-picker__actions">
        <button disabled={occupant === null} onClick={onEmpty} type="button">
          {t('Empty this base')}
        </button>
        <button className="danger" onClick={onRemove} type="button">
          {t('Remove the base')}
        </button>
      </div>
    </dialog>
  );
}
