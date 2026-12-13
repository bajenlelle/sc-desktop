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

/**
 * Which of a coach's reports the Reports tab shows (By me, With me), kept
 * for the session like the playlists' view. Null until the coach picks one:
 * the screen then opens on With me while a report they got is unread, else
 * on By me.
 */
let reportView: CoachView | null = null;
const reportListeners = new Set<() => void>();

export function setReportView(v: CoachView) {
  if (v === reportView) return;
  reportView = v;
  for (const l of reportListeners) l();
}

export function useReportView(): CoachView | null {
  return useSyncExternalStore(
    (l) => {
      reportListeners.add(l);
      return () => reportListeners.delete(l);
    },
    () => reportView,
  );
}
