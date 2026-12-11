/**
 * Pages built but not yet released. Each is on only where its env var says so
 * (apps/desktop/.env, or the headless server's env in playwright.config.ts);
 * release builds set none of them (.github/workflows/release.yml).
 */

/** The Highlights page (pages/highlights.tsx): its sidebar row, Go menu item and route. */
export const HIGHLIGHTS_PAGE = import.meta.env.VITE_HIGHLIGHTS_PAGE === "on";

/**
 * Claude framing of highlight clips (lib/highlight-framing.ts). On unless VITE_HIGHLIGHT_FRAMING=off: then every
 * clip stays centred and nothing is sent, so the editor can be tried without paying for a model call. Headless
 * runs set it off (playwright.config.ts); a spec that tests framing turns it back on with `__headlessFraming`.
 */
export function highlightFramingEnabled(): boolean {
  if (import.meta.env.MODE === "headless" && (globalThis as { __headlessFraming?: boolean }).__headlessFraming === true) return true;
  return import.meta.env.VITE_HIGHLIGHT_FRAMING !== "off";
}

/**
 * A coach's own clips (docs/custom-clips.md): the game view's Clip (C), I, O and X, the clip composer, and the
 * clips in its list, the editor's New clip from game… and a highlight cut saved as one. It gates making clips only:
 * every list shows the clips that exist. On in the dev app (`tauri dev`) unless VITE_CUSTOM_CLIPS=off, and in any
 * build with VITE_CUSTOM_CLIPS=on; release builds set nothing, so it stays off there until the release that turns
 * it on (the migrations and presign-upload on prod first). Headless runs have it off; a spec turns it on with
 * `__headlessCustomClips`.
 */
export function customClipsEnabled(): boolean {
  if (import.meta.env.VITE_CUSTOM_CLIPS === "on") return true;
  if (import.meta.env.MODE === "headless") return (globalThis as { __headlessCustomClips?: boolean }).__headlessCustomClips === true;
  return import.meta.env.DEV && import.meta.env.VITE_CUSTOM_CLIPS !== "off";
}
