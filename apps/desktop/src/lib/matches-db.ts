/**
 * Desktop wrapper — binds the platform Supabase client to the shared DB lib.
 * All logic lives in @scoutable/shared/lib/matches-db.
 */
import { createClient } from "@/lib/supabase/client";
import * as db from "@scoutable/shared/lib/matches-db";
import * as gi from "@scoutable/shared/lib/genius-import";
import * as gmf from "@scoutable/shared/lib/game-marks-fill";
import { Sentry } from "@/lib/sentry";
import type { StoredMatch, SyncPoint } from "@/types/match";

const c = () => createClient();

// Import and delete both move the monthly quota — announce them so the
// always-mounted plan badge (use-import-quota) can re-count.
export const saveMatch = async (match: StoredMatch, opts?: { refreshEvents?: boolean }) => {
  await db.saveMatch(c(), match, opts);
  window.dispatchEvent(new CustomEvent("matches-changed"));
};
// The import's save (upsert + plays), announced like saveMatch.
export const importGame = async (match: StoredMatch, existing: { syncPoint?: SyncPoint } | null) => {
  const result = await gi.importGame(c(), match, existing, { report: (e) => Sentry.captureException(e) });
  window.dispatchEvent(new CustomEvent("matches-changed"));
  return result;
};
export const findMatchBySourceGame = (sourceGameId: string, orgId?: string) =>
  db.findMatchBySourceGame(c(), sourceGameId, orgId);
export const findImportedSourceGames = (sourceGameIds: string[], orgId?: string) =>
  db.findImportedSourceGames(c(), sourceGameIds, orgId);
export const getMatch = (id: string) => db.getMatch(c(), id);
// What the Games page reads about a game (lib/library-summary-keep.ts): only those columns, never the game itself.
export const saveGameReadings = (matchId: string, patch: Parameters<typeof db.saveGameReadings>[2]) => db.saveGameReadings(c(), matchId, patch);
// A game's timeouts and period bounds, read from the league feed the first time
// the game is opened. Not announced: nothing but the open game view draws them.
export const fillGameMarks = (match: Parameters<typeof gmf.fillGameMarks>[1], competitionId: number | null) =>
  gmf.fillGameMarks(c(), match, competitionId);
export const listMatches = (orgId?: string, opts?: { ownOnly?: boolean }) => db.listMatches(c(), orgId, opts);
export const listEventsForMatches = (matchIds: string[], opts?: { required?: db.RequiredPlays }) => db.listEventsForMatches(c(), matchIds, opts);
export const listPlaysByKeys = (keys: readonly string[]) => db.listPlaysByKeys(c(), keys);
export const listEventsForMatchesChecked = (matchIds: string[], opts?: { required?: db.RequiredPlays }) => db.listEventsForMatchesChecked(c(), matchIds, opts);
// Announced so open pages (playlists' matchLookup, Library badges) pick up
// the new sync point without a remount. Returns the shared-clip invalidation
// count so callers can tell the coach a re-upload is due.
export const updateSyncPoint = async (matchId: string, syncPoint: SyncPoint | null, opts?: { moved?: boolean }) => {
  const result = await db.updateSyncPoint(c(), matchId, syncPoint, opts);
  window.dispatchEvent(new CustomEvent("matches-changed"));
  // The Games page's readings follow the new sync now, not on its next visit (lazy: the module reads this one).
  void import("@/lib/library-summary-keep").then((m) => m.keepGameReadingsById(matchId));
  return result;
};
// Announced so open pages (Library badges, playlists probe) refresh after a relink.
export const updateVideoUrl = async (matchId: string, videoUrl: string) => {
  await db.updateVideoUrl(c(), matchId, videoUrl);
  window.dispatchEvent(new CustomEvent("matches-changed"));
};
export const updateMatchMeta = async (
  matchId: string,
  updates: {
    title?: string;
    date?: string;
    homeTeam?: { name: string; color: string };
    awayTeam?: { name: string; color: string };
    homeRoster?: Array<{ jerseyNumber: string; playerName: string }>;
    awayRoster?: Array<{ jerseyNumber: string; playerName: string }>;
    syncPoint?: SyncPoint | null;
  }
) => {
  await db.updateMatchMeta(c(), matchId, updates);
  window.dispatchEvent(new CustomEvent("matches-changed"));
};
export const deleteMatch = async (matchId: string) => {
  await db.deleteMatch(c(), matchId);
  window.dispatchEvent(new CustomEvent("matches-changed"));
};
// Announced so open pages (Library, Add clips) move the game in or out of
// their lists. Returns the stored archived_at (null = back in the library).
export const setMatchArchived = async (matchId: string, archived: boolean) => {
  const archivedAt = await db.setMatchArchived(c(), matchId, archived);
  window.dispatchEvent(new CustomEvent("matches-changed"));
  return archivedAt;
};
export const listFolders = (orgId?: string, opts?: { includeUnscoped?: boolean }) => db.listFolders(c(), orgId, opts);
export const createFolder = (name: string, parentId?: string, orgId?: string) => db.createFolder(c(), name, parentId, orgId);
export const updateFolder = (id: string, patch: { name?: string; sortOrder?: number; parentId?: string | null }) => db.updateFolder(c(), id, patch);
export const deleteFolder = (id: string) => db.deleteFolder(c(), id);
export const hasOwnGameIn = (orgId: string) => db.hasOwnGameIn(c(), orgId);
export const listMatchesLight = (orgId?: string, opts?: { ownOnly?: boolean; includeUnscoped?: boolean; withEventCount?: boolean }) =>
  db.listMatchesLight(c(), orgId, opts);
export const listMatchesByIds = (ids: readonly string[]) => db.listMatchesByIds(c(), ids);
export const listMatchIndex = (orgId?: string) => db.listMatchIndex(c(), orgId);
export const countMatchesThisMonth = () => db.countMatchesThisMonth(c());
export const countOwnImports = () => db.countOwnImports(c());
export const countClubMatchesThisMonth = (ntLeagueIds: string[], orgId?: string) => db.countClubMatchesThisMonth(c(), ntLeagueIds, orgId);
export const seedDemoMatch = (orgId: string) => db.seedDemoMatch(c(), orgId);
