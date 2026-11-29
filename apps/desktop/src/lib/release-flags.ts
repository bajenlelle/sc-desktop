/**
 * Pages built but not yet released. Each is on only where its env var says so
 * (apps/desktop/.env, or the headless server's env in playwright.config.ts);
 * release builds set none of them (.github/workflows/release.yml).
 */

/** The Highlights page (pages/highlights.tsx): its sidebar row, Go menu item and route. */
export const HIGHLIGHTS_PAGE = import.meta.env.VITE_HIGHLIGHTS_PAGE === "on";
