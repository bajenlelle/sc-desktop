/**
 * The device's memory of how the app has pointed this account to My
 * highlights (lib/highlight-nudge.ts holds the rules): how often the card at
 * a finished playlist has shown, the Not nows, and visits to the screen, which
 * also clear the sidebar's "New" label. Kept in AsyncStorage per account; a
 * failed read or write only means the memory starts fresh.
 */
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { NO_NUDGE_MEMORY, parseNudgeMemory, type NudgeMemory } from "@scoutable/shared/lib/highlight-nudge";

const KEY = (userId: string) => `highlights-nudge:${userId}`;

let current: { userId: string | null; memory: NudgeMemory; loaded: boolean } = { userId: null, memory: NO_NUDGE_MEMORY, loaded: false };
const listeners = new Set<() => void>();
/** The card shows at most once per app session. */
let shownThisSession = false;

function emit() {
  for (const l of listeners) l();
}

/** Loads the account's memory (once per account switch). */
export function loadNudgeMemory(userId: string | null): void {
  if (current.userId === userId && (current.loaded || !userId)) return;
  current = { userId, memory: NO_NUDGE_MEMORY, loaded: !userId };
  emit();
  if (!userId) return;
  AsyncStorage.getItem(KEY(userId))
    .then((raw) => {
      if (current.userId !== userId) return;
      current = { userId, memory: parseNudgeMemory(raw), loaded: true };
      emit();
    })
    .catch(() => {
      if (current.userId !== userId) return;
      current = { ...current, loaded: true };
      emit();
    });
}

/** Changes the memory and saves it. */
export function updateNudgeMemory(change: (m: NudgeMemory) => NudgeMemory): void {
  const { userId } = current;
  if (!userId || !current.loaded) return;
  current = { ...current, memory: change(current.memory) };
  emit();
  AsyncStorage.setItem(KEY(userId), JSON.stringify(current.memory)).catch(() => {});
}

export function nudgeShownThisSession(): boolean {
  return shownThisSession;
}

export function markNudgeShownThisSession(): void {
  shownThisSession = true;
}

export function useNudgeMemory(): { loaded: boolean; memory: NudgeMemory } {
  const snap = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  return { loaded: snap.loaded, memory: snap.memory };
}
