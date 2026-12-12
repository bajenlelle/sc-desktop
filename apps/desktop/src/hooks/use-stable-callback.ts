import { useCallback, useRef } from "react";

/**
 * A function that is the same object for the life of the component and always
 * runs the latest `fn`: for handlers handed to memoised rows, which a new
 * function on every render would redraw (a game's list has hundreds of rows).
 *
 * `fn` is taken during render, not in an effect, so a child drawn in the same
 * render that calls it (a row's label picker, a list's menu) gets this render's
 * version. Don't call the result while rendering the component that owns it.
 */
export function useStableCallback<T extends (...args: never[]) => unknown>(fn: T): T {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback(((...args: Parameters<T>) => ref.current(...args)) as T, []);
}
