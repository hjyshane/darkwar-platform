import { useDeferredValue, useMemo } from 'react';

/** The result of `make`, worked out after the controls have moved. It takes a
 * tenth of a second or so, and more on a phone, which a slider or a pen
 * stroke must not wait for. `make` has to be memoized (`useCallback`). */
export function useArt<T>(make: () => T): T {
  const settled = useDeferredValue(make);
  return useMemo(() => settled(), [settled]);
}
