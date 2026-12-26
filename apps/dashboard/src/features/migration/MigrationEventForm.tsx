import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { SERVER_ZONE, fromInputValue, toInputValue } from '../../lib/timezone';
import { type MigrationEvent, countMigrationCandidates, deleteMigrationEvent } from './data';

/** What the delete asks before it goes: what it takes with it, and that a wrong name or
 * time is fixed with Save, which keeps the list. */
export function deleteQuestion(name: string, candidates: number): string {
  const list =
    candidates === 0
      ? 'Its candidate list is empty; its columns are deleted with it.'
      : `Its candidate list (${candidates} ${candidates === 1 ? 'person' : 'people'}) and its columns are deleted with it.`;
  const instead =
    'If only the name or a time is wrong, cancel and change it here instead — Save keeps the list.';
  return `Delete the migration “${name}”? ${list} This cannot be undone.\n\n${instead}`;
}

/** Add a migration, or set the two instants of the one on screen — or delete it.
 *
 * Both times are typed on the game's clock (UTC−2), because that is the clock
 * the migration is announced on. The database decides who may write — the
 * form only shows what it said.
 */
export function MigrationEventForm({
  event,
  onSaved,
  onDeleted,
}: {
  event: MigrationEvent | null;
  onSaved: (eventId: string) => void;
  onDeleted: () => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState(event?.name ?? '');
  const [baseline, setBaseline] = useState(toInputValue(event?.baseline_at ?? null, SERVER_ZONE));
  const [settled, setSettled] = useState(toInputValue(event?.settled_at ?? null, SERVER_ZONE));

  const save = useMutation({
    mutationFn: async (): Promise<string> => {
      const baselineAt = fromInputValue(baseline, SERVER_ZONE);
      if (name.trim() === '' || baselineAt === null) {
        throw new Error('A name and a baseline time are both needed.');
      }
      const row = {
        name: name.trim(),
        baseline_at: baselineAt,
        settled_at: fromInputValue(settled, SERVER_ZONE),
      };
      const query =
        event === null
          ? supabase.from('migration_events').insert(row)
          : supabase.from('migration_events').update(row).eq('event_id', event.event_id);
      const { data, error } = await query.select('event_id').single();
      if (error) {
        throw new Error(error.message);
      }
      return data.event_id;
    },
    onSuccess: async (eventId) => {
      await client.invalidateQueries({ queryKey: ['migration'] });
      onSaved(eventId);
    },
  });

  // Asked inside the mutation so the count is the one at the moment of asking.
  const remove = useMutation({
    mutationFn: async (target: MigrationEvent): Promise<boolean> => {
      const candidates = await countMigrationCandidates(target.event_id);
      if (!window.confirm(deleteQuestion(target.name, candidates))) {
        return false;
      }
      await deleteMigrationEvent(target.event_id);
      return true;
    },
    onSuccess: async (deleted) => {
      if (!deleted) return;
      await client.invalidateQueries({ queryKey: ['migration'] });
      onDeleted();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <form className="migration-form" onSubmit={submit}>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Migration 1" />
      </label>
      <label>
        Before side read at <span className="muted">(server time)</span>
        <input
          type="datetime-local"
          value={baseline}
          onChange={(e) => setBaseline(e.target.value)}
        />
      </label>
      <label>
        After side settled at <span className="muted">(blank while the window is open)</span>
        <input type="datetime-local" value={settled} onChange={(e) => setSettled(e.target.value)} />
      </label>
      <button type="submit" disabled={save.isPending || remove.isPending}>
        {event === null ? 'Add migration' : 'Save'}
      </button>
      {event !== null && (
        <button
          type="button"
          className="danger"
          disabled={save.isPending || remove.isPending}
          onClick={() => remove.mutate(event)}
        >
          Delete migration
        </button>
      )}
      {save.error && (
        <p className="error" role="alert">
          Not saved: {save.error.message}
        </p>
      )}
      {remove.error && (
        <p className="error" role="alert">
          Not deleted: {remove.error.message}
        </p>
      )}
    </form>
  );
}
