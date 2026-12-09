import { createContext, useContext } from "react";

/** The row the tab bar draws its items in, above the home indicator. */
export const TAB_BAR_ROW = 54;

/**
 * How much of the screen's foot the tab bar covers (its row plus the home
 * indicator), or 0 outside the tabs. Screens under it pad their content and
 * lift their floating bottom slot by this much, so both clear the bar while
 * content still scrolls under its frosted material.
 */
export const TabBarSpace = createContext(0);

export function useTabBarSpace(): number {
  return useContext(TabBarSpace);
}
