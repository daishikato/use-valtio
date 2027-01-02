import {
  Activity,
  memo,
  useEffect,
  useLayoutEffect,
  useReducer,
  useState,
} from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { batch, proxy, ref, snapshot } from 'valtio/vanilla';
import type { Snapshot } from 'valtio/vanilla';
import { proxyMap, proxySet } from 'valtio/vanilla/utils';
import { useValtio } from 'use-valtio';

afterEach(cleanup);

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
    act(() => {
      ++state.user.age;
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
    const hasOwnB = renderRead(state, (snap) =>
      Object.prototype.hasOwnProperty.call(snap, 'b'),
    );
    act(() => {
      ++state.a!;
    });
    expect(keys()).toEqual(['a', 1]);
    act(() => {
      state.c = 1;
    });
    expect(keys()).toEqual(['a,c', 2]);
    expect(hasB()).toEqual(['false', 1]);
    expect(hasOwnB()).toEqual(['false', 1]);
    act(() => {
      state.b = 1;
    });
    expect(hasB()).toEqual(['true', 2]);
    expect(hasOwnB()).toEqual(['true', 2]);
  });

  test('key that stops being enumerable', () => {
    const state = proxy<{ a: number; b?: number }>({ a: 1, b: 2 });
    const keys = renderRead(state, (snap) => Object.keys(snap));
    act(() => {
      batch(() => {
        delete state.b;
        Object.defineProperty(state, 'b', { value: 2, enumerable: false });
      });
    });
    expect(keys()).toEqual(['a', 2]);
  });

  test('order of keys', () => {
    const state = proxy<{ [id: string]: number }>({ a: 1, b: 2 });
    const result = renderRead(state, (snap) => Object.keys(snap).join());
    expect(result()).toEqual(['a,b', 1]);
    act(() => {
      batch(() => {
        delete state.a;
        state.a = 1;
      });
    });
    expect(result()).toEqual(['b,a', 2]);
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

  test('object that an effect depends on and reads under', () => {
    const state = proxy({ user: { name: 'Ann', age: 20 }, count: 0 });
    const onSave = vi.fn();
    const Saver = ({ user }: { user: { name: string } }) => {
      useEffect(() => {
        onSave(user.name);
      }, [user]);
      return null;
    };
    const Component = () => {
      const { user, count } = useValtio(state);
      return (
        <>
          <Saver user={user} />
          {count}
        </>
      );
    };
    render(<Component />);
    act(() => {
      ++state.count;
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    act(() => {
      ++state.user.age;
    });
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('object that a child reads when it renders on its own', () => {
    const state = proxy({ user: { name: 'Ann', address: { city: 'Oslo' } } });
    const onRender = vi.fn();
    const Child = ({ user }: { user: Snapshot<typeof state.user> }) => {
      const [isOpen, open] = useReducer(() => true, false);
      onRender(isOpen ? typeof user.address : user.name);
      return <button onClick={open} />;
    };
    const Component = () => <Child user={useValtio(state).user} />;
    const { getByRole } = render(<Component />);
    act(() => getByRole('button').click());
    onRender.mockClear();
    act(() => {
      state.user.address.city = 'Rome';
    });
    expect(onRender).toHaveBeenCalledTimes(1);
  });

  test('object that was read under in another proxy', () => {
    const user = proxy({ name: 'Ann', age: 20 });
    const states = [proxy({ user }), proxy({ user })] as const;
    const onCommit = vi.fn();
    const Component = ({ index }: { index: 0 | 1 }) => {
      const snap = useValtio(states[index]);
      useEffect(() => {
        onCommit();
      });
      return <div>{index ? typeof snap.user : snap.user.name}</div>;
    };
    const { rerender } = render(<Component index={0} />);
    rerender(<Component index={1} />);
    onCommit.mockClear();
    act(() => {
      ++user.age;
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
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

test('reads a key that was added before the render', () => {
  const state = proxy<{ users: Record<string, { name: string }> }>({
    users: { a: { name: 'Ann' } },
  });
  const onCommit = vi.fn();
  const Component = ({ id }: { id: string }) => {
    const { name } = useValtio(state).users[id]!;
    useEffect(() => {
      onCommit();
    });
    return <div>{name}</div>;
  };
  const { container, rerender } = render(<Component id="a" />);
  act(() => {
    state.users.b = { name: 'Bob' };
  });
  expect(onCommit).toHaveBeenCalledTimes(1);
  rerender(<Component id="b" />);
  expect(container.textContent).toBe('Bob');
  expect(onCommit).toHaveBeenCalledTimes(2);
  act(() => {
    state.users.b!.name = 'Ben';
  });
  expect(container.textContent).toBe('Ben');
});

test('does not call the component for a change that it does not read', () => {
  const state = proxy({ user: { name: 'Ann', age: 20 }, count: 0 });
  const onRender = vi.fn();
  const Component = () => {
    onRender();
    return <div>{useValtio(state).user.name}</div>;
  };
  render(<Component />);
  act(() => {
    ++state.count;
    ++state.user.age;
  });
  expect(onRender).toHaveBeenCalledTimes(1);
});

test('runs an effect again for what only the effect reads', () => {
  const state = proxy({ user: { name: 'Ann', age: 20, plan: 'free' } });
  const onEffect = vi.fn();
  const Component = () => {
    const { user } = useValtio(state);
    const [count, setCount] = useState(0);
    // React calls the component for this, and then discards the result.
    const [, updateNothing] = useReducer(() => 0, 0);
    useEffect(() => {
      onEffect(user.plan);
    }, [user]);
    return (
      <>
        <button onClick={updateNothing}>{user.name}</button>
        <button onClick={() => setCount(count + 1)}>{count}</button>
      </>
    );
  };
  const { getAllByRole } = render(<Component />);
  act(() => {
    ++state.user.age;
  });
  getAllByRole('button').forEach((button) => act(() => button.click()));
  act(() => {
    state.user.plan = 'pro';
  });
  expect(onEffect).toHaveBeenLastCalledWith('pro');
});

test('returns the same object to a memoized child until it changes', () => {
  const state = proxy({ user: { name: 'Ann' }, count: 0 });
  const Child = vi.fn(({ user }: { user: { name: string } }) => user.name);
  const MemoizedChild = memo(Child);
  const Component = () => {
    const { user, count } = useValtio(state);
    return (
      <div>
        <MemoizedChild user={user} /> {count}
      </div>
    );
  };
  const { container } = render(<Component />);
  act(() => {
    ++state.count;
  });
  expect(container.textContent).toBe('Ann 1');
  expect(Child).toHaveBeenCalledTimes(1);
  act(() => {
    state.user.name = 'Bob';
  });
  expect(container.textContent).toBe('Bob 1');
});

test('shows a write that an effect makes before the subscription', () => {
  const state = proxy({ count: 0 });
  const Child = () => {
    useEffect(() => {
      ++state.count;
    }, []);
    return null;
  };
  const Component = () => (
    <div>
      {useValtio(state).count}
      <Child />
    </div>
  );
  const { container } = render(<Component />);
  expect(container.textContent).toBe('1');
});

describe('sees a write that is made before the effects run', () => {
  beforeEach(() => {
    // React warns about a write in a render.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const Write = ({ write }: { write: () => void }) => {
    write();
    return null;
  };

  test('a write in a render that undoes a change', () => {
    const state = proxy({ name: 'Ann' });
    const undo = () => {
      state.name = 'Ann';
    };
    const Name = () => useValtio(state).name;
    const App = ({ isUndone }: { isUndone: boolean }) => (
      <div>
        <Name />
        {isUndone && <Write write={undo} />}
      </div>
    );
    const { container, rerender } = render(<App isUndone={false} />);
    act(() => {
      state.name = 'Bob';
      rerender(<App isUndone />);
    });
    expect(container.textContent).toBe('Ann');
  });

  test('a write in a render that changes what a new child reads', () => {
    const state = proxy({ user: { name: 'Ann', age: 20 } });
    const changeAge = () => {
      state.user.age = 21;
    };
    const Age = ({ user }: { user: { age: number } }) => user.age;
    const Component = ({ isOpen }: { isOpen: boolean }) => {
      const { user } = useValtio(state);
      return (
        <div>
          {user.name}
          {isOpen && <Write write={changeAge} />}
          {isOpen && <Age user={user} />}
        </div>
      );
    };
    const { container, rerender } = render(<Component isOpen={false} />);
    rerender(<Component isOpen />);
    expect(container.textContent).toBe('Ann21');
  });

  test('a write in a layout effect that changes what an effect reads', () => {
    const state = proxy({ user: { name: 'Ann', age: 20 } });
    const onEffect = vi.fn();
    const Child = ({ user }: { user: { age: number } }) => {
      useLayoutEffect(() => {
        state.user.age = 21;
      }, []);
      useEffect(() => {
        onEffect(user.age);
      }, [user]);
      return null;
    };
    const Component = ({ isOpen }: { isOpen: boolean }) => {
      const { user } = useValtio(state);
      return (
        <div>
          {user.name}
          {isOpen && <Child user={user} />}
        </div>
      );
    };
    const { rerender } = render(<Component isOpen={false} />);
    rerender(<Component isOpen />);
    expect(onEffect).toHaveBeenLastCalledWith(21);
  });

  test('a write in an effect that changes what the next one reads', async () => {
    const state = proxy({ user: { name: 'Ann', age: 20 } });
    const onEffect = vi.fn();
    const Component = () => {
      const { user } = useValtio(state);
      useEffect(() => {
        state.user.age = 21;
      }, []);
      useEffect(() => {
        onEffect(user.age);
      }, [user]);
      return <div>{user.name}</div>;
    };
    await act(async () => {
      render(<Component />);
    });
    expect(onEffect).toHaveBeenLastCalledWith(21);
  });
});

test.each([
  ['an effect', useEffect],
  ['a layout effect', useLayoutEffect],
])(
  '%s that changes what nothing reads runs once per change',
  (_name, useAnyEffect) => {
    const state = proxy({ post: { title: 'first', views: 0 } });
    const Views = ({ post }: { post: object }) => {
      useAnyEffect(() => {
        // The limit is there to end the test if it loops.
        if (state.post.views < 10) {
          ++state.post.views;
        }
      }, [post]);
      return null;
    };
    const Component = () => {
      const { post } = useValtio(state);
      return (
        <div>
          {post.title}
          <Views post={post} />
        </div>
      );
    };
    render(<Component />);
    expect(state.post.views).toBe(1);
    act(() => {
      state.post.title = 'second';
    });
    expect(state.post.views).toBe(2);
  },
);

test('a layout effect that changes the object that it reads runs once per change', () => {
  const state = proxy({ label: { text: 'first', width: 0 } });
  const onMeasure = vi.fn();
  const Measure = ({ label }: { label: { text: string } }) => {
    useLayoutEffect(() => {
      onMeasure();
      state.label.width = label.text.length;
    }, [label]);
    return null;
  };
  const Component = () => <Measure label={useValtio(state).label} />;
  render(<Component />);
  expect(onMeasure).toHaveBeenCalledTimes(1);
  act(() => {
    state.label.text = 'second';
  });
  expect(onMeasure).toHaveBeenCalledTimes(2);
  expect(state.label.width).toBe(6);
});

test('renders the current state while Activity hides the component', () => {
  const state = proxy<{ users: { [id: string]: { name: string } } }>({
    users: { a: { name: 'Ann' } },
  });
  const Name = ({ id }: { id: string }) => useValtio(state).users[id]!.name;
  const App = ({ id, isHidden }: { id: string; isHidden: boolean }) => (
    <Activity mode={isHidden ? 'hidden' : 'visible'}>
      <p>
        <Name id={id} />
      </p>
    </Activity>
  );
  const { container, rerender } = render(<App id="a" isHidden={false} />);
  rerender(<App id="a" isHidden />);
  act(() => {
    state.users.a!.name = 'Amy';
    state.users.b = { name: 'Bob' };
    rerender(<App id="b" isHidden />);
  });
  rerender(<App id="b" isHidden={false} />);
  expect(container.textContent).toBe('Bob');
});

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

test('does not look into an object marked with ref', () => {
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  const state = proxy({ obj: ref(revoked) });
  revoke();
  const onRead = vi.fn();
  const Component = () => {
    onRead(useValtio(state).obj === state.obj);
    return null;
  };
  render(<Component />);
  expect(onRead).toHaveBeenLastCalledWith(true);
});

test('does not look into an object that valtio leaves as it is', () => {
  const map = new Proxy(new Map(), {
    getOwnPropertyDescriptor: () => {
      throw new Error('unexpected');
    },
  });
  const state = proxy({ map });
  const onRead = vi.fn();
  const Component = () => {
    onRead(useValtio(state).map === map);
    return null;
  };
  render(<Component />);
  expect(onRead).toHaveBeenLastCalledWith(true);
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
  expect(snapshot(state)).toEqual({ count: 0 });
});

test('returns an object that React can freeze', () => {
  const state = proxy({ style: { color: 'red' } });
  // React freezes a style in development.
  const Component = () => <div style={useValtio(state).style} />;
  const { container } = render(<Component />);
  act(() => {
    state.style.color = 'blue';
  });
  expect(container.firstChild).toHaveStyle({ color: 'blue' });
});

test('follows another proxy', () => {
  const states = [proxy({ count: 0 }), proxy({ count: 10 })] as const;
  const onRender = vi.fn();
  const onCommit = vi.fn();
  const Component = ({ index }: { index: 0 | 1 }) => {
    const { count } = useValtio(states[index]);
    onRender();
    useLayoutEffect(() => {
      onCommit(count);
    });
    return null;
  };
  const { rerender } = render(<Component index={0} />);
  rerender(<Component index={1} />);
  expect(onCommit.mock.calls).toEqual([[0], [10]]);
  onRender.mockClear();
  act(() => {
    ++states[0].count;
  });
  expect(onRender).not.toHaveBeenCalled();
  act(() => {
    ++states[1].count;
  });
  expect(onCommit.mock.calls).toEqual([[0], [10], [11]]);
});
