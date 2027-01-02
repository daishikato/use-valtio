import {
  StrictMode,
  Suspense,
  startTransition,
  use,
  useEffect,
  useState,
  useTransition,
} from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { batch, proxy } from 'valtio/vanilla';
import { useValtio } from 'use-valtio';

afterEach(cleanup);

test.each([
  ['a write', (fn: () => void) => fn()],
  ['a write in batch', batch],
])('%s in a transition keeps the old content', async (_name, runWrite) => {
  const state = proxy({ post: Promise.resolve('first'), views: 0 });
  const Post = () => {
    const [count, setCount] = useState(0);
    const post = use(useValtio(state).post);
    return (
      <button onClick={() => setCount(count + 1)}>
        {post} {count}
      </button>
    );
  };
  let resolve: (value: string) => void;
  const App = () => {
    const [isPending, start] = useTransition();
    const fetchNext = () =>
      start(() =>
        runWrite(() => {
          state.post = new Promise((r) => {
            resolve = r;
          });
        }),
      );
    return (
      <>
        <button onClick={fetchNext}>{isPending ? 'pending' : 'idle'}</button>
        <Suspense fallback={<button>loading</button>}>
          <Post />
        </Suspense>
      </>
    );
  };
  const getTexts = () =>
    screen.getAllByRole('button').map((button) => button.textContent);

  await act(async () => {
    render(<App />, { wrapper: StrictMode });
  });
  expect(getTexts()).toEqual(['idle', 'first 0']);

  // The component doesn't read this.
  act(() => {
    ++state.views;
  });

  await act(async () => screen.getAllByRole('button')[0]!.click());
  expect(getTexts()).toEqual(['pending', 'first 0']);

  // An urgent update doesn't reveal the pending one.
  await act(async () => screen.getAllByRole('button')[1]!.click());
  expect(getTexts()).toEqual(['pending', 'first 1']);

  await act(async () => resolve('second'));
  expect(getTexts()).toEqual(['idle', 'second 1']);
});

test('a second transition keeps the content of the first one', async () => {
  const state = proxy({ post: Promise.resolve('first') });
  const Post = () => {
    const [count, setCount] = useState(0);
    const post = use(useValtio(state).post);
    return (
      <button onClick={() => setCount(count + 1)}>
        {post} {count}
      </button>
    );
  };
  const showPost = (post: Promise<string>) =>
    act(async () =>
      startTransition(() => {
        state.post = post;
      }),
    );
  await act(async () => {
    render(
      <Suspense fallback="loading">
        <Post />
      </Suspense>,
    );
  });
  await showPost(Promise.resolve('second'));
  await showPost(new Promise(() => {}));
  const button = screen.getByRole('button');
  expect(button.textContent).toBe('second 0');
  await act(async () => button.click());
  expect(button.textContent).toBe('second 1');
});

test('a key that is first read in a transition keeps the old content', async () => {
  const state = proxy<{ posts: Record<string, Promise<string>> }>({
    posts: { a: Promise.resolve('first') },
  });
  let resolve: (value: string) => void;
  const Post = ({ id }: { id: string }) => use(useValtio(state).posts[id]!);
  const App = () => {
    const [id, setId] = useState('a');
    const [isPending, start] = useTransition();
    const showNext = () =>
      start(() => {
        state.posts.b = new Promise((r) => {
          resolve = r;
        });
        setId('b');
      });
    return (
      <button onClick={showNext}>
        {isPending ? 'pending ' : 'idle '}
        <Suspense fallback="loading">
          <Post id={id} />
        </Suspense>
      </button>
    );
  };

  await act(async () => {
    render(<App />, { wrapper: StrictMode });
  });
  const button = screen.getByRole('button');
  await act(async () => button.click());
  expect(button).toHaveTextContent('pending first');
  await act(async () => resolve('second'));
  expect(button).toHaveTextContent('idle second');
});

test('an urgent update reads a key that was added before the transition', async () => {
  const state = proxy<{
    post: Promise<string>;
    authors: Record<string, { name: string }>;
  }>({ post: Promise.resolve('first'), authors: { a: { name: 'Ann' } } });
  const Post = () => {
    const { post, authors } = useValtio(state);
    const [id, setId] = useState('a');
    return (
      <button onClick={() => setId('b')}>
        {use(post)} {authors[id]!.name}
      </button>
    );
  };

  await act(async () => {
    render(<Post />, { wrapper: StrictMode });
  });
  const button = screen.getByRole('button');
  await act(async () => {
    state.authors.b = { name: 'Bob' };
  });
  await act(async () =>
    startTransition(() => {
      state.post = new Promise(() => {});
    }),
  );
  await act(async () => button.click());
  expect(button).toHaveTextContent('first Bob');
});

test('an urgent update reads a key that was added during the last render', async () => {
  const state = proxy<{
    post: Promise<string>;
    authors: Record<string, { name: string }>;
  }>({ post: Promise.resolve('first'), authors: { a: { name: 'Ann' } } });
  const Post = () => {
    const { post, authors } = useValtio(state);
    const [id, setId] = useState('a');
    return (
      <button onClick={() => setId('b')}>
        {use(post)} {authors[id]!.name}
      </button>
    );
  };
  const Write = ({ write }: { write: () => void }) => {
    write();
    return null;
  };
  const addAuthor = () => {
    state.authors.b = { name: 'Bob' };
  };
  const App = ({ isOpen }: { isOpen: boolean }) => (
    <>
      <Post />
      {isOpen && <Write write={addAuthor} />}
    </>
  );

  const { rerender } = await act(async () => render(<App isOpen={false} />));
  await act(async () => rerender(<App isOpen />));
  await act(async () =>
    startTransition(() => {
      state.post = new Promise(() => {});
    }),
  );
  const button = screen.getByRole('button');
  await act(async () => button.click());
  expect(button).toHaveTextContent('first Bob');
});

test('another proxy during a transition keeps the same objects', async () => {
  const states = [
    proxy({ user: { name: 'Ann' }, post: Promise.resolve('first') }),
    proxy({ user: { name: 'Bob' }, post: Promise.resolve('second') }),
  ] as const;
  const onUserChange = vi.fn();
  const Post = () => {
    const [index, setIndex] = useState<0 | 1>(0);
    const [count, setCount] = useState(0);
    const { user, post } = useValtio(states[index]);
    useEffect(() => {
      onUserChange(user.name);
    }, [user]);
    return (
      <>
        <button onClick={() => setIndex(1)}>{use(post)}</button>
        <button onClick={() => setCount(count + 1)}>{count}</button>
      </>
    );
  };
  await act(async () => {
    render(<Post />);
  });
  const [switchButton, countButton] = screen.getAllByRole('button');
  await act(async () =>
    startTransition(() => {
      states[0].post = new Promise(() => {});
    }),
  );
  await act(async () => switchButton!.click());
  await act(async () => countButton!.click());
  await act(async () => countButton!.click());
  expect(countButton).toHaveTextContent('2');
  expect(onUserChange.mock.calls).toEqual([['Ann'], ['Bob']]);
});

test('a write outside of a transition shows what the transition wrote', async () => {
  const state = proxy({ post: Promise.resolve('first'), title: 'title' });
  const Post = () => {
    const snap = useValtio(state);
    // It suspends before it reads the title.
    return `${use(snap.post)} ${snap.title}`;
  };
  await act(async () => {
    render(
      <Suspense fallback="loading">
        <button>
          <Post />
        </button>
      </Suspense>,
    );
  });
  await act(async () =>
    startTransition(() => {
      state.post = new Promise(() => {});
    }),
  );
  const button = screen.getByRole('button');
  expect(button.style.display).toBe('');
  await act(async () => {
    state.title = 'new title';
  });
  expect(button.style.display).toBe('none');
});

// React gives its lanes to transitions in turn. Where it starts over with them,
// the write renders first, which isn't this case, so the test runs twice.
test.each([1, 2])(
  'a write before React continues a render keeps its content (run %i)',
  async () => {
    const state = proxy({ post: Promise.resolve('first'), views: 0 });
    const onCommit = vi.fn();
    const addView = () =>
      startTransition(() => {
        ++state.views;
      });
    const Post = () => {
      const [id, setId] = useState(1);
      const { post } = useValtio(state);
      const showNext = () =>
        startTransition(() => {
          state.post = Promise.resolve('second');
          setId(2);
        });
      if (id === 2 && state.views === 0) {
        // React continues the render after this, when the promise is resolved.
        queueMicrotask(addView);
      }
      const text = `${id} ${use(post)}`;
      useEffect(() => {
        onCommit(text);
      });
      return <button onClick={showNext}>{text}</button>;
    };
    await act(async () => {
      render(
        <Suspense fallback="loading">
          <Post />
        </Suspense>,
      );
    });
    await act(async () => screen.getByRole('button').click());
    expect(onCommit).toHaveBeenLastCalledWith('2 second');
    expect(onCommit).not.toHaveBeenCalledWith('2 first');
  },
);

test('a write that undoes a suspended change shows the content again', async () => {
  const first = Promise.resolve('first');
  const state = proxy({ post: first });
  const Post = () => use(useValtio(state).post);
  await act(async () => {
    render(
      <Suspense fallback="loading">
        <button>
          <Post />
        </button>
      </Suspense>,
    );
  });
  const button = screen.getByRole('button');
  expect(button.textContent).toBe('first');
  expect(button.style.display).toBe('');

  await act(async () => {
    state.post = new Promise(() => {});
  });
  expect(button.style.display).toBe('none');

  await act(async () => {
    state.post = first;
  });
  expect(button.style.display).toBe('');
});

test('a write to a key that only a suspended render read shows its content', async () => {
  const state = proxy({
    title: 'title',
    post: new Promise<string>(() => {}),
    views: 0,
  });
  const App = () => {
    const [isOpen, setIsOpen] = useState(false);
    const snap = useValtio(state);
    return (
      <button onClick={() => setIsOpen(true)}>
        {snap.title}
        {isOpen && use(snap.post)}
      </button>
    );
  };
  render(
    <Suspense fallback="loading">
      <App />
    </Suspense>,
  );
  act(() => {
    ++state.views;
  });
  const button = screen.getByRole('button');
  await act(async () => button.click());
  expect(button.style.display).toBe('none');

  await act(async () => {
    state.post = Promise.resolve('post');
  });
  expect(button.style.display).toBe('');
  expect(button.textContent).toBe('titlepost');
});
