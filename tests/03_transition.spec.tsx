import { StrictMode, Suspense, use, useState, useTransition } from 'react';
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
