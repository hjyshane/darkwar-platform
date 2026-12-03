import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { rich, useT } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';
import { GiftKeyQr, type ScannedLogin } from './GiftKeyQr';
import { extractGiftKey, pasteProblem } from './giftKey';
import type { Store } from './storeQr';

interface MyKey {
  game_uid: number;
  name: string;
  has_key: boolean;
  updated_at: string | null;
  /** When the Gift Center refused the key as expired (0357); null while it works. */
  expired_at: string | null;
  /** The web store the key came from (0361); null without a key. */
  store: Store | null;
}

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });

async function fetchMyKeys(): Promise<MyKey[]> {
  const { data, error } = await supabase.rpc('my_gift_keys');
  if (error) {
    throw new Error(`could not load your Gift Center keys: ${error.message}`);
  }
  return (data ?? []) as MyKey[];
}

/** Save the Gift Center key of your own character (0273), by scanning the
 * official store's login QR with the game (0357) or by pasting the link.
 *
 * WHAT THE KEY IS, said on the screen because it is the thing to decide on: a
 * login token for your Dark War store account. So it is write-only here (the
 * database never hands it back to anyone), it is used only to send gift codes
 * to your character, and it can be removed at any time. Nobody else's key can
 * be saved from this form: the database refuses a character that is not yours.
 */
export function GiftKeyForm() {
  const t = useT();
  const client = useQueryClient();
  const { data, error, isPending } = useQuery({ queryKey: ['my-gift-keys'], queryFn: fetchMyKeys });
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [agreed, setAgreed] = useState<Record<number, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = () => client.invalidateQueries({ queryKey: ['my-gift-keys'] });

  const save = useMutation({
    mutationFn: async ({
      uid,
      key,
      store = 'global',
    }: { uid: number; key: string; linked?: string; store?: Store }) => {
      const { error: rpcError } = await supabase.rpc('save_my_gift_key', {
        p_game_uid: uid,
        p_uuid: key,
        p_store: store,
      });
      if (rpcError) {
        throw new Error(rpcError.message);
      }
    },
    onSuccess: async (_none, { uid, linked }) => {
      // The pasted text is dropped as soon as it is saved: it is not kept in
      // the page any longer than it has to be.
      setDrafts((now) => ({ ...now, [uid]: '' }));
      setAgreed((now) => ({ ...now, [uid]: false }));
      setProblem(null);
      setNotice(
        linked === undefined
          ? t('Key saved. Gift codes sent for you will use it.')
          : t('Linked {name}. Gift codes sent for you will use this login.', { name: linked }),
      );
      await refresh();
    },
    onError: (e: Error) => {
      setNotice(null);
      setProblem(e.message);
    },
  });

  const remove = useMutation({
    mutationFn: async (uid: number) => {
      const { error: rpcError } = await supabase.rpc('remove_my_gift_key', { p_game_uid: uid });
      if (rpcError) {
        throw new Error(rpcError.message);
      }
    },
    onSuccess: async () => {
      setProblem(null);
      setNotice(t('Key removed.'));
      await refresh();
    },
    onError: (e: Error) => {
      setNotice(null);
      setProblem(e.message);
    },
  });

  function submit(uid: number) {
    const result = extractGiftKey(drafts[uid] ?? '');
    if (!result.ok) {
      setNotice(null);
      setProblem(pasteProblem(result, t));
      return;
    }
    save.mutate({ uid, key: result.key });
  }

  // The scan says which character logged in; it is saved only if that
  // character is one of this account's (the database checks it again).
  function linkScanned(login: ScannedLogin) {
    const mine = data?.find((row) => row.game_uid === login.uid);
    if (mine === undefined) {
      setNotice(null);
      setProblem(
        t('You scanned with {name} ({uid}), which is not linked to this account.', {
          name: login.name || '?',
          uid: String(login.uid),
        }),
      );
      return;
    }
    save.mutate({ uid: login.uid, key: login.key, linked: mine.name, store: login.store });
  }

  function keyState(mine: MyKey): string {
    if (!mine.has_key) {
      return t('no key saved');
    }
    // "VN" is the store's name, not a word to translate.
    const vn = mine.store === 'vn' ? ' · VN' : '';
    if (mine.expired_at) {
      return `${t('key expired {date}: link again', { date: day.format(new Date(mine.expired_at)) })}${vn}`;
    }
    return `${
      mine.updated_at
        ? t('key saved {date}', { date: day.format(new Date(mine.updated_at)) })
        : t('key saved')
    }${vn}`;
  }

  return (
    <div className="gift-key">
      <p className="subtle">
        {t(
          'A store login lasts about a week. When it runs out, your codes wait until you link again.',
        )}
      </p>

      {isPending && <p className="empty loading">{t('Loading…')}</p>}
      {error && <p className="error">{error.message}</p>}
      {data !== undefined && data.length === 0 && (
        <p className="empty">{t('No character is linked to this account yet.')}</p>
      )}
      {notice && <p className="note">{notice}</p>}
      {problem && <p className="error">{t('Not saved: {problem}', { problem })}</p>}

      {data !== undefined && data.length > 0 && (
        <>
          <ul className="gift-key__list">
            {data.map((mine) => (
              <li key={mine.game_uid}>
                <strong>{mine.name}</strong>{' '}
                <span className={mine.expired_at ? 'error' : 'muted'}>{keyState(mine)}</span>
                {mine.has_key && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="link"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(mine.game_uid)}
                    >
                      {t('Remove key')}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>

          <GiftKeyQr onScanned={linkScanned} />

          <details className="gift-key__paste">
            <summary>{t('Or paste your Gift Center link')}</summary>
            <p className="subtle">
              {rich(
                t(
                  'Codes can only be sent to you with a key from your own Gift Center link (the part after {param}). It is a login token for your Dark War store account, so it is write-only: nobody, officers included, can read it back. It is used only to send gift codes to your character, and you can remove it at any time.',
                ),
                { param: <code>uuid=</code> },
              )}
            </p>
            {data.map((mine) => (
              <form
                key={mine.game_uid}
                className="migration-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  submit(mine.game_uid);
                }}
              >
                <p>
                  <strong>{mine.name}</strong>
                </p>
                <label>
                  {t('Your Gift Center link, or just the key')}
                  <input
                    type="password"
                    value={drafts[mine.game_uid] ?? ''}
                    onChange={(e) =>
                      setDrafts((now) => ({ ...now, [mine.game_uid]: e.target.value }))
                    }
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={agreed[mine.game_uid] ?? false}
                    onChange={(e) =>
                      setAgreed((now) => ({ ...now, [mine.game_uid]: e.target.checked }))
                    }
                  />{' '}
                  {t(
                    'I understand this is a login token and I want it used to send gift codes to {name}.',
                    { name: mine.name },
                  )}
                </label>
                <button
                  type="submit"
                  disabled={
                    save.isPending ||
                    !(agreed[mine.game_uid] ?? false) ||
                    !drafts[mine.game_uid]?.trim()
                  }
                >
                  {mine.has_key ? t('Replace key') : t('Save key')}
                </button>
              </form>
            ))}
          </details>
        </>
      )}
    </div>
  );
}
