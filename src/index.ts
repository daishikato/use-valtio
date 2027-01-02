import { useEffect, useLayoutEffect, useMemo, useReducer } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

// React 18 warns about a layout effect in server rendering.
const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect;

const createObserver = (proxy: object) => {
  const { track, isChanged, markWhole } = createTracker();
  let committed = snapshot(proxy);
  // Differs from the committed one only in what the component didn't read.
  let latest = committed;
  // Differs from the committed one until React commits it, if it does.
  let rendered = committed;
  // False also while `Activity` hides the component, which can still render.
  let isSubscribed = false;
  let isScheduled = false;
  // Whether the last write needed no re-render.
  let isSkipped = false;

  // Without a subscription, no re-render is pending that would show the change.
  const isCommittedChanged = (current: object) =>
    isSubscribed && isChanged(committed, current);

  return {
    track,
    render: (snapFromReducer: object) => {
      isScheduled = false;
      const current = snapshot(proxy);
      if (!isCommittedChanged(current)) {
        latest = current;
      }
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
      markWhole(snap);
      // A write can come between the render and the commit.
      const current = snapshot(proxy);
      latest = isChanged(snap, current) ? snap : current;
    },
    subscribe: (callback: () => void) => {
      isSubscribed = true;
      const unsubscribe = subscribe(proxy, callback);
      return () => {
        isSubscribed = false;
        unsubscribe();
      };
    },
    shouldRender: () => {
      if (!isScheduled) {
        const current = snapshot(proxy);
        const isRead = isCommittedChanged(current);
        if (!isRead) {
          latest = current;
        }
        // A render that is suspended has to end if what it read has changed.
        isScheduled =
          isRead || (rendered !== committed && isChanged(rendered, current));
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
  // `useEffect` is too late, as a child's runs before it and can read the result.
  useIsomorphicLayoutEffect(() => observer.commit(snap));
  useEffect(() => {
    const onChange = () => {
      if (observer.shouldRender()) {
        rerender();
      }
    };
    const unsubscribe = observer.subscribe(onChange);
    onChange();
    return unsubscribe;
  }, [observer]);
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
