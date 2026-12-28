// A page with two halves: one built on our alliance's shared data, one on what
// the reader types. Members open on the first, as before; a community account
// is only ever given the second.

import { type ReactNode, useState } from 'react';
import { Tabs } from '../../components/ui/Tabs';
import { isCommunityRole } from '../../lib/communityAccess';
import { useT } from '../../lib/i18n';
import { useHash } from '../../lib/useHash';
import { useSession } from '../../lib/useSession';
import { personalPlanIdFromHash } from './personalPlans';
import './personalPlans.css';

type Half = 'ours' | 'typed';

export function OursOrTyped({
  ours,
  oursLabel,
  typed,
  typedLabel,
}: {
  /** Functions, not elements: a half is not even made until it is opened. */
  ours: () => ReactNode;
  oursLabel: string;
  typed: () => ReactNode;
  typedLabel: string;
}) {
  const t = useT();
  const { data: session } = useSession();
  // The address of a saved plan (My account's link) opens the typed half.
  const wanted = personalPlanIdFromHash(useHash());
  const [followed, setFollowed] = useState(wanted);
  const [half, setHalf] = useState<Half>(wanted === null ? 'ours' : 'typed');
  const [visited, setVisited] = useState<ReadonlySet<Half>>(new Set([half]));
  const show = (next: Half) => {
    setHalf(next);
    setVisited((seen) => (seen.has(next) ? seen : new Set([...seen, next])));
  };
  if (wanted !== followed) {
    setFollowed(wanted);
    if (wanted !== null) show('typed');
  }

  // Not known yet is not "one of ours": nothing of ours is asked for early.
  if (session === undefined) return <p className="empty loading">{t('Loading…')}</p>;
  if (isCommunityRole(session.role)) return typed();
  return (
    <>
      <Tabs
        className="own-or-ours"
        items={[
          { id: 'ours' as Half, label: oursLabel },
          { id: 'typed' as Half, label: typedLabel },
        ]}
        label={t('Whose numbers')}
        onChange={show}
        value={half}
      />
      {/* Both stay mounted once opened: edits in one survive a look at the
          other, and the leave guards still ask for both. */}
      {visited.has('ours') && <div hidden={half !== 'ours'}>{ours()}</div>}
      {visited.has('typed') && <div hidden={half !== 'typed'}>{typed()}</div>}
    </>
  );
}
