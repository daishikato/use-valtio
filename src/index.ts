import { useEffect, useInsertionEffect, useMemo, useReducer } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

const createObserver = (proxy: object) => {
  const { track, isChanged, markWhole } = createTracker();
  let committed: object | undefined;
  // Differs from the committed one only in what the component didn't read.
  let latest = snapshot(proxy);
  // Differs from the committed one until React commits it, if it does.
  let rendered = latest;
  let isScheduled = false;
  // Whether the last write needed no re-render.
  let isSkipped = false;

  const isCommittedChanged = (current: object) =>
    !!committed && isChanged(committed, current);

  const updateLatest = (current: object) => {
    if (!isCommittedChanged(current)) {
      latest = current;
    }
  };

  return {
    track,
    render: (snapFromReducer: object) => {
      isScheduled = false;
      const current = snapshot(proxy);
      updateLatest(current);
      // React keeps the result of the reducer when it replays a render that was
      // suspended, so it can be the current one of an earlier call.
      if (snapFromReducer !== rendered || !isCommittedChanged(rendered)) {
        // The reducer returns the current one if this render is for its change.
        rendered = snapFromReducer === current ? current : latest;
      }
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
        // A render that is suspended has to end if what it read has changed.
        isScheduled =
          latest !== current ||
          (rendered !== committed && isChanged(rendered, current));
        isSkipped = !isScheduled;
      }
      return isScheduled;
    },
    hasMissed: () => isSkipped && isCommittedChanged(snapshot(proxy)),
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
 * `trackWhole` from `valtio` doesn't work with the result.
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
  useEffect(() => {
    // A write is skipped by what was read before it, but a render that isn't
    // committed yet, or an effect, can still read what it has changed.
    const checkSkipped = () => {
      if (observer.hasMissed()) {
        rerender();
      }
    };
    checkSkipped();
    // for the effects of the component, which run after this one
    queueMicrotask(checkSkipped);
  });
  return observer.track(snap) as Snapshot<State>;
}
