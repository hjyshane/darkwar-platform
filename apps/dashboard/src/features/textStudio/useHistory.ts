// Undo for the Text studio's box. The browser keeps its own, but forgets it
// whenever the text is set by a button rather than typed, and most of what the
// studio does is buttons.

import { useCallback, useReducer } from 'react';

/** Typing with no longer a pause than this is one step. */
const TYPING_MS = 800;
const LIMIT = 200;

/** A stretch of small changes that undo together: typing, or a colour picker
 * being dragged. */
interface Run {
  source: 'keys' | 'picker';
  at: number;
}

interface Entry {
  text: string;
  /** Typed into an empty background: its ornaments are still to be put on. */
  loose: boolean;
}

interface History {
  past: readonly Entry[];
  now: Entry;
  future: readonly Entry[];
  /** The run the last change belongs to, or null if a button made it. */
  run: Run | null;
}

type Action =
  | { kind: 'set'; text: string; loose: boolean; run: Run | null }
  | { kind: 'amend'; text: string }
  | { kind: 'undo' }
  | { kind: 'redo' };

export function reduce(history: History, action: Action): History {
  const { past, now, future, run } = history;
  switch (action.kind) {
    case 'set': {
      if (action.text === now.text) return history;
      const continues =
        action.run !== null &&
        run?.source === action.run.source &&
        action.run.at - run.at < TYPING_MS;
      return {
        past: continues ? past : [...past, now].slice(-LIMIT),
        now: { text: action.text, loose: action.loose },
        future: [],
        run: action.run,
      };
    }
    case 'amend':
      return action.text === now.text
        ? history
        : { ...history, now: { text: action.text, loose: false } };
    case 'undo': {
      const previous = past[past.length - 1];
      if (previous === undefined) return history;
      return { past: past.slice(0, -1), now: previous, future: [now, ...future], run: null };
    }
    case 'redo': {
      const [next, ...rest] = future;
      if (next === undefined) return history;
      return { past: [...past, now], now: next, future: rest, run: null };
    }
  }
}

export function useHistory(first: () => string) {
  const [history, dispatch] = useReducer(reduce, null, () => ({
    past: [],
    now: { text: first(), loose: false },
    future: [],
    run: null,
  }));
  return {
    text: history.now.text,
    loose: history.now.loose,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    /** A change made by a button: always a step of its own. */
    set: useCallback(
      (text: string) => dispatch({ kind: 'set', text, loose: false, run: null }),
      [],
    ),
    /** One of a run of small changes. */
    nudge: useCallback(
      (text: string, source: Run['source'], loose = false) =>
        dispatch({ kind: 'set', text, loose, run: { source, at: Date.now() } }),
      [],
    ),
    /** The same step, written tidier: nothing new to undo. */
    amend: useCallback((text: string) => dispatch({ kind: 'amend', text }), []),
    undo: useCallback(() => dispatch({ kind: 'undo' }), []),
    redo: useCallback(() => dispatch({ kind: 'redo' }), []),
  };
}
