import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { supabase } from '../../lib/supabase';
import { readZone } from '../../lib/timezone';
import {
  STEP_CHOICES,
  type ShieldAlertRow,
  discordName,
  rowProblems,
  shieldLine,
  testMessage,
  toggleStep,
} from './shieldAlerts';

async function fetchShieldAlerts(): Promise<ShieldAlertRow[]> {
  const { data, error } = await supabase.rpc('my_shield_alerts');
  if (error) throw new Error(error.message);
  return (data ?? []) as ShieldAlertRow[];
}

async function fetchDiscordIdentity(): Promise<{ linked: boolean; name: string | null }> {
  const { data, error } = await supabase.auth.getUserIdentities();
  if (error) throw new Error(error.message);
  const discord = data.identities.find((identity) => identity.provider === 'discord');
  return { linked: discord !== undefined, name: discordName(discord?.identity_data) };
}

/** Your own characters' shield alerts (0367).
 *
 * Before a shield ends, the alliance channel picked for these mentions you.
 * The mention needs the Discord account Discord itself proved is yours: signing
 * in with Discord gives it, and so does "Connect Discord" (Supabase identity
 * linking, which the owner turns on in the Auth settings). Nobody types an id
 * here, so nobody can have the bot mention somebody else. */
export function ShieldAlertSetting() {
  const t = useT();
  const client = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const rows = useQuery({ queryKey: ['my-shield-alerts'], queryFn: fetchShieldAlerts });
  const discord = useQuery({ queryKey: ['my-discord-identity'], queryFn: fetchDiscordIdentity });

  const save = useMutation({
    mutationFn: async (input: { player: string; enabled: boolean; steps: number[] }) => {
      const { error } = await supabase.rpc('set_shield_alert', {
        p_player_id: input.player,
        p_enabled: input.enabled,
        p_steps: input.steps,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: async () => {
      setProblem(null);
      await client.invalidateQueries({ queryKey: ['my-shield-alerts'] });
    },
    onError: (e: Error) => setProblem(e.message),
  });

  const test = useMutation({
    mutationFn: async (player: string) => {
      const { data, error } = await supabase.rpc('send_shield_alert_test', { p_player_id: player });
      if (error) throw new Error(error.message);
      return { player, status: String(data) };
    },
    onSuccess: ({ player, status }) => {
      setProblem(null);
      setNotes((current) => ({ ...current, [player]: testMessage(status, t) }));
    },
    onError: (e: Error) => setProblem(e.message),
  });

  async function connectDiscord() {
    setProblem(null);
    // Back to the site's root, as the sign-in buttons do: the address
    // allow-list holds the origin, and the session is written on the way back.
    const { error } = await supabase.auth.linkIdentity({
      provider: 'discord',
      options: { redirectTo: window.location.origin },
    });
    if (error) setProblem(error.message);
  }

  if (rows.isPending) return <p className="muted">{t('Loading…')}</p>;
  if (rows.error) return <p className="error">{rows.error.message}</p>;

  const now = new Date();
  const zone = readZone();
  // The database decides whom a mention reaches; the identity list only names it.
  const linked = rows.data.some((row) => row.discord_linked) || discord.data?.linked === true;

  return (
    <>
      <p>
        {t(
          'Before one of your characters’ shield ends, the alliance Discord channel mentions you. The shield time is read from the map, so it is only as fresh as the last time the base was seen.',
        )}
      </p>
      <p>
        {t(
          'On the kill day (Saturday 02:00 to Sunday 02:00 UTC) it also mentions you when your base is seen without the shield it had.',
        )}
      </p>
      {linked ? (
        <p className="muted">
          {t('Discord: {name}', { name: discord.data?.name ?? t('connected') })}
        </p>
      ) : (
        <p>
          {t('Not connected to Discord. Alerts mention you by your Discord account.')}{' '}
          <button type="button" onClick={() => void connectDiscord()}>
            {t('Connect Discord')}
          </button>
        </p>
      )}
      {rows.data.length === 0 ? (
        <p className="empty">{t('No character is linked to this account yet.')}</p>
      ) : (
        <ul className="gift-key__list shield-alerts">
          {rows.data.map((row) => (
            <li key={row.player_id}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={row.enabled}
                  disabled={save.isPending}
                  onChange={(e) =>
                    save.mutate({
                      player: row.player_id,
                      enabled: e.target.checked,
                      steps: row.steps,
                    })
                  }
                />{' '}
                <strong>{row.name ?? row.game_uid}</strong>
              </label>
              <span className="muted"> {shieldLine(row, now, zone, t)}</span>
              {row.enabled && (
                <fieldset className="shield-alerts__steps" disabled={save.isPending}>
                  <legend className="visually-hidden">{t('When to mention you')}</legend>
                  {STEP_CHOICES.map((step) => (
                    <label className="check" key={step}>
                      <input
                        type="checkbox"
                        checked={row.steps.includes(step)}
                        onChange={() =>
                          save.mutate({
                            player: row.player_id,
                            enabled: true,
                            steps: toggleStep(row.steps, step),
                          })
                        }
                      />{' '}
                      {stepLabel(step, t)}
                    </label>
                  ))}
                </fieldset>
              )}
              {rowProblems(row, t).map((line) => (
                <p className="muted" key={line}>
                  {line}
                </p>
              ))}
              {row.last_error && row.last_delivered_at === null && (
                <p className="error">
                  {t('Last alert failed: {error}', { error: row.last_error })}
                </p>
              )}
              {row.enabled && (
                <p>
                  <button
                    type="button"
                    disabled={test.isPending}
                    onClick={() => test.mutate(row.player_id)}
                  >
                    {t('Send a test')}
                  </button>
                  {notes[row.player_id] && <span className="muted"> {notes[row.player_id]}</span>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="error">{problem}</p>}
    </>
  );
}

function stepLabel(step: number, t: Translate): string {
  switch (step) {
    case 180:
      return t('3 h before');
    case 60:
      return t('1 h before');
    case 30:
      return t('30 min before');
    case 10:
      return t('10 min before');
    default:
      return t('When it ends');
  }
}
