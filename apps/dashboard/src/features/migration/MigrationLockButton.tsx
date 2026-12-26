import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type MigrationEvent, setMigrationLock } from './data';

/** What locking or unlocking asks first. */
export function lockQuestion(name: string, lock: boolean): string {
  const what = 'Its name, times and candidate list';
  return lock
    ? `Lock the migration “${name}”? ${what} become read-only, and it cannot be deleted, until someone unlocks it.`
    : `Unlock the migration “${name}”? ${what} can be changed, and it can be deleted, again.`;
}

/** Lock a concluded migration, or unlock it (0401). The database refuses edits while it is
 * locked; this only asks first and shows what the database said. */
export function MigrationLockButton({
  event,
  onLocked,
}: {
  event: MigrationEvent;
  onLocked?: () => void;
}) {
  const client = useQueryClient();
  const lock = event.locked_at === null;

  const toggle = useMutation({
    mutationFn: async (): Promise<boolean> => {
      if (!window.confirm(lockQuestion(event.name, lock))) {
        return false;
      }
      await setMigrationLock(event.event_id, lock);
      return true;
    },
    onSuccess: async (done) => {
      if (!done) return;
      await client.invalidateQueries({ queryKey: ['migration'] });
      if (lock) onLocked?.();
    },
  });

  return (
    <>
      <button type="button" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
        {lock ? 'Lock' : 'Unlock'}
      </button>
      {toggle.error && (
        <p className="error" role="alert">
          Not {lock ? 'locked' : 'unlocked'}: {toggle.error.message}
        </p>
      )}
    </>
  );
}
