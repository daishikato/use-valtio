import { useEffect, useState } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { batch, proxy, ref, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { proxyMap, proxySet } from 'valtio/vanilla/utils';
import { useValtio } from 'use-valtio';

afterEach(cleanup);

// Returns the text on the screen, and how many times it was committed.
const renderRead = <State extends object>(
  state: State,
  read: (snap: Snapshot<State>) => unknown,
) => {
  const onCommit = vi.fn();
  const Component = () => {
    const snap = useValtio(state);
    useEffect(() => {
      onCommit();
    });
    return <div>{String(read(snap))}</div>;
  };
  const { container } = render(<Component />);
  return () => [container.textContent, onCommit.mock.calls.length];
};

describe('re-renders only for what the component reads', () => {
  test('nested object', () => {
    const state = proxy({ user: { name: 'Ann', age: 20 }, count: 0 });
    const result = renderRead(state, (snap) => snap.user.name);
    expect(result()).toEqual(['Ann', 1]);
    act(() => {
      ++state.count;
      ++state.user.age;
    });
    expect(result()).toEqual(['Ann', 1]);
    act(() => {
      state.user.name = 'Bob';
    });
    expect(result()).toEqual(['Bob', 2]);
  });

  test('replaced object', () => {
    const state = proxy({ user: { name: 'Ann' } });
    const result = renderRead(state, (snap) => snap.user.name);
    act(() => {
      state.user = { name: 'Bob' };
    });
    expect(result()).toEqual(['Bob', 2]);
    act(() => {
      state.user.name = 'Eve';
    });
    expect(result()).toEqual(['Eve', 3]);
  });

  test('class instance', () => {
    class User {
      name = 'Ann';
      age = 20;
      get label() {
        return `<${this.name}>`;
      }
    }
    const state = proxy({ user: new User() });
    const result = renderRead(state, (snap) => snap.user.label);
    act(() => {
      ++state.user.age;
    });
    expect(result()).toEqual(['<Ann>', 1]);
    act(() => {
      state.user.name = 'Bob';
    });
    expect(result()).toEqual(['<Bob>', 2]);
  });

  test('instance of another class with equal values', () => {
    class Cat {
      name = 'Kit';
      get kind() {
        return 'cat';
      }
    }
    class Dog {
      name = 'Kit';
      get kind() {
        return 'dog';
      }
    }
    const state = proxy<{ pet: Cat | Dog }>({ pet: new Cat() });
    const result = renderRead(state, (snap) => snap.pet.kind);
    act(() => {
      state.pet = new Dog();
    });
    expect(result()).toEqual(['dog', 2]);
  });

  test('getter that creates an array', () => {
    const state = proxy({
      numbers: [1, 2, 3],
      count: 0,
      get odd() {
        return this.numbers.filter((n) => n % 2);
      },
    });
    const result = renderRead(state, (snap) => snap.odd);
    expect(result()).toEqual(['1,3', 1]);
    act(() => {
      ++state.count;
    });
    expect(result()).toEqual(['1,3', 1]);
    act(() => {
      batch(() => state.numbers.push(4, 5));
    });
    expect(result()).toEqual(['1,3,5', 2]);
  });

  test('getter that is replaced', () => {
    const state = proxy({
      count: 1,
      other: 0,
      get result() {
        return this.count * 2;
      },
    });
    const result = renderRead(state, (snap) => snap.result);
    act(() => {
      Object.defineProperty(state, 'result', {
        get() {
          return this.count * 3;
        },
      });
      // defineProperty doesn't notify.
      ++state.other;
    });
    expect(result()).toEqual(['3', 2]);
  });

  test('proxyMap', () => {
    const state = proxy({
      map: proxyMap([
        ['a', 1],
        ['b', 1],
      ]),
    });
    const result = renderRead(state, (snap) => snap.map.get('a'));
    act(() => {
      state.map.set('b', 2);
      state.map.set('c', 2);
    });
    expect(result()).toEqual(['1', 1]);
    act(() => {
      state.map.set('a', 2);
    });
    expect(result()).toEqual(['2', 2]);
  });

  test('proxySet', () => {
    const state = proxySet([1]);
    const result = renderRead(state, (snap) => [...snap]);
    act(() => {
      state.add(1);
    });
    expect(result()).toEqual(['1', 1]);
    act(() => {
      state.add(2);
    });
    expect(result()).toEqual(['1,2', 2]);
  });

  test('keys', () => {
    const state = proxy<Record<string, number>>({ a: 1 });
    const keys = renderRead(state, (snap) => Object.keys(snap));
    const hasB = renderRead(state, (snap) => 'b' in snap);
    act(() => {
      ++state.a!;
    });
    expect(keys()).toEqual(['a', 1]);
    act(() => {
      state.c = 1;
    });
    expect(keys()).toEqual(['a,c', 2]);
    expect(hasB()).toEqual(['false', 1]);
    act(() => {
      state.b = 1;
    });
    expect(hasB()).toEqual(['true', 2]);
  });

  test('key whose value is read before its presence', () => {
    const state = proxy({ count: 0 });
    const result = renderRead(state, (snap) => [snap.count, 'count' in snap]);
    act(() => {
      ++state.count;
    });
    expect(result()).toEqual(['1,true', 2]);
  });

  test('cycle', () => {
    type Item = { name: string; count: number; self?: Item };
    const state = proxy<Item>({ name: 'a', count: 0 });
    state.self = state;
    const result = renderRead(state, (snap) => snap.self!.self!.name);
    act(() => {
      ++state.count;
    });
    expect(result()).toEqual(['a', 1]);
    act(() => {
      state.name = 'b';
    });
    expect(result()).toEqual(['b', 2]);
  });
});

describe('re-renders for any change of an object that is used as a whole', () => {
  test('object that is passed on', () => {
    const state = proxy({ user: { name: 'Ann' }, count: 0 });
    const result = renderRead(state, (snap) => typeof snap.user);
    act(() => {
      ++state.count;
    });
    expect(result()).toEqual(['object', 1]);
    act(() => {
      state.user.name = 'Bob';
    });
    expect(result()).toEqual(['object', 2]);
  });

  test('object that is looked up in a proxySet', () => {
    const state = proxy({ user: { name: 'Ann' }, selected: proxySet() });
    const result = renderRead(state, (snap) => snap.selected.has(snap.user));
    act(() => {
      state.user.name = 'Bob';
    });
    expect(result()).toEqual(['false', 2]);
  });
});

describe('shows the current value of a key that is read later', () => {
  test('in a render without a change', () => {
    const state = proxySet(['a']);
    const Component = ({ id }: { id: string }) => (
      <div>{String(useValtio(state).has(id))}</div>
    );
    const { container, rerender } = render(<Component id="a" />);
    act(() => {
      state.add('b');
    });
    rerender(<Component id="b" />);
    expect(container.textContent).toBe('true');
  });

  test('in a child that renders on its own', () => {
    const state = proxy({ user: { name: 'Ann', age: 20 } });
    let showAge: () => void;
    const Child = ({ user }: { user: { name: string; age: number } }) => {
      const [isAgeShown, setIsAgeShown] = useState(false);
      useEffect(() => {
        showAge = () => setIsAgeShown(true);
      });
      return <div>{isAgeShown ? user.age : user.name}</div>;
    };
    const Component = () => <Child user={useValtio(state).user} />;
    const { container } = render(<Component />);
    act(() => {
      ++state.user.age;
    });
    act(() => showAge());
    expect(container.textContent).toBe('21');
    act(() => {
      ++state.user.age;
    });
    expect(container.textContent).toBe('22');
  });
});

test('shows an old snapshot of a proxyMap that is stored later', () => {
  const map = proxyMap([['a', 1]]);
  const saved = snapshot(map);
  const state = proxy<{ map: typeof map; saved?: typeof saved }>({ map });
  const result = renderRead(state, (snap) => [
    snap.map.has('a'),
    snap.saved?.get('a'),
  ]);
  act(() => {
    state.map.set('a', 2);
  });
  act(() => {
    state.saved = saved;
  });
  expect(result()).toEqual(['true,1', 2]);
});

test.each([
  ['map', 'saved'],
  ['saved', 'map'],
] as const)(
  'tracks %s and %s apart, a proxyMap and its old snapshot',
  (...names) => {
    const map = proxyMap([
      ['a', 1],
      ['b', 1],
    ]);
    const state = proxy({ map, saved: snapshot(map) });
    let showB: () => void;
    const Child = ({ maps }: { maps: ReadonlyMap<string, number>[] }) => {
      const [id, setId] = useState('a');
      useEffect(() => {
        showB = () => setId('b');
      });
      return <div>{maps.map((item) => item.get(id)).join()}</div>;
    };
    const Component = () => {
      const snap = useValtio(state);
      return <Child maps={names.map((name) => snap[name])} />;
    };
    const { container } = render(<Component />);
    act(() => {
      state.map.set('b', 2);
    });
    act(() => showB());
    expect(container.textContent).toBe(names[0] === 'map' ? '2,1' : '1,2');
  },
);

test('returns an object marked with ref as it is', () => {
  const obj = ref({ count: 0 });
  const saved = ref(snapshot(proxy({ count: 0 })));
  const state = proxy({ obj, saved });
  const result = renderRead(state, (snap) => [
    snap.obj === obj,
    snap.saved === saved,
  ]);
  expect(result()).toEqual(['true,true', 1]);
});

test('returns a snapshot that is marked with ref after a read as it is', () => {
  const state = proxy<{ user: { name: string }; saved?: object }>({
    user: { name: 'Ann' },
  });
  let saved: object;
  const result = renderRead(state, (snap) => [
    snap.user.name,
    snap.saved === saved,
  ]);
  act(() => {
    saved = ref(snapshot(state).user);
    state.saved = saved;
  });
  expect(result()).toEqual(['Ann,true', 2]);
});

test('re-renders for a snapshot that is marked with ref later', () => {
  const state = proxy({ user: { name: 'Ann', age: 20 }, showAge: false });
  const result = renderRead(state, (snap) =>
    snap.showAge ? snap.user.age : snap.user.name,
  );
  ref(snapshot(state).user);
  act(() => {
    state.showAge = true;
  });
  expect(result()).toEqual(['20', 2]);
  act(() => {
    ++state.user.age;
  });
  expect(result()).toEqual(['21', 3]);
});

test('refuses a write to the snapshot', () => {
  const state = proxy<{ count: number; added?: number }>({ count: 0 });
  let snap: { count: number; added?: number };
  renderRead(state, (value) => (snap = value));
  expect(() => (snap.added = 1)).toThrow(TypeError);
  expect(() => delete (snap as { count?: number }).count).toThrow(TypeError);
  expect(() => Object.defineProperty(snap, 'added', { value: 1 })).toThrow(
    TypeError,
  );
  expect(snapshot(state)).toEqual({ count: 0 });
});

test('follows another proxy', () => {
  const states = [proxy({ count: 0 }), proxy({ count: 10 })] as const;
  const Component = ({ index }: { index: 0 | 1 }) => (
    <div>{useValtio(states[index]).count}</div>
  );
  const { container, rerender } = render(<Component index={0} />);
  rerender(<Component index={1} />);
  expect(container.textContent).toBe('10');
  act(() => {
    ++states[1].count;
  });
  expect(container.textContent).toBe('11');
});
