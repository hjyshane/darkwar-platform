import { useT } from '../../lib/i18n';

/** Said in place of a block whose query failed, once per distinct reason. A
 * block with nothing wrong passes nulls and draws nothing. */
export function LoadFailure({ errors }: { errors: readonly (string | null | undefined)[] }) {
  const t = useT();
  const reasons = [...new Set(errors)].filter((error) => typeof error === 'string');
  return reasons.map((error) => (
    <p className="error" key={error} role="alert">
      {t('Could not load this part: {error}', { error })}
    </p>
  ));
}
