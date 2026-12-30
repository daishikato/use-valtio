import {
  unstable_isRef as isRef,
  unstable_snapshotBrand as snapshotBrand,
} from 'valtio/vanilla';

type Key = string | symbol;

type Reads = {
  // Whether the value of the key was read, or only whether the key is there.
  keys: Map<Key, boolean>;
  ownKeys: boolean;
};

const isObject = (x: unknown): x is object =>
  typeof x === 'object' && x !== null;

const isSnapshot = (value: unknown): boolean =>
  isObject(value) && Object.prototype.hasOwnProperty.call(value, snapshotBrand);

const haveSameSource = (prev: object, next: object): boolean =>
  Reflect.get(prev, snapshotBrand) === Reflect.get(next, snapshotBrand);

const areOwnKeysChanged = (prev: object, next: object): boolean => {
  const prevKeys = Reflect.ownKeys(prev);
  const nextKeys = Reflect.ownKeys(next);
  return (
    prevKeys.length !== nextKeys.length ||
    prevKeys.some((key, i) => key !== nextKeys[i])
  );
};

export const createTracker = () => {
  // Both are keyed by the snapshot.
  const trackedObjects = new WeakMap<object, object>();
  const readsMap = new WeakMap<object, Reads>();

  const getReads = (snap: object): Reads => {
    let reads = readsMap.get(snap);
    if (!reads) {
      reads = { keys: new Map(), ownKeys: false };
      readsMap.set(snap, reads);
    }
    return reads;
  };

  const recordKey = (snap: object, key: Key, isValueRead: boolean) => {
    if (key !== snapshotBrand) {
      const { keys } = getReads(snap);
      keys.set(key, isValueRead || !!keys.get(key));
    }
  };

  const handler: ProxyHandler<object> = {
    get(snap, key, receiver) {
      recordKey(snap, key, true);
      const desc = Reflect.getOwnPropertyDescriptor(snap, key);
      if (!desc || !('value' in desc)) {
        // A getter runs on the tracked object, so its reads are recorded too.
        return Reflect.get(snap, key, receiver);
      }
      const { value } = desc;
      // One that was marked with ref after it was tracked stays tracked.
      return trackedObjects.has(value) || (isSnapshot(value) && !isRef(value))
        ? track(value)
        : value;
    },
    has(snap, key) {
      recordKey(snap, key, false);
      return Reflect.has(snap, key);
    },
    getOwnPropertyDescriptor(snap, key) {
      recordKey(snap, key, false);
      return Reflect.getOwnPropertyDescriptor(snap, key);
    },
    ownKeys(snap) {
      getReads(snap).ownKeys = true;
      return Reflect.ownKeys(snap);
    },
    // Other components share the snapshot, so a write to it is refused.
    set: () => false,
    deleteProperty: () => false,
  };

  const track = (snap: object): object => {
    let tracked = trackedObjects.get(snap);
    if (!tracked) {
      tracked = new Proxy(snap, handler);
      trackedObjects.set(snap, tracked);
    }
    return tracked;
  };

  const isChanged = (
    prev: unknown,
    next: unknown,
    // The pairs compared so far, so that a cycle ends.
    compared = new Map<unknown, unknown>(),
  ): boolean => {
    if (Object.is(prev, next)) {
      return false;
    }
    const reads = isObject(prev) && readsMap.get(prev);
    // An object with no reads under it is used as a whole.
    if (!reads || !isObject(next) || !haveSameSource(prev, next)) {
      return true;
    }
    if (compared.get(prev) === next) {
      return false;
    }
    compared.set(prev, next);
    for (const [key, isValueRead] of reads.keys) {
      const prevDesc = Reflect.getOwnPropertyDescriptor(prev, key);
      const nextDesc = Reflect.getOwnPropertyDescriptor(next, key);
      if (
        prevDesc?.enumerable !== nextDesc?.enumerable ||
        (isValueRead &&
          (prevDesc?.get !== nextDesc?.get ||
            isChanged(prevDesc?.value, nextDesc?.value, compared)))
      ) {
        return true;
      }
    }
    return reads.ownKeys && areOwnKeysChanged(prev, next);
  };

  return { track, isChanged };
};
