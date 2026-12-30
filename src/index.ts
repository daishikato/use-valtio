import { useEffect, useReducer, useState } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';
import type { Node } from './tracker.js';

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
  const getNextNode = () => tracker.getNode(snapshot(proxy) as object);
  const [[nodeFromReducer, proxyFromReducer], rerender] = useReducer<
    readonly [Node, State],
    undefined,
    []
  >(
    (prev) =>
      prev[1] === proxy && tracker.moveNode(prev[0], snapshot(proxy) as object)
        ? prev
        : [getNextNode(), proxy],
    undefined,
    () => [getNextNode(), proxy],
  );
  let nodeToReturn = nodeFromReducer;
  if (proxyFromReducer !== proxy) {
    rerender();
    nodeToReturn = getNextNode();
  }
  useEffect(() => {
    const unsubscribe = subscribe(proxy, rerender);
    rerender();
    return unsubscribe;
  }, [proxy]);
  return nodeToReturn.tracked as Snapshot<State>;
}
