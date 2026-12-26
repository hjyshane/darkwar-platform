import { useMutationState } from '@tanstack/react-query';
import { useT } from '../lib/i18n';
import { FAVOURITE_TOGGLE } from '../lib/useFavourites';

/** Says that a star was not saved, until one is. */
export function FavouriteProblem() {
  const t = useT();
  const last = useMutationState({
    filters: { mutationKey: FAVOURITE_TOGGLE },
    select: (mutation) => mutation.state,
  }).at(-1);
  if (last?.status !== 'error') return null;
  return (
    <p className="error" role="alert">
      {t('The favourite was not saved: {error}', { error: last.error?.message ?? '' })}
    </p>
  );
}
