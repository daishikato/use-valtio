import { startTransition, useEffect, useReducer, useState } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

/**
 * Returns a snapshot of a proxy that tracks what the component reads, and
 * re-renders the component when something that it read changes.
 *
 * It is like `useSnapshot` from `valtio`, but a write in `startTransition`
 * re-renders the component in that transition, at the cost of tearing. Don't
 * call `startTransition` in `batch` or in a callback of `subscribe`, where the
 * re-render comes too late for it.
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
  const takeSnapshot = () => snapshot(proxy) as object;
  const [[snapshotFromReducer, proxyFromReducer], rerender] = useReducer<
    readonly [object, State],
    undefined,
    []
  >(
    (prev) => {
      const nextSnapshot = takeSnapshot();
      if (prev[1] === proxy && !tracker.isChanged(prev[0], nextSnapshot)) {
        return prev;
      }
      return [nextSnapshot, proxy];
    },
    undefined,
    () => [takeSnapshot(), proxy],
  );
  let snapshotToReturn = snapshotFromReducer;
  if (proxyFromReducer !== proxy) {
    rerender();
    snapshotToReturn = takeSnapshot();
  }
  useEffect(() => {
    const unsubscribe = subscribe(proxy, rerender);
    rerender();
    return unsubscribe;
  }, [proxy]);
  useEffect(() => {
    // The snapshot is kept while nothing that was read from it changes, so what
    // this render was the first to read can be old.
    if (tracker.isNewReadChanged(snapshotToReturn, takeSnapshot())) {
      // An urgent update would reveal the state of a pending transition.
      startTransition(rerender);
    }
  });
  return tracker.track(snapshotToReturn) as Snapshot<State>;
}
