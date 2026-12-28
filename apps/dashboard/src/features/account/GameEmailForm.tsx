import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { supabase } from '../../lib/supabase';
import { type AccountAnswer, askAccount } from '../auth/gameAccount';
import { canSubmitEmail, emailProblem } from './email';

/** What an answer that is not a step forward says. */
function refusal(answer: AccountAnswer, t: Translate): string {
  switch (answer.state) {
    case 'wrong_code':
      return t('That code is wrong or too old.');
    case 'email_taken':
      return t('Another account already uses this address.');
    case 'bad_email':
      return t('That does not look like an address.');
    case 'busy':
      return t('Too many codes were sent. Try again in an hour.');
    default:
      return t('Adding an address does not work right now. Try again later.');
  }
}

/** Add an address to an account the game made (0461). A code goes to the new
 * address and nothing changes until it is typed here. Not Auth's own change of
 * address (EmailForm), which also asks the old one: nobody can read that. */
export function GameEmailForm() {
  const t = useT();
  const queryClient = useQueryClient();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: async (email: string) => {
      const answer = await askAccount({ action: 'email_start', email });
      if (answer.state !== 'code_sent') throw new Error(refusal(answer, t));
      return email;
    },
    onSuccess: (email) => {
      setSentTo(email);
      setCode('');
    },
  });
  const confirm = useMutation({
    mutationFn: async () => {
      const answer = await askAccount({ action: 'email_confirm', code });
      if (answer.state !== 'email_set') throw new Error(refusal(answer, t));
      // The session still names the old address until it is renewed.
      await supabase.auth.refreshSession();
      await queryClient.invalidateQueries({ queryKey: ['session'] });
    },
  });
  const problem = emailProblem(address, null, t);
  const error = send.error ?? confirm.error;

  if (sentTo !== null) {
    return (
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!confirm.isPending) confirm.mutate();
        }}
      >
        <p className="hint">
          {t('A code went to {email}. Type it here within 30 minutes.', { email: sentTo })}
        </p>
        <label htmlFor="email-code">
          {t('Code')}
          <input
            autoComplete="one-time-code"
            id="email-code"
            inputMode="numeric"
            onChange={(event) => setCode(event.target.value)}
            required
            value={code}
          />
        </label>
        <div className="row">
          <button disabled={confirm.isPending || code.trim() === ''} type="submit">
            {confirm.isPending ? t('Checking…') : t('Add this address')}
          </button>
          <button
            onClick={() => {
              setSentTo(null);
              confirm.reset();
            }}
            type="button"
          >
            {t('Use another address')}
          </button>
        </div>
        {error !== null && (
          <p className="error" role="alert">
            {error.message}
          </p>
        )}
      </form>
    );
  }

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmitEmail(address, null) && !send.isPending) send.mutate(address.trim());
      }}
    >
      <p className="hint">
        {t(
          'No address yet. Add one to sign in with it; a code sent there confirms it, and nothing changes before that.',
        )}
      </p>
      <label htmlFor="new-email">
        {t('New address')}
        <input
          autoComplete="email"
          id="new-email"
          onChange={(event) => setAddress(event.target.value)}
          type="email"
          value={address}
        />
      </label>
      {(problem ?? error?.message) != null && (
        <p className="error" role="alert">
          {problem ?? error?.message}
        </p>
      )}
      <div>
        <button disabled={!canSubmitEmail(address, null) || send.isPending} type="submit">
          {send.isPending ? t('Sending…') : t('Send the code')}
        </button>
      </div>
    </form>
  );
}
