/**
 * Where the desktop opens now that Home is gone: the page the coach left on
 * if it is still worth reopening, else Playlists (a club player gets My
 * playlists). Pure: the desktop stores the remembered path and wires this in.
 * Spec: docs/superpowers/specs/2026-11-21-retire-home-design.md.
 */

const PLAYLISTS = "/playlists";
const MY_PLAYLISTS = "/my-playlists";
const MATCHES = "/matches";
const HIGHLIGHTS = "/highlights";

const PLAIN_PATHS: readonly string[] = [PLAYLISTS, "/reports", MY_PLAYLISTS, MATCHES, "/teams", HIGHLIGHTS];

/** `/matches/:id` or `/teams/:competitionId/:teamId`; `/teams/find/:id` is not a team page. */
const GAME_PATH = /^\/matches\/[^/]+$/;
const TEAM_PATH = /^\/teams\/(?!find\/)[^/]+\/[^/]+$/;

/**
 * Where a space switch takes the page on screen, when it is a game's or a team's: the
 * space's Games or Teams (the game, and the team opened there, are the space left's).
 * Null for any other page, which stays and shows the new space's own.
 */
export function pageAfterSpaceSwitch(pathname: string): string | null {
  if (GAME_PATH.test(pathname)) return MATCHES;
  if (TEAM_PATH.test(pathname)) return "/teams";
  return null;
}

/** The path when it is a page worth reopening on the next start, else null. */
export function rememberablePath(pathname: string): string | null {
  if (PLAIN_PATHS.includes(pathname) || GAME_PATH.test(pathname) || TEAM_PATH.test(pathname)) return pathname;
  return null;
}

export interface StartInput {
  /** What rememberablePath kept last time, if anything. */
  remembered: string | null;
  /** The games open in the sidebar now. */
  openGameIds: readonly string[];
  /** A player in a club space: they open on My playlists. */
  clubPlayer: boolean;
  /** A personal space has no My playlists. */
  personal: boolean;
  /** The Highlights page is in this build (desktop `HIGHLIGHTS_PAGE`); off unless said. */
  highlights?: boolean;
  /**
   * Signed up as a player and has a game of their own here: their own space opens on Highlights, what they come
   * for (the sample game alone can't make one).
   */
  playerWithGame?: boolean;
}

/** Where to open. `restored` is true when that is the remembered page. */
export function startPath(input: StartInput): { path: string; restored: boolean } {
  const { remembered, openGameIds, clubPlayer, personal, highlights = false, playerWithGame = false } = input;
  if (clubPlayer) return { path: MY_PLAYLISTS, restored: false };
  if (personal && highlights && playerWithGame) return { path: HIGHLIGHTS, restored: remembered === HIGHLIGHTS };
  const found = remembered ? rememberablePath(remembered) : null;
  // Highlights remembered in a build without the page: as if nothing were.
  const kept = found === HIGHLIGHTS && !highlights ? null : found;
  if (!kept) return { path: PLAYLISTS, restored: false };
  if (kept === MY_PLAYLISTS && personal) return { path: PLAYLISTS, restored: false };
  if (GAME_PATH.test(kept) && !openGameIds.includes(kept.slice(MATCHES.length + 1))) return { path: MATCHES, restored: false };
  return { path: kept, restored: true };
}
