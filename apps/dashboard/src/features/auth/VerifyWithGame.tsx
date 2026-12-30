import { useMemo } from 'react';
import { COMMUNITY_SERVER } from '../../lib/communityAccess';
import { useT } from '../../lib/i18n';
import { StoreQr } from '../account/GiftKeyQr';
import { verifySource } from './verifySource';

/** For a signed-in account with no place yet: prove with a scan who you are in the
 * game, and pages open without a join code (0466). */
export function VerifyWithGame({ onVerified }: { onVerified: () => void }) {
  const t = useT();
  const source = useMemo(() => verifySource(t), [t]);
  return (
    <>
      <h3>{t('Verify with the game')}</h3>
      <StoreQr
        source={source}
        onDone={onVerified}
        startLabel={t('Show the login QR')}
        purpose="verify"
        primary
        intro={
          <p>
            {t(
              'One more step: scan the QR in Dark War with your own character. It opens the site for any player of server {server}, and members of our alliances join as members. No code needed.',
              { server: COMMUNITY_SERVER },
            )}
          </p>
        }
      />
    </>
  );
}
