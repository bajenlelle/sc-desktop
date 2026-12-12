/**
 * The game timeline's layers kept hidden (Show on timeline): a tiny external
 * store, so the button under the strip and the View menu agree without a
 * provider. Kept per machine and for every game, as the sidebar's state is;
 * the rules for what can be hidden are in packages/shared/lib/game-strip.ts.
 */
import { useSyncExternalStore } from "react";
import { readHiddenLayers, type TimelineLayer } from "@scoutable/shared/lib/game-strip";
import { trackEvent } from "@/lib/analytics";

const KEY = "scoutable_timeline_hidden";

let hidden: ReadonlySet<TimelineLayer> = (() => {
  try {
    return readHiddenLayers(localStorage.getItem(KEY));
  } catch {
    return new Set<TimelineLayer>();
  }
})();

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The layers hidden now; a new set on every change. */
export function useHiddenLayers(): ReadonlySet<TimelineLayer> {
  return useSyncExternalStore(subscribe, () => hidden, () => hidden);
}

export function hiddenLayers(): ReadonlySet<TimelineLayer> {
  return hidden;
}

/** How many timelines are on screen: View > Show on Timeline is on while there is one. */
let stripsShown = 0;

/** A timeline came on screen; the function returned is for when it goes. */
export function markStripShown(): () => void {
  stripsShown++;
  for (const listener of listeners) listener();
  return () => {
    stripsShown--;
    for (const listener of listeners) listener();
  };
}

/** Whether a timeline is on screen, for the View menu. */
export function useStripShown(): boolean {
  return useSyncExternalStore(subscribe, () => stripsShown > 0, () => false);
}

/** Shows a hidden layer, or hides a shown one. */
export function toggleLayer(layer: TimelineLayer, via: "button" | "menu") {
  const next = new Set(hidden);
  const shown = next.has(layer);
  if (shown) next.delete(layer);
  else next.add(layer);
  hidden = next;
  try {
    if (next.size === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    /* private mode or quota: the session still works */
  }
  for (const listener of listeners) listener();
  trackEvent("game_timeline_layer_toggled", { layer, shown, via });
}
