import { useEffect, useRef, useState } from 'react';
import type { GiftCode, GiftMember } from './data';
import { canQueue, claimLabel } from './status';

/** One player's Claim: the live codes, with a tick on each one that can still
 * be queued for them, and a button that queues the ticked ones for that player
 * alone. Codes they already have, or that are on their way, are shown but
 * cannot be ticked - the database would not queue them again anyway (0255).
 *
 * A native <dialog>, like the calendar's event card: it traps focus, closes on
 * Escape and announces itself, none of which a positioned div does. */
export function ClaimDialog({
  member,
  codes,
  busy,
  error,
  onClaim,
  onClose,
}: {
  member: GiftMember;
  /** The live codes, in the order the Codes table shows them. */
  codes: GiftCode[];
  busy: boolean;
  error: string | null;
  onClaim: (codeIds: string[]) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Everything that can be queued starts ticked: with one live code, which is
  // the usual case, the dialog is one press.
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(codes.filter((c) => canQueue(member.claims[c.code_id])).map((c) => c.code_id)),
  );

  useEffect(() => {
    const node = dialog.current;
    if (node !== null && !node.open) {
      // jsdom has no showModal; the attribute is enough for a test to read.
      if (typeof node.showModal === 'function') {
        node.showModal();
      } else {
        node.setAttribute('open', '');
      }
    }
  }, []);

  // The page refreshes every few seconds: a code that was ticked and has since
  // been queued by someone else is not sent again.
  const chosen = codes
    .filter((c) => picked.has(c.code_id) && canQueue(member.claims[c.code_id]))
    .map((c) => c.code_id);
  const queueable = codes.filter((c) => canQueue(member.claims[c.code_id]));
  const titleId = `gift-claim-${member.game_uid}`;

  function toggle(codeId: string) {
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(codeId)) {
        next.delete(codeId);
      } else {
        next.add(codeId);
      }
      return next;
    });
  }

  return (
    <dialog
      aria-labelledby={titleId}
      className="notice-dialog gift-claim-dialog"
      onClick={(click) => {
        // A click on the backdrop lands on the dialog element itself.
        if (click.target === dialog.current) {
          onClose();
        }
      }}
      onClose={onClose}
      onKeyDown={(key) => {
        if (key.key === 'Escape') {
          onClose();
        }
      }}
      ref={dialog}
    >
      <h3 id={titleId}>Claim for {member.name}</h3>
      <p className="subtle">
        The ticked codes are queued for this player only. The sender sends them one at a time.
      </p>
      {codes.length === 0 ? (
        <p className="empty">No live code to claim.</p>
      ) : (
        <fieldset className="gift-claim-dialog__codes">
          <legend className="visually-hidden">Codes</legend>
          {codes.map((c) => {
            const status = member.claims[c.code_id];
            const open = canQueue(status);
            return (
              <label key={c.code_id}>
                <input
                  type="checkbox"
                  checked={open && picked.has(c.code_id)}
                  disabled={!open}
                  onChange={() => toggle(c.code_id)}
                />{' '}
                <code>{c.code}</code>{' '}
                <span className="muted">
                  {status === undefined ? 'not asked yet' : claimLabel(status)}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      {codes.length > 0 && queueable.length === 0 && (
        <p className="muted">Nothing left to claim: every live code is received or on its way.</p>
      )}
      {error && (
        <p className="error" role="alert">
          Not done: {error}
        </p>
      )}
      <div className="migration-bar">
        <button
          type="button"
          disabled={busy || chosen.length === 0}
          onClick={() => onClaim(chosen)}
        >
          Claim {chosen.length} {chosen.length === 1 ? 'code' : 'codes'}
        </button>
        <button type="button" className="link" onClick={onClose}>
          Cancel
        </button>
      </div>
    </dialog>
  );
}
