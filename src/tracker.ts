import {
  unstable_isRef as isRef,
  unstable_snapshotBrand as snapshotBrand,
} from 'valtio/vanilla';

type Key = string | symbol;

// Also the handler of its tracked object, so that all nodes share the traps.
export type Node = ProxyHandler<object> & {
  snap: object;
  tracked: object;
  // Whether the value of the key was read, or only whether the key is there.
  keys: Map<Key, boolean>;
  areOwnKeysRead: boolean;
};

const canTrack = (value: unknown): value is object =>
  typeof value === 'object' &&
  value !== null &&
  Object.prototype.hasOwnProperty.call(value, snapshotBrand) &&
  !isRef(value);

const haveSameSource = (prev: object, next: object) =>
  Reflect.get(prev, snapshotBrand) === Reflect.get(next, snapshotBrand);

const areOwnKeysChanged = (prev: object, next: object) => {
  const prevKeys = Reflect.ownKeys(prev);
  const nextKeys = Reflect.ownKeys(next);
  return (
    prevKeys.length !== nextKeys.length ||
    prevKeys.some((key, i) => key !== nextKeys[i])
  );
};

const recordKey = (node: Node, key: Key, isValueRead: boolean) => {
  if (key !== snapshotBrand) {
    node.keys.set(key, isValueRead || !!node.keys.get(key));
  }
};

export const createTracker = () => {
  // Keyed by the snapshot that the node has now.
  const nodes = new WeakMap<object, Node>();

  const traps = {
    get(this: Node, _target: object, key: Key, receiver: unknown): unknown {
      recordKey(this, key, true);
      const desc = Reflect.getOwnPropertyDescriptor(this.snap, key);
      if (!desc || !('value' in desc)) {
        // A getter runs on the tracked object, so its reads are recorded too.
        return Reflect.get(this.snap, key, receiver);
      }
      return canTrack(desc.value) ? getNode(desc.value).tracked : desc.value;
    },
    has(this: Node, _target: object, key: Key) {
      recordKey(this, key, false);
      return Reflect.has(this.snap, key);
    },
    getOwnPropertyDescriptor(this: Node, _target: object, key: Key) {
      recordKey(this, key, false);
      return Reflect.getOwnPropertyDescriptor(this.snap, key);
    },
    ownKeys(this: Node) {
      this.areOwnKeysRead = true;
      return Reflect.ownKeys(this.snap);
    },
    // Other components share the snapshot, so a write to it is refused.
    set: () => false,
    deleteProperty: () => false,
    defineProperty: () => false,
  };

  const getNode = (snap: object): Node => {
    const found = nodes.get(snap);
    if (found) {
      return found;
    }
    const node: Node = {
      ...traps,
      snap,
      tracked: snap,
      keys: new Map(),
      areOwnKeysRead: false,
    };
    node.tracked = new Proxy(snap, node);
    nodes.set(snap, node);
    return node;
  };

  const isChanged = (
    node: Node,
    next: unknown,
    nextSnaps: Map<Node, object>,
  ): boolean => {
    // Ends a cycle, and tells a proxyMap from an old snapshot with its node.
    if (nextSnaps.has(node)) {
      return nextSnaps.get(node) !== next;
    }
    const { snap, keys, areOwnKeysRead } = node;
    if (snap === next) {
      nextSnaps.set(node, snap);
      return false;
    }
    if (
      // An object with no reads under it is used as a whole.
      (!keys.size && !areOwnKeysRead) ||
      !canTrack(next) ||
      !haveSameSource(snap, next)
    ) {
      return true;
    }
    nextSnaps.set(node, next);
    for (const [key, isValueRead] of keys) {
      const prevDesc = Reflect.getOwnPropertyDescriptor(snap, key);
      const nextDesc = Reflect.getOwnPropertyDescriptor(next, key);
      if (
        prevDesc?.enumerable !== nextDesc?.enumerable ||
        (isValueRead &&
          (prevDesc?.get !== nextDesc?.get ||
            isValueChanged(prevDesc?.value, nextDesc?.value, nextSnaps)))
      ) {
        return true;
      }
    }
    return areOwnKeysRead && areOwnKeysChanged(snap, next);
  };

  const isValueChanged = (
    prev: unknown,
    next: unknown,
    nextSnaps: Map<Node, object>,
  ) => {
    const node = canTrack(prev) && nodes.get(prev);
    return node ? isChanged(node, next, nextSnaps) : !Object.is(prev, next);
  };

  // Moves the node, and those under it, to the next snapshot if nothing that
  // was read from them changed. So a later read of another key isn't old.
  const moveNode = (node: Node, next: object) => {
    const nextSnaps = new Map<Node, object>();
    if (isChanged(node, next, nextSnaps)) {
      return false;
    }
    nextSnaps.forEach((nextSnap, movedNode) => {
      nodes.delete(movedNode.snap);
      movedNode.snap = nextSnap;
      nodes.set(nextSnap, movedNode);
    });
    return true;
  };

  return { getNode, moveNode };
};
