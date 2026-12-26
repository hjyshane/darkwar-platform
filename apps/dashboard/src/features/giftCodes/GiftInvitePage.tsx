import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { GiftKeyQr, type ScannedLogin } from '../account/GiftKeyQr';
import { fetchInviteInfo, fetchInviteScan, scanSettled, submitInviteScan } from './invites';

const CHECK_MS = 2_000;

/** An invite link (0363), opened signed out: scan the store QR with the game
 * (or, on a phone, open the game from here), and the account and its key are
 * added to that alliance's gift list once the store confirms the login. */
export function GiftInvitePage({ secret }: { secret: string | null }) {
  const t = useT();
  const info = useQuery({
    queryKey: ['gift-invite', secret],
    queryFn: () => fetchInviteInfo(secret as string),
    enabled: secret !== null,
  });
  const [linkId, setLinkId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const scan = useQuery({
    queryKey: ['gift-invite-scan', secret, linkId],
    queryFn: () => fetchInviteScan(secret as string, linkId as string),
    enabled: secret !== null && linkId !== null,
    refetchInterval: (query) => (scanSettled(query.state.data) ? false : CHECK_MS),
  });

  async function submit(login: ScannedLogin) {
    if (secret === null) return;
    try {
      setLinkId(await submitInviteScan(secret, login));
      setProblem(null);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }

  const invite = info.data;
  const broken = secret === null || (info.isSuccess && (invite == null || !invite.usable));

  return (
    <main>
      <section aria-labelledby="gift-invite-heading" className="panel gift-invite">
        <h2 id="gift-invite-heading">{t('Link your account for gift codes')}</h2>
        {info.isPending && secret !== null && <p className="empty loading">{t('Loading…')}</p>}
        {info.error && (
          <p className="error" role="alert">
            {info.error.message}
          </p>
        )}
        {broken && (
          <p className="error" role="alert">
            {t('This invite link does not work: it is wrong, expired or withdrawn.')}
          </p>
        )}

        {invite?.usable && (
          <>
            <p>
              {t(
                'Gift codes for {alliance}: scan with the game and your account is added. Only your store login is kept, for gift codes; nothing else is shared.',
                { alliance: invite.alliance_name },
              )}
            </p>

            {linkId === null && <GiftKeyQr onScanned={(login) => void submit(login)} />}

            {linkId !== null && !scanSettled(scan.data) && (
              <p className="empty loading">{t('Checking with the store…')}</p>
            )}
            {scan.data?.status === 'saved' && (
              <p className="note">
                {t('Linked {name}. Gift codes for {alliance} will be sent to it.', {
                  name: scan.data.name ?? '?',
                  alliance: invite.alliance_name,
                })}
              </p>
            )}
            {scan.data?.status === 'refused' && (
              <>
                <p className="error" role="alert">
                  {t('Not saved: {problem}', { problem: scan.data.error ?? '?' })}
                </p>
                <button type="button" onClick={() => setLinkId(null)}>
                  {t('New QR')}
                </button>
              </>
            )}
            {problem && (
              <p className="error" role="alert">
                {t('Not saved: {problem}', { problem })}
              </p>
            )}
          </>
        )}
      </section>
    </main>
  );
}
