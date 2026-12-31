import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { RichTitle } from '../../components/RichText';
import { isCommunityRole } from '../../lib/communityAccess';
import { useDateFormat } from '../../lib/dates';
import { rich, useT } from '../../lib/i18n';
import {
  accountTabFromHash,
  guideHash,
  landsOnSection,
  noticeHash,
  sectionHeading,
} from '../../lib/route';
import { supabase } from '../../lib/supabase';
import { useSession } from '../../lib/useSession';
import { LeaveAllianceForm } from '../auth/LeaveAllianceForm';
import { FavouritesBlock } from '../overview/FavouritesBlock';
import { SavedPlans, useSavedPlans } from '../planner/SavedPlans';
import { PlayerPage } from '../player/PlayerPage';
import { AddCharacter } from './AddCharacter';
import { GameSignInSetting } from './GameSignInSetting';
import { GiftKeyForm } from './GiftKeyForm';
import { PushAlertSetting } from './PushAlertSetting';
import { ShieldAlertSetting } from './ShieldAlertSetting';
import { SignInForms } from './SignInForms';
import { SiteDailySetting } from './SiteDailySetting';

/** Everything that is yours: what you wrote, what you kept, who you are.
 *
 * Its own page rather than a top-level nav tab. The nav is alliance data and
 * already wraps on a phone; this is one member's own shelf, so it sits beside
 * "Signed in as…" in the header where the other account controls are.
 *
 * NOTHING HERE IS A NEW PERMISSION. Posts come back through the boards' own
 * policies, comments through 0113's, favourites and scraps through 0022's, and
 * leaving through `leave_alliance()` (0094). What this page adds is
 * `created_by = me`, which is a filter rather than a gate.
 */
const DATE_FORMAT = { dateStyle: 'medium', timeZone: 'UTC' } as const;

type Tab = 'posts' | 'comments' | 'favourites' | 'scraps' | 'plans' | 'player' | 'account';

export const TABS: ReadonlyArray<[Tab, string]> = [
  ['posts', 'Posts'],
  ['comments', 'Comments'],
  ['favourites', 'Favourites'],
  ['scraps', 'Scraps'],
  // What the planner saved (0341): its own query, since the planner shares it.
  ['plans', 'Plans'],
  ['player', 'My character'],
  // ONE TAB FOR THE THINGS YOU DO TO THE ACCOUNT, as opposed to the four
  // above, which are things you read. Password and leaving were separate tabs
  // for one revision and it read as two settings screens; they are one.
  ['account', 'Manage account'],
];

/** The tabs a community account (0282) has: the boards, and the shortcuts to
 * them, are the alliance's. */
const COMMUNITY_TABS: readonly Tab[] = ['plans', 'player', 'account'];

interface MinePost {
  id: string;
  board: 'guide' | 'notice';
  title: string;
  at: string;
  draft: boolean;
}

interface MineComment {
  id: string;
  board: 'guide' | 'notice';
  postId: string;
  body: string;
  at: string;
}

function hashFor(board: 'guide' | 'notice', postId: string): string {
  return board === 'guide' ? guideHash(postId) : noticeHash(postId);
}

/** Posts, comments and scraps for the signed-in member, plus which character
 * they are.
 *
 * One hook and one query key for all of it, because the page shows them as
 * tabs over a single answer — switching tabs is not a reason to go back to the
 * database, and the whole lot is smaller than one page of the roster.
 */
function useMine(userId: string | null) {
  return useQuery({
    enabled: userId !== null,
    queryKey: ['mine', userId],
    queryFn: async () => {
      const [guides, notices, comments, scrapGuides, scrapNotices, account] = await Promise.all([
        supabase
          .from('guides')
          .select('guide_id, title, created_at, published_at')
          .eq('created_by', userId ?? '')
          .order('created_at', { ascending: false }),
        supabase
          .from('announcements')
          .select('announcement_id, title, created_at, published_at')
          .eq('created_by', userId ?? '')
          .order('created_at', { ascending: false }),
        // Own comments, deleted ones excluded: this is "what I said", and a
        // list of your own tombstones is not that.
        supabase
          .from('post_comments')
          .select('comment_id, guide_id, announcement_id, body, created_at')
          .eq('author_user_id', userId ?? '')
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        supabase
          .from('favourites')
          .select('guide_id, guides(title, published_at)')
          .not('guide_id', 'is', null),
        supabase
          .from('favourites')
          .select('announcement_id, announcements(title, published_at)')
          .not('announcement_id', 'is', null),
        // Which character this account is. A member may read their own
        // app_users row (0006), so this needs no new view.
        supabase
          .from('app_users')
          .select('player_id')
          .eq('user_id', userId ?? '')
          .maybeSingle(),
      ]);

      // One list that failed is not an empty one.
      for (const read of [guides, notices, comments, scrapGuides, scrapNotices, account]) {
        if (read.error) throw new Error(read.error.message);
      }

      const posts: MinePost[] = [
        ...(guides.data ?? []).map((row) => ({
          id: String(row.guide_id),
          board: 'guide' as const,
          title: String(row.title ?? ''),
          at: String(row.created_at ?? ''),
          draft: row.published_at === null,
        })),
        ...(notices.data ?? []).map((row) => ({
          id: String(row.announcement_id),
          board: 'notice' as const,
          title: String(row.title ?? ''),
          at: String(row.created_at ?? ''),
          draft: row.published_at === null,
        })),
      ].sort((a, b) => b.at.localeCompare(a.at));

      const mineComments: MineComment[] = (comments.data ?? []).flatMap((row) => {
        const guideId = (row.guide_id as string | null) ?? null;
        const announcementId = (row.announcement_id as string | null) ?? null;
        const postId = guideId ?? announcementId;
        if (postId === null) {
          return [];
        }
        return [
          {
            id: String(row.comment_id),
            board: guideId !== null ? ('guide' as const) : ('notice' as const),
            postId,
            body: String(row.body ?? ''),
            at: String(row.created_at ?? ''),
          },
        ];
      });

      const scraps: MinePost[] = [
        ...(scrapGuides.data ?? []).flatMap((row) => {
          const post = row.guides as { title?: string; published_at?: string | null } | null;
          if (row.guide_id === null || post == null) {
            return [];
          }
          return [
            {
              id: String(row.guide_id),
              board: 'guide' as const,
              title: String(post.title ?? ''),
              at: '',
              draft: (post.published_at ?? null) === null,
            },
          ];
        }),
        ...(scrapNotices.data ?? []).flatMap((row) => {
          const post = row.announcements as { title?: string; published_at?: string | null } | null;
          if (row.announcement_id === null || post == null) {
            return [];
          }
          return [
            {
              id: String(row.announcement_id),
              board: 'notice' as const,
              title: String(post.title ?? ''),
              at: '',
              draft: (post.published_at ?? null) === null,
            },
          ];
        }),
      ];

      return {
        posts,
        comments: mineComments,
        scraps,
        playerId: (account.data?.player_id as string | null) ?? null,
      };
    },
  });
}

/** The tab bar, kept outside `<main>`.
 *
 * The character tab renders `PlayerPage`, which brings its own `<main>` — two
 * of those in one document is invalid, and nesting them is worse. So the nav
 * sits above whatever the tab renders rather than inside it.
 */
function AccountTabs({
  tab,
  counts,
  onPick,
  tabs,
}: {
  tab: Tab;
  tabs: ReadonlyArray<[Tab, string]>;
  counts: Partial<Record<Tab, number>>;
  onPick: (tab: Tab) => void;
}) {
  const t = useT();
  return (
    <nav
      aria-label={t('My account')}
      className="tabs subtabs account-tabs"
      data-tour="account-tabs"
    >
      {tabs.map(([id, label]) => (
        <button
          key={id}
          aria-current={tab === id ? 'page' : undefined}
          className="tab"
          onClick={() => onPick(id)}
          type="button"
        >
          {t(label)}
          {counts[id] !== undefined && ` (${counts[id]})`}
        </button>
      ))}
    </nav>
  );
}

export function AccountPage() {
  const t = useT();
  const day = useDateFormat(DATE_FORMAT);
  const { data: session } = useSession();
  // `#/account/plans` is where the planner sends a reader who has just saved;
  // `#/account/gift-key` is the link officers share for the store QR (0357), and
  // `#/account/sign-in` where the notice of a new sign-in leads (0449).
  const [picked, setTab] = useState<Tab>(() => accountTabFromHash(window.location.hash) ?? 'posts');
  const isCommunity = isCommunityRole(session?.role);
  // A community account is never asked to link a character (owner, 2026-12-31).
  // One the game made has its own; one made with a code has none, and is not
  // shown the parts that only work with one.
  const withCharacter = !isCommunity || session?.playerId != null;
  const tabs = isCommunity
    ? TABS.filter(([id]) => COMMUNITY_TABS.includes(id) && (withCharacter || id !== 'player'))
    : TABS;
  const tab = tabs.some(([id]) => id === picked) ? picked : 'account';
  // Each time such a section's link is followed: the first load, or later while
  // this page is already open (when the tab may not even change).
  const [arrival, setArrival] = useState(0);
  useEffect(() => {
    const onHash = () => {
      const next = accountTabFromHash(window.location.hash);
      if (next !== null) setTab(next);
      if (landsOnSection(window.location.hash)) setArrival((n) => n + 1);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // The link lands on its section once per arrival, when the section has
  // rendered (the tab's content waits for the session). The shell leaves the
  // scroll alone for this address (landsOnSection), so nothing undoes it.
  const signedIn = session?.userId != null;
  const landedFor = useRef<number | null>(null);
  useEffect(() => {
    const section = sectionHeading(window.location.hash);
    if (!signedIn || tab !== 'account' || section === null) return;
    if (landedFor.current === arrival) return;
    const heading = document.getElementById(section);
    if (heading === null) return;
    landedFor.current = arrival;
    heading.scrollIntoView({ block: 'start' });
  }, [signedIn, tab, arrival]);
  const { data, error, isPending } = useMine(session?.userId ?? null);
  const plans = useSavedPlans(session?.userId != null);

  if (session?.userId == null) {
    return (
      <main>
        <p className="empty">
          {rich(t('{signin} to see your account.'), {
            signin: <a href="#/login">{t('Sign in')}</a>,
          })}
        </p>
      </main>
    );
  }

  const counts: Partial<Record<Tab, number>> = {
    ...(data === undefined
      ? {}
      : { posts: data.posts.length, comments: data.comments.length, scraps: data.scraps.length }),
    ...(plans.data === undefined ? {} : { plans: plans.data.length }),
  };

  // The character tab hands the whole screen to PlayerPage, which is a page in
  // its own right — the alternative was a link, and a tab that is only a link
  // is a worse link.
  if (tab === 'player' && data?.playerId != null) {
    return (
      <>
        <AccountTabs counts={counts} onPick={setTab} tab={tab} tabs={tabs} />
        <PlayerPage playerId={data.playerId} />
      </>
    );
  }

  return (
    <>
      <AccountTabs counts={counts} onPick={setTab} tab={tab} tabs={tabs} />
      <main>
        {isPending && <p className="empty loading">{t('Loading…')}</p>}
        {error && (
          <p className="error" role="alert">
            {t('Could not load it: {message}', { message: error.message })}
          </p>
        )}

        {tab === 'player' && data !== undefined && data.playerId === null && (
          <p className="empty">
            {rich(
              t(
                'No character is linked to this account yet. Ask an officer to confirm which character you are from the {signin}.',
              ),
              { signin: <a href="#/login">{t('sign-in screen')}</a> },
            )}
          </p>
        )}

        {data !== undefined && tab === 'posts' && (
          <ul className="board-list">
            {data.posts.length === 0 && (
              <p className="empty">{t('You have not written a post yet.')}</p>
            )}
            {data.posts.map((post) => (
              <li key={`${post.board}-${post.id}`}>
                <a href={hashFor(post.board, post.id)}>
                  <RichTitle title={post.title} />
                </a>
                {post.draft && <span className="badge badge-missing">{t('draft')}</span>}
                <div className="post-meta">
                  <span className="post-tag">
                    {post.board === 'guide' ? t('guide') : t('notice')}
                  </span>
                  <time dateTime={post.at}>{day.format(new Date(post.at))}</time>
                </div>
              </li>
            ))}
          </ul>
        )}

        {data !== undefined && tab === 'comments' && (
          <ul className="board-list">
            {data.comments.length === 0 && (
              <p className="empty">{t('You have not commented yet.')}</p>
            )}
            {data.comments.map((comment) => (
              <li key={comment.id}>
                {/* The comment itself is the link text. On this page the reader
                    is looking for something they said, not for the post it was
                    under — the board chip and the date place it. */}
                <a href={hashFor(comment.board, comment.postId)}>{comment.body}</a>
                <div className="post-meta">
                  <span className="post-tag">
                    {comment.board === 'guide' ? t('guide') : t('notice')}
                  </span>
                  <time dateTime={comment.at}>{day.format(new Date(comment.at))}</time>
                </div>
              </li>
            ))}
          </ul>
        )}

        {/* The starred players, alliances and servers, rendered by the block
            the overview already uses. Same rows, same shape — a second
            renderer would drift from it the first time either changed. */}
        {tab === 'favourites' && <FavouritesBlock />}

        {data !== undefined && tab === 'scraps' && (
          <ul className="board-list">
            {data.scraps.length === 0 && (
              <p className="empty">{t('You have not scrapped anything yet.')}</p>
            )}
            {data.scraps.map((post) => (
              <li key={`${post.board}-${post.id}`}>
                <a href={hashFor(post.board, post.id)}>
                  <RichTitle title={post.title} />
                </a>
                {post.draft && <span className="badge badge-missing">{t('draft')}</span>}
                <div className="post-meta">
                  <span className="post-tag">
                    {post.board === 'guide' ? t('guide') : t('notice')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}

        {tab === 'plans' && <SavedPlans />}

        {tab === 'account' && (
          <>
            <SignInForms />

            {/* Members only, as the database has it (0458); the characters
                already here are in each list below. */}
            {(session?.role === 'member' ||
              session?.role === 'officer' ||
              session?.role === 'admin') && (
              <section aria-labelledby="add-character-heading">
                <h2 id="add-character-heading">{t('Add another character')}</h2>
                <AddCharacter />
              </section>
            )}

            {withCharacter && (
              <section aria-labelledby="game-sign-in-heading">
                <h2 id="game-sign-in-heading">{t('Sign in with the game')}</h2>
                <GameSignInSetting />
              </section>
            )}

            {/* This device's own alerts, for members Discord does not reach (0418). */}
            <PushAlertSetting />

            {/* Yours alone, and off until you turn it on: a mention in the
                alliance channel when your own base is seen without its shield (0398). */}
            {!isCommunity && (
              <section aria-labelledby="shield-alerts-heading">
                <h2 id="shield-alerts-heading">{t('Shield alerts')}</h2>
                <ShieldAlertSetting />
              </section>
            )}

            {/* Optional, and yours alone: lets gift codes be sent to your own
                character. The key is a login token, so the form says so and the
                database accepts only a character linked to this account. */}
            {withCharacter && (
              <section aria-labelledby="gift-key-heading">
                <h2 id="gift-key-heading">{t('Gift Center key')}</h2>
                <GiftKeyForm />
              </section>
            )}

            {/* Off until you tick a character: the store's daily reward pages,
                read with the key above (0372, 0373). */}
            {withCharacter && <SiteDailySetting />}

            {/* LEAVING IS LAST AND UNDER A RULE, because it is the only thing
                on this page that cannot be undone by clicking again. The form
                carries its own confirmation; the separation here is so that
                nobody reaches it while aiming for the password field above. A
                community account is in no alliance to leave. */}
            {!isCommunity && (
              <section aria-labelledby="leave-heading" className="account-danger">
                <h2 id="leave-heading">{t('Leaving')}</h2>
                <LeaveAllianceForm />
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
