# use-valtio

[![CI](https://img.shields.io/github/actions/workflow/status/dai-shi/use-valtio/ci.yml?branch=main)](https://github.com/dai-shi/use-valtio/actions?query=workflow%3ACI)
[![npm](https://img.shields.io/npm/v/use-valtio)](https://www.npmjs.com/package/use-valtio)
[![size](https://img.shields.io/bundlephobia/minzip/use-valtio)](https://bundlephobia.com/result?p=use-valtio)
[![discord](https://img.shields.io/discord/627656437971288081)](https://discord.gg/MrQdmzd)

Another custom hook to use [Valtio](https://github.com/pmndrs/valtio) proxy state

## Install

The version to install depends on your version of Valtio:

| Valtio | use-valtio | Install                               |
| ------ | ---------- | ------------------------------------- |
| v3     | 0.3        | `npm install valtio use-valtio`       |
| v2     | 0.2        | `npm install valtio@2 use-valtio@0.2` |

This README is for 0.3, which is ESM only as Valtio v3 is. For 0.2, see [its README](https://github.com/valtiojs/use-valtio/blob/v0.2.1/README.md).

## Usage

```jsx
import { proxy } from 'valtio/vanilla';
import { useValtio } from 'use-valtio';

const state = proxy({ count: 0 });

const Counter = () => {
  const { count } = useValtio(state);
  const inc = () => ++state.count;
  return (
    <div>
      {count} <button onClick={inc}>+1</button>
    </div>
  );
};
```

## But, why?

Valtio has `useSnapshot` hook that can be used with proxy state,
which is similar to `useValtio`.

```jsx
import { useSnapshot } from 'valtio';
```

`useSnapshot` is implemented with `useSyncExternalStore` which is
a recommended way to use "external stores". It solves tearing issues.

However, the "Sync" behavior doesn't work nicely with concurrent rendering.
We can't use `startTransition` as expected.

`useValtio` doesn't use `useSyncExternalStore`,
but only `useReducer` and effects.
It suffers from tearing, but works better with concurrent rendering.

After all, it's a trade-off.

For `startTransition` to work, note that:

- It must be called outside `batch` and callbacks of `subscribe`,
  because Valtio notifies the component only after they return.
- What the transition writes can show before it ends:
  if the state is also written outside of a transition,
  even just before it in the same event handler,
  or when a component mounts, is shown again by `Activity`, gets another proxy,
  or starts to read another key.
- If the state is written while the component renders, first outside of
  a transition and then in one, a key that this render starts to read
  can keep its old value on the screen until the transition ends.

## Differences from `useSnapshot`

`useValtio` tracks what the component reads, as `useSnapshot` does.
Apart from concurrent rendering, these cases differ:

- A component that reads nothing from the result of `useValtio`
  re-renders for any change of the state.
- A child that renders on its own with an object from its parent,
  and starts to read another key of it, can get an old value
  until the next change. To avoid that, call `useValtio` in the child.
- If a child reads under an object only in a layout effect, the component
  re-renders for any change of that object.
- After each write to the state, it takes a snapshot to compare what the
  component read. So put many writes to a large array or object in `batch`.
- If a setter only changes an object that Valtio leaves as it is,
  such as with `this.date.setTime(value)`, the component doesn't re-render.
  Write a new value instead, such as `this.date = new Date(value)`.
- After a change that the component didn't read, its next render calls it twice.
- A component that writes to the state while it renders
  can make React throw "Too many re-renders".
- `trackWhole` from `valtio` doesn't work with the result of `useValtio`,
  so don't call it. The component re-renders for any change of an object
  that it doesn't read under, so get such an object with another `useValtio`:

```jsx
const { items } = useValtio(state);
const { items: wholeItems } = useValtio(state);
useEffect(() => {
  save(snapshot(state).items);
}, [wholeItems]);
return <div>{items[0].name}</div>;
```

## Migrating from 0.2

- It requires Valtio v3.
  See [its migration guide](https://github.com/pmndrs/valtio/blob/main/docs/guides/migrating-to-v3.mdx) too.
- Replacing an object with an equal one re-renders the components that read it,
  as with `useSnapshot` in Valtio v3.
- After a change in an object, the next render gets a new object, even if the
  component didn't read what changed, as with `useSnapshot` in Valtio v3.
  So an effect that depends on the object runs again,
  and can loop if it changes the object and also sets a React state,
  or if only effects read under the object.
- Functions from `proxy-compare`, such as `trackMemo` and `getUntracked`,
  don't work with the result of `useValtio`.

## Examples

The [examples](examples) folder contains working examples.
You can run one of them with

```bash
PORT=8080 pnpm run examples:01_counter
```

and open <http://localhost:8080> in your web browser.

You can also try them directly:
[01](https://stackblitz.com/github/valtiojs/use-valtio/tree/main/examples/01_counter)
[02](https://stackblitz.com/github/valtiojs/use-valtio/tree/main/examples/02_suspense)
