import { type ReactNode, useMemo, useState } from 'react';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Select } from '../../components/ui/Select';
import { type SortState, nextSortKeys, sortRows } from '../../lib/tableControls';
import {
  type TagRow,
  filterTags,
  memberLabel,
  tagAnswer,
  tagRows,
  useDiscordTags,
  useReadDiscordMembers,
  useSetDiscordTag,
} from './discordTags';

/** Who each account is on Discord, set by hand (0437), so alerts can mention
 *  people who sign in with the game, an email or Google. Characters on the
 *  roster that no account has are listed too (0440).
 *
 *  Picked from the server's member list when the bot could read it. Without
 *  that (Server Members Intent off, no bot) each row takes a pasted ID, and
 *  the list can be set aside for one: a kept list lacks whoever joined since. */
export function DiscordTagsSetting() {
  const board = useDiscordTags();
  const read = useReadDiscordMembers();
  const link = useSetDiscordTag();
  const [query, setQuery] = useState('');
  const [unlinkedOnly, setUnlinkedOnly] = useState(false);
  const [noAccountOnly, setNoAccountOnly] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [sort, setSort] = useState<readonly SortState[]>([{ key: 'name', direction: 'asc' }]);
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);

  const data = board.data;
  const rows = useMemo(() => tagRows(data?.accounts ?? [], data?.characters ?? []), [data]);
  const members = data?.members ?? [];
  // Two lists of options shared by the rows: ninety accounts by a few hundred
  // members is not something to rebuild per row. For an account, somebody
  // another account already is is greyed out rather than missing, so it is
  // clear they were found. A character may be anybody's: it can be an alt.
  const options = useMemo(() => {
    const linked = new Set((data?.accounts ?? []).map((account) => account.discord_id));
    const list = (greyed: boolean) =>
      (data?.members ?? []).map((member) => (
        <option disabled={greyed && linked.has(member.id)} key={member.id} value={member.id}>
          {memberLabel(member)}
        </option>
      ));
    return { account: list(true), character: list(false) };
  }, [data]);

  if (board.isPending) {
    return <p className="empty loading">Loading…</p>;
  }
  if (board.error) {
    return <p className="error">Could not load Discord links: {board.error.message}</p>;
  }

  const shown = sortRows(
    filterTags(rows, query, { unlinked: unlinkedOnly, noAccount: noAccountOnly }),
    sort,
  );
  const unlinked = rows.filter((row) => row.discordId === null).length;
  const noAccount = rows.filter((row) => row.kind === 'character').length;
  const reading = read.isPending || data?.pending === true;
  const onSort = (key: string, additive: boolean) =>
    setSort((current) => nextSortKeys(current, key, additive));
  const fail = (error: Error) => setStatus({ text: error.message, failed: true });

  function save(row: TagRow, discordId: string) {
    setStatus(null);
    link.mutate(
      { row, discordId },
      { onSuccess: (answer) => setStatus(tagAnswer(answer)), onError: fail },
    );
  }

  return (
    <>
      <p className="subtle">
        Whom the bot mentions when an alert is about this account. It is only a tag: it does not
        sign anybody in or change what they can see. Someone who connected Discord themselves is
        already linked, and that link is used.
      </p>
      <p className="subtle">
        Alliance members with no website account are listed too. They can be mentioned when their
        base is attacked and for Black Gold battles; shield and gift key alerts need an account.
        When they sign in and link the character, the tag moves to their account.
      </p>
      <p className="subtle">
        {reading ? (
          'Reading the Discord server’s members…'
        ) : data?.read_at ? (
          <>
            {members.length} Discord members, read <FreshnessBadge capturedAt={data.read_at} />
          </>
        ) : (
          'The Discord member list has not been read yet. Read it to pick people by name, or paste a user ID.'
        )}{' '}
        <button
          disabled={reading}
          onClick={() => {
            setStatus(null);
            read.mutate(undefined, {
              onSuccess: (answer) => setStatus(tagAnswer(answer)),
              onError: fail,
            });
          }}
          type="button"
        >
          {data?.read_at ? 'Read members again' : 'Read members from Discord'}
        </button>
        {members.length > 0 && (
          <>
            {' '}
            <button
              onClick={() => setPasting((on) => !on)}
              title="For somebody the list does not have"
              type="button"
            >
              {pasting ? 'Pick from the list' : 'Paste user IDs instead'}
            </button>
          </>
        )}
      </p>
      {data?.error && !reading && <p className="error">{data.error}</p>}
      {status !== null && <p className={status.failed ? 'error' : 'empty'}>{status.text}</p>}

      {rows.length === 0 ? (
        <p className="empty">Nobody has signed in yet.</p>
      ) : (
        <>
          <TableSearch
            filtered={unlinkedOnly || noAccountOnly}
            label="Search members"
            onChange={setQuery}
            shown={shown.length}
            total={rows.length}
            unit="members"
            value={query}
          >
            <button
              aria-pressed={unlinkedOnly}
              className="filter-chip"
              onClick={() => setUnlinkedOnly((on) => !on)}
              type="button"
            >
              Not linked ({unlinked})
            </button>
            {noAccount > 0 && (
              <button
                aria-pressed={noAccountOnly}
                className="filter-chip"
                onClick={() => setNoAccountOnly((on) => !on)}
                type="button"
              >
                No account ({noAccount})
              </button>
            )}
          </TableSearch>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                    Member
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="characters">
                    Characters
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="discord">
                    Discord
                  </SortableTh>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={`${row.kind}:${row.id}`}>
                    <td className="label" title={row.email ?? undefined}>
                      {row.name}
                      {row.kind === 'character' && (
                        <>
                          {' '}
                          <span className="badge" title="In the alliance, not on this website">
                            no account
                          </span>
                        </>
                      )}
                    </td>
                    <td>
                      {row.characters === '' ? <span className="subtle">—</span> : row.characters}
                    </td>
                    <td>
                      {row.source === 'own' ? (
                        <>
                          {row.discord}{' '}
                          <span className="badge" title="Discord confirmed this one is theirs">
                            connected by them
                          </span>
                        </>
                      ) : members.length > 0 && !pasting ? (
                        <MemberSelect
                          disabled={link.isPending}
                          known={members.some((member) => member.id === row.discordId)}
                          onChange={(discordId) => save(row, discordId)}
                          options={options[row.kind]}
                          row={row}
                        />
                      ) : (
                        <PasteId
                          disabled={link.isPending}
                          // A saved or removed link starts the field afresh.
                          key={row.discordId ?? ''}
                          onSave={(discordId) => save(row, discordId)}
                          row={row}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function MemberSelect({
  row,
  options,
  known,
  disabled,
  onChange,
}: {
  row: TagRow;
  options: ReactNode;
  /** Whether the linked user is in the member list. */
  known: boolean;
  disabled: boolean;
  onChange: (discordId: string) => void;
}) {
  return (
    <Select
      aria-label={`Discord user for ${row.name}`}
      disabled={disabled}
      onChange={onChange}
      search={{
        label: 'Search Discord members',
        empty: (text) => `No Discord member matches “${text}”`,
      }}
      value={row.discordId ?? ''}
    >
      <option value="">— not linked</option>
      {/* Linked, but no longer in the server: a mention would reach nobody. */}
      {row.discordId !== null && !known && (
        <option value={row.discordId}>{`${row.discordId} (not in the server)`}</option>
      )}
      {options}
    </Select>
  );
}

function PasteId({
  row,
  disabled,
  onSave,
}: {
  row: TagRow;
  disabled: boolean;
  onSave: (discordId: string) => void;
}) {
  const [value, setValue] = useState(row.discordId ?? '');
  const id = value.trim();
  const valid = id === '' || /^\d{17,20}$/.test(id);
  return (
    <form
      className="actions"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(id);
      }}
    >
      <input
        aria-invalid={!valid}
        aria-label={`Discord user ID for ${row.name}`}
        inputMode="numeric"
        onChange={(event) => setValue(event.target.value)}
        placeholder="123456789012345678"
        title="In Discord: Developer Mode on, right-click the person, Copy User ID"
        value={value}
      />
      <button disabled={disabled || !valid || id === (row.discordId ?? '')} type="submit">
        Save
      </button>
    </form>
  );
}
