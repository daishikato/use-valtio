import { useEffect, useLayoutEffect, useReducer } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

const createView = (proxy: object, tracker = createTracker()) => {
  const snap = snapshot(proxy);
  return {
    proxy,
    tracker,
    committed: snap,
    // Differs from the committed one only in what the component didn't read.
    latest: snap,
  };
};

type View = ReturnType<typeof createView>;

const isViewChanged = (view: View) =>
  view.tracker.isChanged(view.committed, snapshot(view.proxy));

// A render can read a new key, which the committed snapshot can lack.
const takeLatest = (view: View) => {
  if (!isViewChanged(view)) {
    view.latest = snapshot(view.proxy);
  }
  return view.latest;
};

const commit = (view: View, snap: object) => {
  view.committed = snap;
  view.tracker.markWhole(snap);
};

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
  const [viewFromReducer, rerender] = useReducer<View, undefined, []>(
    (prev) => {
      if (prev.proxy !== proxy) {
        return createView(proxy);
      }
      // The same tracker gives a memoized child the same object if unchanged.
      return isViewChanged(prev) ? createView(proxy, prev.tracker) : prev;
    },
    undefined,
    () => createView(proxy),
  );
  let view = viewFromReducer;
  if (view.proxy !== proxy) {
    rerender();
    view = createView(proxy);
  }
  const snapshotToReturn = takeLatest(view);
  useLayoutEffect(() => commit(view, snapshotToReturn));
  useEffect(() => {
    const unsubscribe = subscribe(proxy, rerender);
    rerender();
    return unsubscribe;
  }, [proxy]);
  return view.tracker.track(snapshotToReturn) as Snapshot<State>;
}
