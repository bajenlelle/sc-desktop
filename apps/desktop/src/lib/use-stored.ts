import { useState } from "react";

/**
 * A choice kept on this computer under `key` (localStorage, JSON), read through `parse` so a stored value
 * from an older build is never trusted. Without storage the choice holds for this visit.
 */
export function useStored<T>(key: string, parse: (raw: unknown) => T): [T, (next: T) => void] {
  const read = () => {
    try {
      return parse(JSON.parse(localStorage.getItem(key) ?? "null"));
    } catch {
      return parse(null);
    }
  };
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read() }));
  const value = state.key === key ? state.value : read();
  const set = (next: T) => {
    setState({ key, value: next });
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Without storage the choice holds for this visit.
    }
  };
  return [value, set];
}
