// The placed bases as rows an officer can name: who stands where. The name box
// offers the alliance roster the way the hive plan's member list does, but it
// is free text underneath — "keep clear" or a newcomer the collector has not
// read yet is as good a name as a member's.

import type { AssignableMember } from '../../lib/hiveFormation';
import { type Base, sameCell, sortBases } from './placement';

/** The one list of names every name box on the page offers. */
export const MEMBER_LIST_ID = 'bp-members';

/** Power as the game prints it (48.0M, 512k), the way the hive palette's
 * `shortPower` does; kept apart so this page does not pull the hive editor
 * into its bundle for three lines. */
function powerText(power: number | null): string {
  if (power === null) return '';
  return power >= 1_000_000 ? `${(power / 1_000_000).toFixed(1)}M` : `${Math.round(power / 1000)}k`;
}

interface MemberOptionsProps {
  members: readonly AssignableMember[];
  bases: readonly Base[];
}

/** The roster as datalist options, minus anyone already standing on a base:
 * the hive plan greys a placed member out, and a list that offers them twice
 * would put one person on two bases without a word. */
export function MemberOptions({ members, bases }: MemberOptionsProps) {
  const taken = new Set(bases.map((b) => b.label.trim()).filter((l) => l !== ''));
  return (
    <datalist id={MEMBER_LIST_ID}>
      {members
        .filter((m) => m.name !== null && !taken.has(m.name))
        .map((m) => {
          const rank = m.memberRank === null ? '' : `R${m.memberRank}`;
          const extra = [rank, powerText(m.power)].filter(Boolean).join(' · ');
          return <option key={m.playerId} label={extra} value={m.name ?? ''} />;
        })}
    </datalist>
  );
}

interface BaseListProps {
  bases: readonly Base[];
  onRename: (base: Base, label: string) => void;
  onRemove: (base: Base) => void;
}

/** One row per base in reading order, numbered as the grid numbers them. */
export function BaseList({ bases, onRename, onRemove }: BaseListProps) {
  return (
    <ol className="bp-bases">
      {sortBases(bases).map((base, index) => (
        <li className="bp-base-row" key={`${base.x},${base.y}`}>
          <span className="bp-base-no">{index + 1}</span>
          <span className="bp-base-at">
            {base.x}, {base.y}
          </span>
          <input
            aria-label={`Name of base ${index + 1}`}
            list={MEMBER_LIST_ID}
            onChange={(event) => onRename(base, event.target.value)}
            placeholder="unnamed"
            value={base.label}
          />
          <button
            aria-label={`Remove base ${index + 1}`}
            onClick={() => onRemove(base)}
            title="Remove this base"
            type="button"
          >
            ×
          </button>
        </li>
      ))}
    </ol>
  );
}

/** `bases` with one base renamed; the rest untouched. */
export function renamed(bases: readonly Base[], base: Base, label: string): Base[] {
  return bases.map((b) => (sameCell(b, base) ? { ...b, label } : b));
}
