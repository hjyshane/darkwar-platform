import { useEffect, useState } from 'react';

/** A value that follows `value` after it has stopped changing for `ms`: what a
 * box that searches as you type sends, so a name typed in a burst is one
 * request and not one per letter. */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
