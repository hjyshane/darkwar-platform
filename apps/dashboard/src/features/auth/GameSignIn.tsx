import { useMemo, useState } from 'react';
import { COMMUNITY_SERVER } from '../../lib/communityAccess';
import { useT } from '../../lib/i18n';
import { StoreQr } from '../account/GiftKeyQr';
import { StaySignedInBox, useStaySignedIn } from './StaySignedIn';
import { type GameSignedIn, finishGameSignIn, gameSource } from './gameLogin';

/** Sign in with the game, or make an account with it (0365): the store's login
 * QR, scanned in Dark War. A character with no account gets one, linked to it: a
 * member's on a roster of one of our alliances, a community one for the rest of
 * the community's server (0461), and nobody else's. A character linked to an account signs in there only if that account
 * turned it on. */
export function GameSignIn({
  onSignedIn,
  beforeSession,
}: {
  /** `created`: the account was made by this scan. */
  onSignedIn: (email: string, created: boolean) => void;
  /** Records "Stay signed in" (authStorage.ts) for a box shown elsewhere on the
   * screen - the sign-in form's, which every way in on that screen shares.
   * Without it this offers its own box. */
  beforeSession?: () => void;
}) {
  const t = useT();
  const source = useMemo(() => gameSource(t), [t]);
  const [problem, setProblem] = useState<string | null>(null);
  const ownBox = useStaySignedIn();

  async function done({ tokenHash, created }: GameSignedIn) {
    setProblem(null);
    // Immediately before the session is written, as for every other sign-in:
    // verifyOtp writes it to wherever this says.
    (beforeSession ?? ownBox.commit)();
    const result = await finishGameSignIn(tokenHash);
    if ('problem' in result) {
      setProblem(t('Signing in with the game failed: {problem}', { problem: result.problem }));
      return;
    }
    onSignedIn(result.email, created);
  }

  return (
    <div className="game-sign-in">
      <StoreQr
        source={source}
        onDone={(value) => void done(value)}
        startLabel={t('Sign in with the game')}
        primary
        intro={
          <p>
            {t(
              'No account needed: one is made the first time, for any player of server {server}. On the roster of one of our alliances, you join as a member, no code asked.',
              { server: COMMUNITY_SERVER },
            )}
          </p>
        }
      />
      {beforeSession === undefined && (
        <StaySignedInBox checked={ownBox.stay} onChange={ownBox.setStay} />
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
