import {
  StrictMode,
  Suspense,
  startTransition,
  use,
  useState,
  useTransition,
} from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { batch, proxy } from 'valtio/vanilla';
import { useValtio } from 'use-valtio';

afterEach(cleanup);

test.each([
  ['a write', (fn: () => void) => fn()],
  ['a write in batch', batch],
])('%s in a transition keeps the old content', async (_name, runWrite) => {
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
  let resolve: (value: string) => void;
  const App = () => {
    const [isPending, startTransition] = useTransition();
    const fetchNext = () =>
      startTransition(() =>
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
  const getButtons = () => screen.getAllByRole('button');
  const getTexts = () => getButtons().map((button) => button.textContent);

  await act(async () => {
    render(<App />, { wrapper: StrictMode });
  });
  expect(getTexts()).toEqual(['idle', 'first 0']);

  await act(async () => getButtons()[0]!.click());
  expect(getTexts()).toEqual(['pending', 'first 0']);

  // An urgent update doesn't reveal the pending one.
  await act(async () => getButtons()[1]!.click());
  expect(getTexts()).toEqual(['pending', 'first 1']);

  await act(async () => resolve('second'));
  expect(getTexts()).toEqual(['idle', 'second 1']);
});

test('a key that is first read in a transition keeps the old content', async () => {
  const state = proxy<{ posts: Record<string, Promise<string>> }>({
    posts: { a: Promise.resolve('first') },
  });
  let resolve: (value: string) => void;
  const Post = ({ id }: { id: string }) => use(useValtio(state).posts[id]!);
  const App = () => {
    const [id, setId] = useState('a');
    const [isPending, startTransition] = useTransition();
    const showNext = () =>
      startTransition(() => {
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
