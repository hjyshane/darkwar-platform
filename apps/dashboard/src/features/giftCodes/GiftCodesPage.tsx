import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { AllianceSwitcher } from '../../components/AllianceSwitcher';
import { StatTile } from '../../components/StatTile';
import { ACCOUNT_GIFT_KEY } from '../../lib/route';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { GiftKeyQr, type ScannedLogin } from '../account/GiftKeyQr';
import { ClaimDialog } from './ClaimDialog';
import { InvitePanel } from './InvitePanel';
import {
  type GiftCode,
  type GiftMember,
  addGiftCode,
  addGiftExtraPlayers,
  cancelGiftClaims,
  deleteGiftCode,
  enqueueGiftClaims,
  fetchGiftCodes,
  fetchGiftFeed,
  fetchGiftMembers,
  fetchGiftRunner,
  fetchPrimaryAlliance,
  fetchSiteDaily,
  getGiftAlliance,
  removeGiftExtraPlayer,
  setGiftAlliance,
  setGiftAutoClaim,
  setGiftAutoClaimPlayer,
  setGiftAutoClaimPlayers,
  setGiftCodeStatus,
  setGiftDiscordFeed,
  setGiftExclusion,
  setGiftExclusions,
  setGiftPlayerKeys,
  setGiftRunner,
  setGiftSiteFeed,
  setSiteDaily,
} from './data';
import {
  type RunnerView,
  allSelected,
  byRank,
  claimLabel,
  claimableSelection,
  expiredKeys,
  feedView,
  isLive,
  parsePlayerLines,
  pickableUids,
  playerClaim,
  rankGroups,
  rankLabel,
  runnerView,
  scannedLabel,
  siteDailyView,
  siteFeedView,
  summarise,
  toggleGroup,
} from './status';
import { giftStrip } from './strip';

const REFRESH_MS = 60_000;

/** Gift codes (0251): the codes an officer keeps, and who each is queued for.
 *
 * A code is redeemed on the game's own web Gift Center with a player's id, and
 * the reward arrives in that player's in-game mail. Pressing a button here only
 * QUEUES pairs; a worker on the collector PC sends them one at a time, slowly.
 * The database decides who may do any of it - this page shows what it said.
 */
export function GiftCodesPage() {
  const client = useQueryClient();
  // An admin sees every own alliance (ACE, CBFW) here as tabs, for gift codes
  // only: the rest of the site keeps the alliance chosen in the header. Each
  // gift call names the tab's alliance (data.ts setGiftAlliance). Everyone else
  // works on the alliance on screen, as before.
  const { data: session } = useSession();
  const { alliances, active } = useActiveAlliance();
  const [tab, setTab] = useState<string | null>(null);
  const tabbed = session?.role === 'admin' && alliances.length > 1;
  const alliance = tabbed ? (tab ?? active?.alliance_id ?? null) : null;
  // Set while rendering, before the queries below run their fetches.
  setGiftAlliance(alliance);
  useEffect(() => () => setGiftAlliance(null), []);
  const scope = alliance ?? 'on-screen';

  const codes = useQuery({
    queryKey: ['gift', scope, 'codes'],
    queryFn: fetchGiftCodes,
    refetchInterval: REFRESH_MS,
  });
  const members = useQuery({
    queryKey: ['gift', scope, 'members'],
    queryFn: fetchGiftMembers,
    refetchInterval: REFRESH_MS,
  });
  const runner = useQuery({
    queryKey: ['gift', 'runner'],
    queryFn: fetchGiftRunner,
    refetchInterval: REFRESH_MS,
  });
  const feed = useQuery({
    queryKey: ['gift', scope, 'feed'],
    queryFn: fetchGiftFeed,
    refetchInterval: REFRESH_MS,
  });
  const daily = useQuery({
    queryKey: ['gift', scope, 'site-daily'],
    queryFn: fetchSiteDaily,
    refetchInterval: REFRESH_MS,
  });
  // The sender, the two feeds and the store rewards run once for every alliance,
  // so the database takes their switches only from an admin or the primary
  // alliance's officers (0453). Everyone else sees how they are doing.
  const primary = useQuery({
    queryKey: ['gift', 'primary'],
    queryFn: fetchPrimaryAlliance,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const maySwitchShared =
    session?.role === 'admin' ||
    (primary.data != null && primary.data === (active?.alliance_id ?? null));
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [newCode, setNewCode] = useState('');
  const [idsText, setIdsText] = useState('');
  const [idsLabel, setIdsLabel] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  // The player whose own Claim dialog is open, by ID: the row is looked up on
  // every render, so the dialog shows the statuses as they refresh.
  const [claimFor, setClaimFor] = useState<number | null>(null);

  const refresh = () => client.invalidateQueries({ queryKey: ['gift'] });
  const onError = () => setNotice(null);

  const add = useMutation({
    mutationFn: () => addGiftCode(newCode),
    onSuccess: async () => {
      setNewCode('');
      setNotice(
        feed.data?.auto_claim
          ? 'Code added and queued for everyone with a key (auto-claim is on).'
          : 'Code added. It is not claimed for anyone until you press Claim.',
      );
      await refresh();
    },
    onError,
  });
  const claim = useMutation({
    mutationFn: ({ codeIds, uids }: { codeIds: string[]; uids?: number[] }) =>
      enqueueGiftClaims(codeIds, uids),
    onSuccess: async (queued) => {
      setNotice(
        queued === 0
          ? 'Nothing new to queue: everyone is already waiting or has it.'
          : `Queued ${queued} ${queued === 1 ? 'claim' : 'claims'}. They are sent one at a time.`,
      );
      await refresh();
    },
    onError,
  });
  const cancel = useMutation({
    mutationFn: (codeId: string) => cancelGiftClaims(codeId),
    onSuccess: async (count) => {
      setNotice(`Cancelled ${count} waiting ${count === 1 ? 'claim' : 'claims'}.`);
      await refresh();
    },
    onError,
  });
  const retire = useMutation({
    mutationFn: (codeId: string) => setGiftCodeStatus(codeId, 'expired'),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({
    mutationFn: (codeId: string) => deleteGiftCode(codeId),
    onSuccess: async () => {
      setNotice('Code deleted.');
      await refresh();
    },
    onError,
  });
  const parsed = parsePlayerLines(idsText);
  const addIds = useMutation({
    mutationFn: async () => {
      // One alliance for both calls, even if an admin switches tab in between.
      const alliance = getGiftAlliance();
      const uids = parsed.entries.map((entry) => entry.uid);
      const saved = await addGiftExtraPlayers(
        uids,
        uids.length === 1 ? idsLabel : undefined,
        alliance,
      );
      const keyed = parsed.entries.filter((entry) => entry.key !== null);
      if (keyed.length > 0) {
        await setGiftPlayerKeys(
          keyed.map((entry) => entry.uid),
          keyed.map((entry) => entry.key),
          undefined,
          alliance,
        );
      }
      return { saved, keyed: keyed.length, given: uids.length };
    },
    onSuccess: async ({ saved, keyed, given }) => {
      setIdsText('');
      setIdsLabel('');
      const skipped = given - saved;
      const already = skipped > 0 ? ` ${skipped} were already on the list or roster.` : '';
      const keys = keyed > 0 ? ` ${keyed} ${keyed === 1 ? 'key' : 'keys'} saved.` : '';
      setNotice(
        `Saved ${saved} ${saved === 1 ? 'player ID' : 'player IDs'}.${keys}${already} A player without a key cannot be sent to.`,
      );
      await refresh();
    },
    onError,
  });
  // An account on any server, added by scanning the store QR with it: the scan
  // gives its ID, name and key, so nothing is typed (0357). Gift codes only:
  // a saved ID is nowhere else on the dashboard.
  const addScanned = useMutation({
    mutationFn: async (login: ScannedLogin) => {
      const alliance = getGiftAlliance();
      const saved = await addGiftExtraPlayers([login.uid], scannedLabel(login.name), alliance);
      await setGiftPlayerKeys([login.uid], [login.key], [login.store], alliance);
      return { login, saved };
    },
    onSuccess: async ({ login, saved }) => {
      const name = login.name ? `${login.name} (${login.uid})` : `UID ${login.uid}`;
      const who = login.store === 'vn' ? `${name}, VN store,` : name;
      setNotice(
        saved > 0
          ? `Added ${who} with its key. Codes are claimed for it like everyone else.`
          : `${who} was already on the list or roster: its key is saved.`,
      );
      await refresh();
    },
    onError,
  });
  // One player's Claim (its dialog): the ticked codes, for that player alone.
  // Its own mutation so a failure shows in the dialog, not behind it.
  const claimOne = useMutation({
    mutationFn: ({ uid, codeIds }: { uid: number; codeIds: string[]; name: string }) =>
      enqueueGiftClaims(codeIds, [uid]),
    onSuccess: async (queued, { name }) => {
      setClaimFor(null);
      setNotice(
        queued === 0
          ? `Nothing new to queue for ${name}: it is already waiting or received.`
          : `Queued ${queued} ${queued === 1 ? 'claim' : 'claims'} for ${name}. They are sent one at a time.`,
      );
      await refresh();
    },
  });
  const removeId = useMutation({
    mutationFn: (uid: number) => removeGiftExtraPlayer(uid),
    onSuccess: refresh,
    onError,
  });
  const toggleRunner = useMutation({
    mutationFn: (enabled: boolean) => setGiftRunner(enabled),
    onSuccess: refresh,
    onError,
  });
  const toggleAuto = useMutation({
    mutationFn: (enabled: boolean) => setGiftAutoClaim(enabled),
    onSuccess: async (queued, enabled) => {
      setNotice(
        enabled
          ? `Auto-claim on. Queued ${queued} ${queued === 1 ? 'claim' : 'claims'} for codes that are live now.`
          : 'Auto-claim off. Codes are queued only when you press Claim.',
      );
      await refresh();
    },
    onError,
  });
  const toggleFeed = useMutation({
    mutationFn: (enabled: boolean) => setGiftDiscordFeed(enabled),
    onSuccess: refresh,
    onError,
  });
  const toggleSite = useMutation({
    mutationFn: (enabled: boolean) => setGiftSiteFeed(enabled),
    onSuccess: refresh,
    onError,
  });
  const toggleDaily = useMutation({
    mutationFn: (enabled: boolean) => setSiteDaily(enabled),
    onSuccess: refresh,
    onError,
  });
  const exclude = useMutation({
    mutationFn: ({ uid, excluded }: { uid: number; excluded: boolean }) =>
      setGiftExclusion(uid, excluded),
    onSuccess: refresh,
    onError,
  });
  // Auto and Leave out for the whole selection, in one call each (0362).
  const bulkAuto = useMutation({
    mutationFn: ({ uids, enabled }: { uids: number[]; enabled: boolean }) =>
      setGiftAutoClaimPlayers(uids, enabled),
    onSuccess: async (queued, { uids, enabled }) => {
      const who = `${uids.length} ${uids.length === 1 ? 'player' : 'players'}`;
      setNotice(
        enabled
          ? `Auto on for ${who}. Queued ${queued} ${queued === 1 ? 'claim' : 'claims'} for codes that are live now (players without a key get theirs once it is linked).`
          : `Auto off for ${who}.`,
      );
      await refresh();
    },
    onError,
  });
  const bulkLeaveOut = useMutation({
    mutationFn: (uids: number[]) => setGiftExclusions(uids, true),
    onSuccess: async (changed) => {
      // Left-out players cannot stay picked.
      setSelected(new Set());
      setNotice(
        `Left out ${changed} ${changed === 1 ? 'player' : 'players'}. Untick Leave out on a row to take one back.`,
      );
      await refresh();
    },
    onError,
  });
  // The Auto column (0360): ticking queues what is live now for that player.
  const tickAuto = useMutation({
    mutationFn: ({ uid, enabled }: { uid: number; enabled: boolean }) =>
      setGiftAutoClaimPlayer(uid, enabled),
    onSuccess: async (queued, { enabled }) => {
      if (enabled) {
        setNotice(
          queued > 0
            ? `Auto on. Queued ${queued} ${queued === 1 ? 'claim' : 'claims'} for codes that are live now.`
            : 'Auto on. New codes are queued for this player once they have a key.',
        );
      }
      await refresh();
    },
    onError,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (newCode.trim() !== '') {
      add.mutate();
    }
  }

  const list = codes.data ?? [];
  const live = list.filter(isLive);
  const people = members.data ?? [];
  const claimable = claimableSelection(people, selected);
  const failure = [
    add,
    claim,
    cancel,
    retire,
    remove,
    exclude,
    tickAuto,
    bulkAuto,
    bulkLeaveOut,
    addIds,
    addScanned,
    removeId,
    toggleRunner,
    toggleAuto,
    toggleFeed,
    toggleSite,
    toggleDaily,
  ].find((m) => m.error)?.error;

  const groups = rankGroups(people);
  const everyone = pickableUids(people);
  const claimingFor = claimFor === null ? undefined : people.find((m) => m.game_uid === claimFor);
  const expired = expiredKeys(byRank(people));
  const siteView = feed.data ? siteFeedView(feed.data, new Date()) : null;

  function toggle(uid: number) {
    setSelected((now) => {
      const next = new Set(now);
      if (next.has(uid)) {
        next.delete(uid);
      } else {
        next.add(uid);
      }
      return next;
    });
  }

  return (
    <section aria-labelledby="gift-heading" className="gift-screen">
      {tabbed && (
        // Admins: one tab per own alliance. Gift codes only; the header's
        // choice for the rest of the site is not touched.
        <div className="gift-alliance-tabs">
          <span className="muted">Gift codes for</span>
          <AllianceSwitcher
            alliances={alliances}
            activeId={alliance}
            onSwitch={(id) => {
              setSelected(new Set());
              setNotice(null);
              setClaimFor(null);
              setTab(id);
            }}
          />
        </div>
      )}
      <div className="entity entity--line">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            GC
          </span>
          <div>
            <h2 id="gift-heading">Gift codes</h2>
            <p className="entity-meta">
              <span>Redeemed on the game's Gift Center</span>
              <span>The reward arrives in each player's in-game mail</span>
            </p>
          </div>
        </header>
        {codes.data && members.data && (
          <div className="strip">
            {giftStrip(list, people).map((cell, index) => (
              <StatTile
                hero={index === 0}
                key={cell.label}
                label={cell.label}
                note={cell.note}
                value={cell.value}
              />
            ))}
          </div>
        )}
        <p className="entity-foot">
          Pressing Claim only queues the requests: the sender below sends them one at a time,
          slowly. Everyone on the roster is claimed for unless you leave them out below.
        </p>
      </div>

      {/* Keys the Gift Center refused (0357), at the top because the Key column
          that used to show them is gone, and because the fix is the player's:
          an officer's part is to tell them. */}
      {expired && (
        <aside aria-label="Expired gift keys" className="reply-alerts gift-expired-keys">
          <div className="reply-alerts-head">
            <strong>
              {expired.total} {expired.total === 1 ? 'key needs' : 'keys need'} linking again
            </strong>
          </div>
          <p>
            {expired.names.join(', ')}
            {expired.more > 0 ? ` and ${expired.more} more` : ''}. Their codes wait until they link
            again, on their account page (the Gift Center key link under Members) or through an
            invite link. Those who sign in to this site are told when they do; anyone linked without
            signing in hears it only from you.
          </p>
        </aside>
      )}

      {(runner.data || feed.data) && (
        <section aria-label="Gift sender" className="panel" data-tour="gift-sender">
          {runner.data && (
            <RunnerPanel
              label="Sender"
              view={runnerView(runner.data, new Date())}
              enabled={runner.data.enabled}
              busy={toggleRunner.isPending}
              onToggle={
                maySwitchShared ? () => toggleRunner.mutate(!runner.data?.enabled) : undefined
              }
            />
          )}
          {feed.data && (
            <>
              <RunnerPanel
                label="Auto-claim"
                view={
                  feed.data.auto_claim
                    ? {
                        kind: 'on',
                        text: 'On: every new code, and every live code for a newly linked key, is queued for everyone with a key.',
                      }
                    : {
                        kind: 'off',
                        text: 'Off for everyone: new codes go only to members ticked Auto below (once they have a key), or when you press Claim.',
                      }
                }
                enabled={feed.data.auto_claim}
                busy={toggleAuto.isPending}
                onToggle={() => toggleAuto.mutate(!feed.data?.auto_claim)}
              />
              <RunnerPanel
                label="Discord codes"
                view={feedView(feed.data, new Date())}
                enabled={feed.data.feed_enabled}
                busy={toggleFeed.isPending || !feed.data.feed_ready}
                onToggle={
                  maySwitchShared ? () => toggleFeed.mutate(!feed.data?.feed_enabled) : undefined
                }
              />
              {siteView && (
                <RunnerPanel
                  label="Website codes"
                  view={siteView}
                  enabled={feed.data.site_enabled === true}
                  busy={toggleSite.isPending}
                  onToggle={
                    maySwitchShared
                      ? () => toggleSite.mutate(feed.data?.site_enabled !== true)
                      : undefined
                  }
                />
              )}
            </>
          )}
          {/* One switch for the whole site (0373): who is read is each member's
              own choice, on their account page. */}
          {daily.data && (
            <RunnerPanel
              label="Store rewards"
              view={siteDailyView(daily.data, new Date())}
              enabled={daily.data.enabled}
              busy={toggleDaily.isPending}
              onToggle={
                maySwitchShared ? () => toggleDaily.mutate(!daily.data?.enabled) : undefined
              }
            />
          )}
        </section>
      )}
      {runner.error && (
        <p className="error" role="alert">
          {runner.error.message}
        </p>
      )}
      {feed.error && (
        <p className="error" role="alert">
          {feed.error.message}
        </p>
      )}
      {primary.error && (
        <p className="error" role="alert">
          {primary.error.message}
        </p>
      )}
      {daily.error && (
        <p className="error" role="alert">
          {daily.error.message}
        </p>
      )}

      <section aria-label="Add a code" className="panel" data-tour="gift-add">
        <form className="migration-form" onSubmit={submit}>
          <label>
            Add a code <span className="muted">(letters and digits, case matters)</span>
            <input
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="e.g. DWDC6R4M"
              maxLength={32}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <button type="submit" disabled={add.isPending || newCode.trim() === ''}>
            Add code
          </button>
        </form>
      </section>

      {notice && <p className="note">{notice}</p>}
      {failure && (
        <p className="error" role="alert">
          Not done: {failure.message}
        </p>
      )}

      <section aria-labelledby="gift-codes-heading" className="panel" data-tour="gift-codes">
        <h2 id="gift-codes-heading">Codes</h2>
        {codes.isPending && <p className="empty loading">Loading…</p>}
        {codes.error && (
          <p className="error" role="alert">
            {codes.error.message}
          </p>
        )}
        {codes.data && list.length === 0 && (
          <p className="empty">No codes yet. Add the first one above.</p>
        )}

        {list.length > 0 && (
          <div className="table-wrap">
            <table className="compact">
              <caption className="visually-hidden">Codes</caption>
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="numeric">
                    Received
                  </th>
                  <th scope="col" className="numeric">
                    Waiting
                  </th>
                  <th scope="col" className="numeric">
                    Failed
                  </th>
                  <th scope="col" className="numeric">
                    Not asked
                  </th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <CodeRow
                    key={c.code_id}
                    code={c}
                    busy={
                      claim.isPending || cancel.isPending || retire.isPending || remove.isPending
                    }
                    onClaim={() => claim.mutate({ codeIds: [c.code_id] })}
                    onCancel={() => cancel.mutate(c.code_id)}
                    onRetire={() => retire.mutate(c.code_id)}
                    onDelete={() => {
                      if (
                        window.confirm(
                          `Delete ${c.code} from the list? Its claim history for your alliance goes with it.`,
                        )
                      ) {
                        remove.mutate(c.code_id);
                      }
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <InvitePanel scope={scope} />

      <section aria-labelledby="gift-members-heading" className="panel" data-tour="gift-members">
        <h2 id="gift-members-heading">
          Members <span className="subtle">who has what</span>
        </h2>
        <KeyLinkPointer />
        <div className="gift-add-qr">
          <p>
            <strong>Add an account by scanning</strong>{' '}
            <span className="muted">
              (any server: scan with that account and it is saved with its key, for gift codes only)
            </span>
          </p>
          <GiftKeyQr onScanned={(login) => addScanned.mutate(login)} />
        </div>
        <form
          className="migration-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (parsed.entries.length > 0) addIds.mutate();
          }}
        >
          <label>
            Add players by ID{' '}
            <span className="muted">
              (one per line: the player ID, then that player's key (UUID) from their Gift Center
              link. A player cannot be sent to without a key)
            </span>
            <textarea
              value={idsText}
              onChange={(e) => setIdsText(e.target.value)}
              placeholder="1135062125000580 3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b"
              rows={2}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {parsed.entries.length === 1 && (
            <label>
              Name <span className="muted">(optional)</span>
              <input
                value={idsLabel}
                onChange={(e) => setIdsLabel(e.target.value)}
                maxLength={40}
                autoComplete="off"
              />
            </label>
          )}
          <button type="submit" disabled={addIds.isPending || parsed.entries.length === 0}>
            Save {parsed.entries.length > 0 ? parsed.entries.length : ''}{' '}
            {parsed.entries.length === 1 ? 'player' : 'players'}
          </button>
          {parsed.rejected.length > 0 && (
            <p className="error" role="alert">
              Not a player ID (10 to 18 digits) or a key that follows one:{' '}
              {parsed.rejected.slice(0, 5).join(', ')}
              {parsed.rejected.length > 5 ? '…' : ''}
            </p>
          )}
        </form>
        {members.isPending && <p className="empty loading">Loading…</p>}
        {members.error && (
          <p className="error" role="alert">
            {members.error.message}
          </p>
        )}
        {members.data && people.length === 0 && (
          <p className="empty">No roster has been read for this alliance yet.</p>
        )}

        {people.length > 0 && (
          <>
            <div className="migration-bar">
              <button
                type="button"
                disabled={claim.isPending || claimable.length === 0 || live.length === 0}
                onClick={() =>
                  claim.mutate({ codeIds: live.map((c) => c.code_id), uids: claimable })
                }
              >
                Claim {live.length} {live.length === 1 ? 'code' : 'codes'} for {claimable.length}{' '}
                selected
              </button>
              {/* The same selection - by hand, All, or a rank - for Auto and Leave
                  out (0362). Left-out players are never in it. */}
              <button
                type="button"
                disabled={bulkAuto.isPending || claimable.length === 0}
                onClick={() => bulkAuto.mutate({ uids: claimable, enabled: true })}
              >
                Auto on for {claimable.length}
              </button>
              <button
                type="button"
                disabled={bulkAuto.isPending || claimable.length === 0}
                onClick={() => bulkAuto.mutate({ uids: claimable, enabled: false })}
              >
                Auto off for {claimable.length}
              </button>
              <button
                type="button"
                disabled={bulkLeaveOut.isPending || claimable.length === 0}
                onClick={() => {
                  if (
                    window.confirm(
                      `Leave out ${claimable.length} ${claimable.length === 1 ? 'player' : 'players'}? Codes are never claimed for them, and what is waiting for them is cancelled.`,
                    )
                  ) {
                    bulkLeaveOut.mutate(claimable);
                  }
                }}
              >
                Leave out {claimable.length}
              </button>
              <button type="button" className="link" onClick={() => setSelected(new Set())}>
                Clear selection
              </button>
            </div>
            {/* Pick by rank: each button adds everybody of that rank to the
              selection, and pressing it again takes them out. All picks the whole
              roster. Players left out are never picked by either. */}
            <fieldset className="gift-picker">
              <legend className="visually-hidden">Pick by rank</legend>
              <button
                aria-pressed={allSelected(selected, everyone)}
                type="button"
                onClick={() => setSelected((now) => toggleGroup(now, everyone))}
              >
                All ({everyone.length})
              </button>
              {groups.map((group) => (
                <button
                  aria-pressed={allSelected(selected, group.uids)}
                  key={group.label}
                  type="button"
                  onClick={() => setSelected((now) => toggleGroup(now, group.uids))}
                >
                  {group.label} ({group.uids.length})
                </button>
              ))}
            </fieldset>
            <MemberTable
              members={byRank(people)}
              codes={list}
              liveCodes={live.length}
              selected={selected}
              onToggle={toggle}
              onExclude={(uid, excluded) => exclude.mutate({ uid, excluded })}
              onAutoClaim={(uid, enabled) => tickAuto.mutate({ uid, enabled })}
              onRemove={(uid) => removeId.mutate(uid)}
              onClaim={(uid) => {
                claimOne.reset();
                setClaimFor(uid);
              }}
            />
          </>
        )}
      </section>
      {claimingFor && (
        <ClaimDialog
          // A new player is a new dialog: the ticks start over.
          key={claimingFor.game_uid}
          member={claimingFor}
          codes={live}
          busy={claimOne.isPending}
          error={claimOne.error?.message ?? null}
          onClaim={(codeIds) =>
            claimOne.mutate({ uid: claimingFor.game_uid, codeIds, name: claimingFor.name })
          }
          onClose={() => setClaimFor(null)}
        />
      )}
    </section>
  );
}

/** Where members link their own key (0357): the store login QR, scanned with
 * the game, on their own account page. The full address is shown so an officer
 * can paste it into Discord. */
function KeyLinkPointer() {
  const link = `${window.location.origin}/${ACCOUNT_GIFT_KEY}`;
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <p className="subtle">
      Members link their own key by scanning the store's login QR with the game, at{' '}
      <a href={ACCOUNT_GIFT_KEY}>My account › Manage account › Gift Center key</a>. Share:{' '}
      <code>{link}</code>{' '}
      <button type="button" className="link" onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </p>
  );
}

function RunnerPanel({
  label,
  view,
  enabled,
  busy,
  onToggle,
}: {
  label: string;
  view: RunnerView;
  enabled: boolean;
  busy: boolean;
  /** Left out for a reader who may not switch it. */
  onToggle?: (() => void) | undefined;
}) {
  return (
    <div className="migration-bar">
      <strong>{label}</strong>
      <span className={view.kind === 'stopped' ? 'error' : 'muted'}>{view.text}</span>
      {onToggle && (
        <button type="button" disabled={busy} onClick={onToggle}>
          {enabled ? 'Turn off' : 'Turn on'}
        </button>
      )}
    </div>
  );
}

function CodeRow({
  code,
  busy,
  onClaim,
  onCancel,
  onRetire,
  onDelete,
}: {
  code: GiftCode;
  busy: boolean;
  onClaim: () => void;
  onCancel: () => void;
  onRetire: () => void;
  onDelete: () => void;
}) {
  const s = summarise(code);
  return (
    <tr>
      <th scope="row">
        <code>{code.code}</code>
      </th>
      <td>{code.status === 'unverified' ? 'not yet tried' : code.status}</td>
      <td className="numeric">
        {s.received} / {code.members}
      </td>
      <td className="numeric">{s.waiting}</td>
      <td className="numeric">{s.failed}</td>
      <td className="numeric">{s.untouched}</td>
      <td>
        {isLive(code) ? (
          <>
            <button type="button" disabled={busy || s.untouched === 0} onClick={onClaim}>
              Claim for everyone
            </button>{' '}
            {s.waiting > 0 && (
              <button type="button" className="link" disabled={busy} onClick={onCancel}>
                Cancel waiting
              </button>
            )}{' '}
            <button type="button" className="link" disabled={busy} onClick={onRetire}>
              Mark expired
            </button>
          </>
        ) : (
          <span className="muted">retired</span>
        )}{' '}
        <button type="button" className="link" disabled={busy} onClick={onDelete}>
          Delete
        </button>
      </td>
    </tr>
  );
}

function MemberTable({
  members,
  codes,
  liveCodes,
  selected,
  onToggle,
  onExclude,
  onRemove,
  onClaim,
  onAutoClaim,
}: {
  members: GiftMember[];
  codes: GiftCode[];
  /** How many codes can still be claimed: none, and no row's Claim can be pressed. */
  liveCodes: number;
  selected: ReadonlySet<number>;
  onToggle: (uid: number) => void;
  onExclude: (uid: number, excluded: boolean) => void;
  onRemove: (uid: number) => void;
  onClaim: (uid: number) => void;
  onAutoClaim: (uid: number, enabled: boolean) => void;
}) {
  return (
    <div className="table-wrap">
      <table className="compact">
        <caption className="visually-hidden">Who has what</caption>
        <thead>
          <tr>
            <th scope="col">Pick</th>
            <th scope="col">Player</th>
            <th scope="col">Rank</th>
            <th scope="col" title="Claim codes for one player. Greyed out without a working key.">
              Claim
            </th>
            <th
              scope="col"
              title="Claim every new code for this player automatically, once they have a key"
            >
              Auto
            </th>
            <th scope="col">Leave out</th>
            {codes.map((c) => (
              <th key={c.code_id} scope="col">
                <code>{c.code}</code>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {members.map((m) => {
            const claim = playerClaim(m, liveCodes);
            return (
              <tr key={m.game_uid} className={m.excluded ? 'muted' : undefined}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Pick ${m.name}`}
                    checked={selected.has(m.game_uid)}
                    disabled={m.excluded}
                    onChange={() => onToggle(m.game_uid)}
                  />
                </td>
                <th scope="row">
                  {m.name}
                  {m.extra && (
                    <>
                      {' '}
                      <button type="button" className="link" onClick={() => onRemove(m.game_uid)}>
                        Remove
                      </button>
                    </>
                  )}
                </th>
                <td>{m.extra ? 'saved ID' : rankLabel(m.rank)}</td>
                <td>
                  {/* Keys are linked by the player (account page, invite link) or
                    at the top of this panel; a row only claims. */}
                  <button
                    type="button"
                    aria-label={`Claim codes for ${m.name}`}
                    title={claim.reason}
                    disabled={!claim.enabled}
                    onClick={() => onClaim(m.game_uid)}
                  >
                    Claim
                  </button>
                </td>
                <td>
                  {/* Ticked: every new code is queued for them while they have a
                    key (0360). Can be ticked before the key is linked. */}
                  <input
                    type="checkbox"
                    aria-label={`Claim new codes automatically for ${m.name}`}
                    checked={m.auto_claim}
                    disabled={m.excluded}
                    onChange={(e) => onAutoClaim(m.game_uid, e.target.checked)}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Never claim for ${m.name}`}
                    checked={m.excluded}
                    onChange={(e) => onExclude(m.game_uid, e.target.checked)}
                  />
                </td>
                {codes.map((c) => (
                  <td key={c.code_id}>{claimLabel(m.claims[c.code_id])}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
