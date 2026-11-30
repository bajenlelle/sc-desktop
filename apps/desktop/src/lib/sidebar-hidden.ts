/**
 * The sidebar pages a person keeps under More (Edit sidebar…), from
 * `profiles.sidebar_hidden` (migration 20261201100000_sidebar_hidden). The
 * sidebar and the Go menu's number keys read it; the default for someone who
 * never edited the sidebar comes from how they signed up (`hiddenPages`).
 *
 * Read on its own, not with the rest of the profile: a database without the
 * column yet answers with an error, which here only means the default, never a
 * profile that fails to load. Read again when the window comes back to the
 * front, so a change made on another computer shows up. A change applies at
 * once and is put back if the write fails.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { hiddenPages, storedHidden, type GoPage, type HideablePage } from "@scoutable/shared/lib/menu-shortcuts";
import { reportDbError } from "@scoutable/shared/lib/report";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/lib/auth-context";

/** Whose value this is, and the stored ids: null = never edited (or not readable), undefined = not read yet. */
let state: { userId: string | null; stored: string[] | null | undefined } = { userId: null, stored: undefined };
const listeners = new Set<() => void>();
/** Bumped by every save, so a read that started before it can't put the old value back. */
let saves = 0;

function set(next: typeof state) {
  state = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The read under way, so the sidebar and the menu (both read this) share one. */
let reading: { userId: string; done: Promise<void> } | null = null;

function load(userId: string): Promise<void> {
  if (reading?.userId === userId) return reading.done;
  const done = (async () => {
    const savesBefore = saves;
    const { data, error } = await createClient().from("profiles").select("sidebar_hidden").eq("id", userId).maybeSingle();
    if (state.userId !== userId || saves !== savesBefore) return;
    const stored = !error && Array.isArray(data?.sidebar_hidden) ? (data.sidebar_hidden as string[]) : null;
    set({ userId, stored });
  })().finally(() => {
    if (reading?.done === done) reading = null;
  });
  reading = { userId, done };
  return done;
}

/** The pages kept under More for the signed-in person. */
export function useSidebarHidden(): HideablePage[] {
  const { user, profile } = useAuth();
  const userId = user?.id ?? null;
  const snapshot = useSyncExternalStore(subscribe, () => state);

  useEffect(() => {
    if (!userId) return;
    if (state.userId !== userId) set({ userId, stored: undefined });
    void load(userId);
    const onFocus = () => void load(userId);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [userId]);

  const stored = snapshot.userId === userId ? snapshot.stored : undefined;
  const declaredRole = profile?.declaredRole ?? null;
  return useMemo(() => hiddenPages(stored, declaredRole), [stored, declaredRole]);
}

/** Keeps these pages under More from now on (the full list: an empty one shows every page). */
export async function saveSidebarHidden(pages: readonly GoPage[]): Promise<void> {
  const { userId, stored: before } = state;
  if (!userId) return;
  const stored = storedHidden(pages);
  saves++;
  set({ userId, stored });
  const { error } = await createClient().from("profiles").update({ sidebar_hidden: stored }).eq("id", userId);
  if (error) {
    reportDbError("saveSidebarHidden", error);
    if (state.userId === userId) set({ userId, stored: before });
  }
}
