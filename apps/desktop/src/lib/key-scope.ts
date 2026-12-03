/**
 * One owner for document-level keys at a time.
 *
 * Surfaces register a scope while they are open (the editor page, the Add
 * Clips sheet, the tip-off picker); only the most recently opened scope's
 * hotkeys fire, so Space never toggles two players and arrows never move
 * two lists. Keys typed into fields are always left alone, and a scope with
 * no container of its own yields to any open dialog.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const stack: string[] = [];
const containers = new Map<string, RefObject<HTMLElement | null> | undefined>();

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable;
}

export function isTopKeyScope(id: string): boolean {
  return stack[stack.length - 1] === id;
}

export function useKeyScope(id: string, active = true, container?: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (!active) return;
    stack.push(id);
    containers.set(id, container);
    return () => {
      const i = stack.lastIndexOf(id);
      if (i >= 0) stack.splice(i, 1);
      containers.delete(id);
    };
  }, [id, active, container]);
}

export function useHotkeys(id: string, handler: (e: KeyboardEvent) => void, enabled = true) {
  const handlerRef = useRef(handler);
  useLayoutEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (!isTopKeyScope(id)) return;
      if (isEditable(e.target)) return;
      const container = containers.get(id)?.current;
      if (container) {
        // Scoped to a surface: keys from elsewhere (a dialog stacked on top)
        // are not ours.
        if (e.target instanceof Node && e.target !== document.body && !container.contains(e.target)) return;
      } else if (document.querySelector('[role="dialog"][data-state="open"]')) {
        return;
      }
      handlerRef.current(e);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [id, enabled]);
}

/**
 * Space plays and pauses on the surfaces that ask for it, whatever has focus: a button, a row or a block on the page
 * never takes Space first (a focused row once re-added its play instead). Only the top scope's handler runs, never in
 * a field, an open dialog (unless the scope's own container holds it) or an open menu. One listener, in the capture
 * phase, so no element sees the key; its keyup is swallowed too, as a button would activate on it.
 */
const spaceHandlers = new Map<string, () => void>();
let spaceHeld = false;

function spaceOwner(e: KeyboardEvent): (() => void) | null {
  if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey) return null;
  const id = stack[stack.length - 1];
  const handler = id ? spaceHandlers.get(id) : undefined;
  if (!handler || isEditable(e.target)) return null;
  if (document.querySelector('[role="menu"]')) return null;
  const container = containers.get(id)?.current;
  if (container) {
    if (e.target instanceof Node && e.target !== document.body && !container.contains(e.target)) return null;
  } else if (document.querySelector('[role="dialog"][data-state="open"]')) {
    return null;
  }
  return handler;
}

function onSpaceDown(e: KeyboardEvent) {
  const handler = spaceOwner(e);
  if (!handler) return;
  e.preventDefault();
  e.stopPropagation();
  spaceHeld = true;
  if (!e.repeat) handler();
}

function onSpaceUp(e: KeyboardEvent) {
  if (e.key !== " " || !spaceHeld) return;
  spaceHeld = false;
  e.preventDefault();
  e.stopPropagation();
}

export function useSpaceToPlay(id: string, toggle: () => void, enabled = true) {
  const toggleRef = useRef(toggle);
  useLayoutEffect(() => {
    toggleRef.current = toggle;
  });
  useEffect(() => {
    if (!enabled) return;
    spaceHandlers.set(id, () => toggleRef.current());
    if (spaceHandlers.size === 1) {
      window.addEventListener("keydown", onSpaceDown, true);
      window.addEventListener("keyup", onSpaceUp, true);
    }
    return () => {
      spaceHandlers.delete(id);
      if (spaceHandlers.size === 0) {
        window.removeEventListener("keydown", onSpaceDown, true);
        window.removeEventListener("keyup", onSpaceUp, true);
      }
    };
  }, [id, enabled]);
}

