import { useEffect, useInsertionEffect, useMemo, useReducer } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

const createObserver = (proxy: object) => {
  const { track, isChanged, markWhole } = createTracker();
  let rendered = snapshot(proxy);
  let committed: object | undefined;
  // Differs from the committed one only in what the component didn't read.
  let latest = rendered;
  let isSettled = false;
  let isScheduled = false;

  const updateLatest = (current: object) => {
    if (!committed || !isChanged(committed, current)) {
      latest = current;
    }
  };

  return {
    track,
    render: (snapFromReducer: object) => {
      isScheduled = false;
      const current = snapshot(proxy);
      updateLatest(current);
      // The reducer returns the current one if this render is for its change.
      rendered = snapFromReducer === current ? current : latest;
      isSettled = false;
      return rendered;
    },
    commit: (snap: object) => {
      committed = snap;
      latest = snap;
      markWhole(snap);
    },
    shouldRender: () => {
      if (!isScheduled) {
        const current = snapshot(proxy);
        updateLatest(current);
        // Until the effects have run, more can be read from the rendered one.
        isScheduled =
          latest !== current || (!isSettled && rendered !== current);
      }
      return isScheduled;
    },
    settle: () => {
      isSettled = true;
    },
  };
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
 * Call it in each component that reads the state. A child that gets an object
 * from its parent, and renders on its own, can read an old value from it.
 *
 * @example
 * const Counter = () => {
 *   const { count } = useValtio(state);
 *   return <button onClick={() => ++state.count}>{count}</button>;
 * };
 */
export function useValtio<State extends object>(proxy: State): Snapshot<State> {
  // React Compiler would cache the result of `observer.render`.
  'use no memo';
  // per-proxy & per-hook observer, so that a memoized child gets the same object
  const observer = useMemo(() => createObserver(proxy), [proxy]);
  const [snapFromReducer, rerender] = useReducer(
    (_prev: object, snap?: object) => snap || snapshot(proxy as object),
    undefined,
    () => snapshot(proxy as object),
  );
  const snap = observer.render(snapFromReducer);
  if (snap !== snapFromReducer) {
    // React can discard a render without a state change, but it keeps the effect
    // dependencies, so an effect would not run for the new snapshot.
    rerender(snap);
  }
  // A layout effect is too late, as a child can read in its own before that.
  useInsertionEffect(() => observer.commit(snap));
  useEffect(() => {
    const onChange = () => {
      if (observer.shouldRender()) {
        rerender();
      }
    };
    const unsubscribe = subscribe(proxy, onChange);
    onChange();
    return unsubscribe;
  }, [proxy, observer]);
  useEffect(() => observer.settle());
  return observer.track(snap) as Snapshot<State>;
}
