import { startTransition, useEffect, useReducer, useState } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

/**
 * Returns a snapshot of a proxy that tracks what the component reads, and
 * re-renders the component when something that it read changes.
 *
 * It is like `useSnapshot` from `valtio`, but a write in `startTransition`
 * re-renders the component in that transition, at the cost of tearing.
 *
 * @example
 * const Counter = () => {
 *   const { count } = useValtio(state);
 *   return <button onClick={() => ++state.count}>{count}</button>;
 * };
 */
export function useValtio<State extends object>(proxy: State): Snapshot<State> {
  // Kept across renders, as a memoized child doesn't repeat its reads.
  const [tracker] = useState(createTracker);
  const [[snapshotFromReducer, proxyFromReducer], rerender] = useReducer<
    readonly [Snapshot<State>, State],
    undefined,
    []
  >(
    (prev) => {
      const nextSnapshot = snapshot(proxy);
      if (prev[1] === proxy && !tracker.isChanged(prev[0], nextSnapshot)) {
        // not changed
        return prev;
      }
      return [nextSnapshot, proxy];
    },
    undefined,
    () => [snapshot(proxy), proxy],
  );
  let snapshotToReturn = snapshotFromReducer;
  if (proxyFromReducer !== proxy) {
    rerender();
    snapshotToReturn = snapshot(proxy);
  }
  useEffect(() => {
    const unsubscribe = subscribe(proxy, rerender);
    rerender();
    return unsubscribe;
  }, [proxy]);
  useEffect(() => {
    // The value of a key that only this render has read can be old.
    if (tracker.isChanged(snapshotToReturn, snapshot(proxy))) {
      // An urgent update would reveal the state of a pending transition.
      startTransition(rerender);
    }
  });
  return tracker.track(snapshotToReturn as object) as Snapshot<State>;
}
