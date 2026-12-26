import { rich, useT } from '../lib/i18n';

/** Over an editor whose plan somebody else deleted. The draft stays; a restored
 * plan keeps its version, so the draft can be saved once it is back. */
export function PlanDeletedNotice({
  name,
  restoring,
  error,
  onRestore,
}: {
  name: string;
  restoring: boolean;
  error: Error | null;
  onRestore: () => void;
}) {
  const t = useT();
  return (
    <div className="hive-conflict" role="alert">
      <p>
        {rich(
          t(
            '{by} deleted {name}. Nothing on it can be saved until it is restored; anything you have not saved is still here.',
          ),
          { by: <strong>{t('Someone')}</strong>, name },
        )}
      </p>
      <p>
        <button disabled={restoring} onClick={onRestore} type="button">
          {restoring ? t('Restoring…') : t('Restore it')}
        </button>
      </p>
      {error && <p className="error">{error.message}</p>}
    </div>
  );
}
