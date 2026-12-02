/**
 * A page that stops taking clicks is never left that way. A modal menu or dialog sets `pointer-events: none` on the
 * body while it's open (Radix's DismissableLayer) and puts it back when it closes; if it's taken away while open (the
 * thing it belongs to went away), the body can stay that way: the page scrolls but nothing can be clicked. On a
 * scroll, a key or the window coming back, with no menu, dialog or popover open, the body takes clicks again.
 */
import { useEffect } from "react";

const OPEN_LAYER = '[data-radix-popper-content-wrapper], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]';

export function unstickClicks(doc: Document = document): boolean {
  if (doc.body.style.pointerEvents !== "none" || doc.querySelector(OPEN_LAYER)) return false;
  doc.body.style.pointerEvents = "";
  return true;
}

export function useUnstickClicks() {
  useEffect(() => {
    const check = () => {
      unstickClicks();
    };
    window.addEventListener("wheel", check, { capture: true, passive: true });
    window.addEventListener("keydown", check, { capture: true });
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener("wheel", check, { capture: true });
      window.removeEventListener("keydown", check, { capture: true });
      window.removeEventListener("focus", check);
    };
  }, []);
}
