import {
  unstable_isRef as isRef,
  unstable_snapshotBrand as snapshotBrand,
} from 'valtio/vanilla';

type Key = string | symbol;

// Also the handler of its tracked object, so that all nodes share the traps.
type Node = ProxyHandler<object> & {
  tracked: object;
  // Whether the value of the key was read, or only whether the key is there.
  keys: Map<Key, boolean>;
  areOwnKeysRead: boolean;
  isWhole: boolean;
};

const canTrack = (value: unknown): value is object =>
  typeof value === 'object' &&
  value !== null &&
  Object.prototype.hasOwnProperty.call(value, snapshotBrand) &&
  !isRef(value);

const haveSameSource = (prev: object, next: object) =>
  Reflect.get(prev, snapshotBrand) === Reflect.get(next, snapshotBrand);

const hasReads = ({ keys, areOwnKeysRead }: Node) =>
  keys.size > 0 || areOwnKeysRead;

const areOwnKeysChanged = (prev: object, next: object) => {
  const prevKeys = Reflect.ownKeys(prev);
  const nextKeys = Reflect.ownKeys(next);
  return (
    prevKeys.length !== nextKeys.length ||
    prevKeys.some((key, i) => key !== nextKeys[i])
  );
};

export const createTracker = () => {
  const nodes = new WeakMap<object, Node>();

  const recordKey = ({ keys }: Node, key: Key, isValueRead: boolean) => {
    if (key !== snapshotBrand && !keys.get(key)) {
      keys.set(key, isValueRead);
    }
  };

  const traps = {
    get(this: Node, snap: object, key: Key, receiver: unknown): unknown {
      recordKey(this, key, true);
      const desc = Reflect.getOwnPropertyDescriptor(snap, key);
      if (!desc || !('value' in desc)) {
        // A getter runs on the tracked object, so its reads are recorded too.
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
    // Other components share the snapshot, so a write to it is refused.
    set: () => false,
    deleteProperty: () => false,
  };

  const track = (snap: object): object => {
    let node = nodes.get(snap);
    if (!node) {
      node = {
        ...traps,
        tracked: snap,
        keys: new Map(),
        areOwnKeysRead: false,
        isWhole: false,
      };
      node.tracked = new Proxy(snap, node);
      nodes.set(snap, node);
    }
    return node.tracked;
  };

  const isChanged = (
    prev: object,
    next: object,
    compared = new Map<object, object>(),
  ): boolean => {
    if (prev === next) {
      return false;
    }
    const node = nodes.get(prev);
    if (
      !node ||
      node.isWhole ||
      !hasReads(node) ||
      !haveSameSource(prev, next)
    ) {
      return true;
    }
    // so that a cycle ends
    if (compared.get(prev) === next) {
      return false;
    }
    compared.set(prev, next);
    for (const [key, isValueRead] of node.keys) {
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
            ? isChanged(prevValue, nextValue, compared)
            : !Object.is(prevValue, nextValue))
        ) {
          return true;
        }
      }
    }
    return node.areOwnKeysRead && areOwnKeysChanged(prev, next);
  };

  // An object with no reads under it at the commit is used as a whole. A read
  // after that, such as one by React's development tools, doesn't change it.
  const markWhole = (snap: object, marked = new Set<object>()) => {
    const node = nodes.get(snap);
    if (!node || marked.has(snap)) {
      return;
    }
    marked.add(snap);
    node.isWhole ||= !hasReads(node);
    node.keys.forEach((_isValueRead, key) => {
      const value = Reflect.getOwnPropertyDescriptor(snap, key)?.value;
      if (canTrack(value)) {
        markWhole(value, marked);
      }
    });
  };

  return { track, isChanged, markWhole };
};
