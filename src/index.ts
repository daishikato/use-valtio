import { useEffect, useInsertionEffect, useMemo, useReducer } from 'react';
import { subscribe, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { createTracker } from './tracker.js';

const createObserver = (proxy: object) => {
  const { track, isChanged, markUnreadAsWhole } = createTracker();
  let committed = snapshot(proxy);
  let latestUnchanged = committed;
  let rendered = committed;
  let isSubscribed = false;
  let isScheduled = false;
  let isLastWriteSkipped = false;

  const isCommittedChanged = (current: object) =>
    isSubscribed && isChanged(committed, current);

  return {
    track,
    render: (snapFromReducer: object) => {
      isScheduled = false;
      const current = snapshot(proxy);
      if (!isCommittedChanged(current)) {
        latestUnchanged = current;
      }
      // React doesn't call the reducer again when it replays a suspended render.
      if (snapFromReducer !== rendered || !isCommittedChanged(rendered)) {
        rendered = snapFromReducer === current ? current : latestUnchanged;
      }
      return rendered;
    },
    commit: (snap: object) => {
      committed = snap;
      markUnreadAsWhole(snap);
      const current = snapshot(proxy);
      latestUnchanged = isChanged(snap, current) ? snap : current;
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
          latestUnchanged = current;
        }
        isScheduled =
          isRead || (rendered !== committed && isChanged(rendered, current));
        isLastWriteSkipped = !isScheduled;
      }
      return isScheduled;
    },
    hasMissed: () => isLastWriteSkipped && isCommittedChanged(snapshot(proxy)),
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
  const observer = useMemo(() => createObserver(proxy), [proxy]);
  const [snapFromReducer, rerender] = useReducer(
    (_prev: object, nextSnap?: object) => nextSnap || snapshot(proxy as object),
    undefined,
    () => snapshot(proxy as object),
  );
  const snap = observer.render(snapFromReducer);
  if (snap !== snapFromReducer) {
    // React keeps the effect dependencies of a render that it discards.
    rerender(snap);
  }
  // A child's layout effect can read the snapshot or write to the state.
  useInsertionEffect(() => observer.commit(snap));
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
    const rerenderIfMissed = () => {
      if (observer.hasMissed()) {
        rerender();
      }
    };
    rerenderIfMissed();
    queueMicrotask(rerenderIfMissed);
  });
  return observer.track(snap) as Snapshot<State>;
}
