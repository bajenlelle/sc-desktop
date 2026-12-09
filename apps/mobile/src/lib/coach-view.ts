/**
 * Which of the coach's two views of /playlists is showing (Shared by me,
 * Shared with me), shared by the tab bar and the playlists screen. A store
 * rather than the route's `view` param: re-navigating to the focused tab with
 * another param didn't reach the screen. A `view` param in a deep link still
 * sets it (the playlists screen reads it once).
 */
import { useSyncExternalStore } from "react";

export type CoachView = "by-me" | "with-me";

let current: CoachView = "by-me";
const listeners = new Set<() => void>();

export function setCoachView(v: CoachView) {
  if (v === current) return;
  current = v;
  for (const l of listeners) l();
}

export function useCoachView(): CoachView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
