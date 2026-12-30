import { useEffect, useInsertionEffect, useMemo, useReducer } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

const createView = (proxy: object) => {
  const snap = snapshot(proxy);
  return {
    proxy,
    committed: snap,
    // Differs from the committed one only in what the component didn't read.
    latest: snap,
  };
};

type View = ReturnType<typeof createView>;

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
  // per-proxy & per-hook tracker, so that a memoized child gets the same object
  // eslint-disable-next-line react-hooks/react-compiler
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tracker = useMemo(() => createTracker(), [proxy]);
  const isViewChanged = (view: View) =>
    tracker.isChanged(view.committed, snapshot(view.proxy));
  const [viewFromReducer, rerender] = useReducer<View, undefined, []>(
    (prev) =>
      prev.proxy !== proxy || isViewChanged(prev) ? createView(proxy) : prev,
    undefined,
    () => createView(proxy),
  );
  let view = viewFromReducer;
  if (view.proxy !== proxy) {
    rerender();
    view = createView(proxy);
  }
  // This render can read a new key, which the committed snapshot can lack.
  if (!isViewChanged(view)) {
    view.latest = snapshot(view.proxy);
  }
  const snapshotToReturn = view.latest;
  // A layout effect is too late, as a child can read in its own before that.
  useInsertionEffect(() => {
    view.committed = snapshotToReturn;
    tracker.markWhole(snapshotToReturn);
  });
  useEffect(() => {
    const unsubscribe = subscribe(proxy, rerender);
    rerender();
    return unsubscribe;
  }, [proxy]);
  return tracker.track(snapshotToReturn) as Snapshot<State>;
}
