import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { type GiftInvite, createGiftInvite, fetchGiftInvites, revokeGiftInvite } from './data';
import { inviteUrl } from './invites';

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const DAYS = [7, 14, 30] as const;

function inviteState(
  invite: GiftInvite,
  now: Date,
): 'active' | 'withdrawn' | 'expired' | 'used up' {
  if (invite.revoked_at !== null) return 'withdrawn';
  if (new Date(invite.expires_at).getTime() <= now.getTime()) return 'expired';
  if (invite.max_uses !== null && invite.uses >= invite.max_uses) return 'used up';
  return 'active';
}

/** Invite links (0363): an officer makes one, posts it in Discord, and members
 * open it signed out, scan the store QR with the game, and are added to this
 * alliance's gift list once the store confirms the login. The link is shown
 * once, here, right after it is made; only its hash is kept. */
export function InvitePanel({ scope }: { scope: string }) {
  const client = useQueryClient();
  const invites = useQuery({
    queryKey: ['gift', scope, 'invites'],
    queryFn: fetchGiftInvites,
  });
  const [label, setLabel] = useState('');
  const [days, setDays] = useState<number>(7);
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = () => client.invalidateQueries({ queryKey: ['gift', scope, 'invites'] });
  const create = useMutation({
    mutationFn: () => createGiftInvite(label, days),
    onSuccess: async (secret) => {
      setMade(inviteUrl(secret, window.location.origin));
      setCopied(false);
      setLabel('');
      await refresh();
    },
  });
  const revoke = useMutation({
    mutationFn: (inviteId: string) => revokeGiftInvite(inviteId),
    onSuccess: refresh,
  });

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  const now = new Date();
  return (
    <section aria-labelledby="gift-invites-heading" className="panel">
      <h2 id="gift-invites-heading">
        Invite links <span className="subtle">members link their own key, no sign-in</span>
      </h2>
      <p className="subtle">
        Post a link in Discord. A member opens it, scans the store QR with the game (or, on a phone,
        opens the game from the page), and their account and key are added here once the store
        confirms the login. Anyone with the link can add an account, so share it where only your
        members are, and withdraw it when done.
      </p>
      <form className="migration-form" onSubmit={submit}>
        <label>
          Label <span className="muted">(optional, for you)</span>
          <input
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="December, Discord #general"
          />
        </label>
        <label>
          Lasts
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {DAYS.map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={create.isPending}>
          Make an invite link
        </button>
      </form>
      {create.error && (
        <p className="error" role="alert">
          {create.error.message}
        </p>
      )}
      {revoke.error && (
        <p className="error" role="alert">
          {revoke.error.message}
        </p>
      )}

      {made !== null && (
        <div className="note gift-invite-made">
          <p>
            <strong>New link, shown only now.</strong> Copy it before leaving this page.
          </p>
          <p>
            <code>{made}</code>{' '}
            <button type="button" className="link" onClick={() => void copy(made)}>
              {copied ? 'Copied' : 'Copy link'}
            </button>{' '}
            <button type="button" className="link" onClick={() => setMade(null)}>
              Done
            </button>
          </p>
        </div>
      )}

      {invites.error && (
        <p className="error" role="alert">
          {invites.error.message}
        </p>
      )}
      {invites.data !== undefined && invites.data.length > 0 && (
        <div className="table-wrap">
          <table className="compact">
            <caption className="visually-hidden">Invite links</caption>
            <thead>
              <tr>
                <th scope="col">Label</th>
                <th scope="col">Made</th>
                <th scope="col">Lasts until</th>
                <th scope="col" className="numeric">
                  Linked
                </th>
                <th scope="col">State</th>
              </tr>
            </thead>
            <tbody>
              {invites.data.map((invite) => {
                const state = inviteState(invite, now);
                return (
                  <tr key={invite.invite_id} className={state === 'active' ? undefined : 'muted'}>
                    <th scope="row">{invite.label ?? '—'}</th>
                    <td>{day.format(new Date(invite.created_at))}</td>
                    <td>{day.format(new Date(invite.expires_at))}</td>
                    <td className="numeric">
                      {invite.uses}
                      {invite.max_uses === null ? '' : ` / ${invite.max_uses}`}
                    </td>
                    <td>
                      {state}
                      {state === 'active' && (
                        <>
                          {' '}
                          <button
                            type="button"
                            className="link"
                            disabled={revoke.isPending}
                            onClick={() => revoke.mutate(invite.invite_id)}
                          >
                            Withdraw
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
