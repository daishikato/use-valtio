import {
  unstable_isRef as isRef,
  unstable_snapshotBrand as snapshotBrand,
} from 'valtio/vanilla';

type Key = string | symbol;

type Node = ProxyHandler<object> & {
  tracked: object;
  isValueReadByKey: Map<Key, boolean>;
  areOwnKeysRead: boolean;
  isWhole: boolean;
};

const canTrack = (value: unknown): value is object =>
  typeof value === 'object' &&
  value !== null &&
  !isRef(value) &&
  snapshotBrand in value;

const haveSameSource = (prev: object, next: object) =>
  Reflect.get(prev, snapshotBrand) === Reflect.get(next, snapshotBrand);

const hasReads = ({ isValueReadByKey, areOwnKeysRead }: Node) =>
  isValueReadByKey.size > 0 || areOwnKeysRead;

const areOwnKeysChanged = (prev: object, next: object) => {
  const prevKeys = Reflect.ownKeys(prev);
  const nextKeys = Reflect.ownKeys(next);
  return (
    prevKeys.length !== nextKeys.length ||
    prevKeys.some((key, i) => key !== nextKeys[i])
  );
};

export function createTracker() {
  const nodeBySnap = new WeakMap<object, Node>();

  const recordKey = (
    { isValueReadByKey }: Node,
    key: Key,
    isValueRead: boolean,
  ) => {
    if (key !== snapshotBrand && !isValueReadByKey.get(key)) {
      isValueReadByKey.set(key, isValueRead);
    }
  };

  const traps = {
    get(this: Node, snap: object, key: Key, receiver: unknown): unknown {
      recordKey(this, key, true);
      const desc = Reflect.getOwnPropertyDescriptor(snap, key);
      if (!desc || !('value' in desc)) {
        return Reflect.get(snap, key, receiver);
      }
      return canTrack(desc.value) ? track(desc.value) : desc.value;
    },
    has(this: Node, snap: object, key: Key) {
      recordKey(this, key, false);
      return Reflect.has(snap, key);
    },
    getOwnPropertyDescriptor(this: Node, snap: object, key: Key) {
      recordKey(this, key, false);
      return Reflect.getOwnPropertyDescriptor(snap, key);
    },
    ownKeys(this: Node, snap: object) {
      this.areOwnKeysRead = true;
      return Reflect.ownKeys(snap);
    },
    set: () => false,
    deleteProperty: () => false,
  };

  const track = (snap: object): object => {
    let node = nodeBySnap.get(snap);
    if (!node) {
      node = {
        ...traps,
        tracked: snap,
        isValueReadByKey: new Map(),
        areOwnKeysRead: false,
        isWhole: false,
      };
      node.tracked = new Proxy(snap, node);
      nodeBySnap.set(snap, node);
    }
    return node.tracked;
  };

  const isChanged = (
    prev: object,
    next: object,
    comparedNextByPrev = new Map<object, object>(),
  ): boolean => {
    if (prev === next) {
      return false;
    }
    const node = nodeBySnap.get(prev);
    if (
      !node ||
      node.isWhole ||
      !hasReads(node) ||
      !haveSameSource(prev, next)
    ) {
      return true;
    }
    if (comparedNextByPrev.get(prev) === next) {
      return false;
    }
    comparedNextByPrev.set(prev, next);
    for (const [key, isValueRead] of node.isValueReadByKey) {
      const prevDesc = Reflect.getOwnPropertyDescriptor(prev, key);
      const nextDesc = Reflect.getOwnPropertyDescriptor(next, key);
      if (prevDesc?.enumerable !== nextDesc?.enumerable) {
        return true;
      }
      if (isValueRead) {
        const prevValue = prevDesc?.value;
        const nextValue = nextDesc?.value;
        if (
          prevDesc?.get !== nextDesc?.get ||
          (canTrack(prevValue) && canTrack(nextValue)
            ? isChanged(prevValue, nextValue, comparedNextByPrev)
            : !Object.is(prevValue, nextValue))
        ) {
          return true;
        }
      }
    }
    return node.areOwnKeysRead && areOwnKeysChanged(prev, next);
  };

  const markUnreadAsWhole = (snap: object, marked = new Set<object>()) => {
    const node = nodeBySnap.get(snap);
    if (!node || marked.has(snap)) {
      return;
    }
    marked.add(snap);
    node.isWhole ||= !hasReads(node);
    node.isValueReadByKey.forEach((_isValueRead, key) => {
      const value = Reflect.getOwnPropertyDescriptor(snap, key)?.value;
      if (canTrack(value)) {
        markUnreadAsWhole(value, marked);
      }
    });
  };

  return { track, isChanged, markUnreadAsWhole };
}
