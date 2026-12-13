/**
 * Importing a league game: its data from the Genius Sports proxy (the
 * `genius` edge function, which holds the API key and caches), the match an
 * import saves (the sync built from the picker's answers, carried over from
 * an earlier import of the same video), and the save itself. The quota is
 * the database's: the import trigger raises `import_limit_reached`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GameMarks } from "../types/game-marks";
import type { PeriodSync, PlayByPlayEvent, StoredMatch, SyncPoint } from "../types/match";
import { findGeniusGameMarks, gameMarksBasis } from "./game-marks";
import {
  buildRosters,
  findGeniusPeriodMarks,
  findTipoff,
  homeCompetitor,
  normalizeGeniusActions,
  type ScheduleGame,
} from "./genius";
import type { FeedCheck } from "./feed-check";
import { getGeniusMatch } from "./genius-client";
import { saveGameReadings, saveMatch, savePlays } from "./matches-db";
import { carrySyncOver } from "./period-sync";
import { clearLegacyShippedClipsForMatch } from "./playlists-db";
import { reportDbError } from "./report";

export type { ScheduleGame };

export interface GeniusGameData {
  homeName: string;
  awayName: string;
  /** YYYY-MM-DD, from the fixture's UTC start time. */
  date: string;
  homeRoster: Array<{ jerseyNumber: string; playerName: string }>;
  awayRoster: Array<{ jerseyNumber: string; playerName: string }>;
  events: PlayByPlayEvent[];
  tipoffRealWorldTime: string | null;
  /**
   * Each period's reference times from the league (start, end, and what to
   * look for in the video), saved on the sync point so a video that skips
   * the breaks can be synced quarter by quarter, now or later.
   */
  periodMarks?: SyncPoint["marks"];
  /**
   * The game's timeouts and period bounds (`matches.game_marks`), exactly as the game view's fillGameMarks would
   * store them. The cloud job saves them on every copy, synced or not, so a game it couldn't sync still knows when
   * Q1 started on the clock, which a tip-off set in Details is measured from. A desktop import doesn't use them.
   * Genius only: a Profixio game has no feed to read them from.
   */
  gameMarks?: GameMarks;
  /** "empty" = the match exists but carries no play-by-play upstream. */
  pbpStatus: "ok" | "empty";
  /** Whether the league's feed looks whole (lib/feed-check.ts); absent from functions before the stats check. */
  feedCheck?: FeedCheck;
}

/**
 * Everything an import needs for one game: names, date, rosters, normalized
 * events and the Q1 tip-off wall-clock for the sync hint. One edge-function
 * call; cached server-side, so re-imports are free.
 */
export async function loadGeniusGame(sb: SupabaseClient, competitionId: number, game: ScheduleGame): Promise<GeniusGameData> {
  const res = await getGeniusMatch(sb, competitionId, Number(game.uuid));
  if (!res.ok) throw new Error(`Failed to fetch game data: ${res.error}`);

  const { fixture, actions, players, pbpStatus, feedCheck } = res.data;
  const home = homeCompetitor(fixture);
  const homeTeamId = home?.teamId ?? 0;
  const away = fixture.competitors.find((c) => c !== home);
  const rosters = buildRosters(players, homeTeamId);

  const events = normalizeGeniusActions(actions, homeTeamId);
  return {
    homeName: home?.teamName ?? game.homeTeamInfo.names.long,
    awayName: away?.teamName ?? game.awayTeamInfo.names.long,
    date: game.rawStartDateTime.slice(0, 10),
    homeRoster: rosters.home,
    awayRoster: rosters.away,
    events,
    tipoffRealWorldTime: findTipoff(actions),
    periodMarks: findGeniusPeriodMarks(actions),
    gameMarks: { ...findGeniusGameMarks(actions, homeTeamId), basis: gameMarksBasis(events) },
    pbpStatus,
    ...(feedCheck ? { feedCheck } : {}),
  };
}

/**
 * "Update game" in the game view: the game's plays again from the league (the
 * table finished or mended the feed after the import), rewritten in place,
 * and the league's new check kept with the game. Video, sync, marks and clips
 * are left as they are. Throws when the feed can't be read; writes nothing then.
 */
export async function refreshGameStats(
  sb: SupabaseClient,
  match: Pick<StoredMatch, "id" | "sourceGameId">,
  competitionId: number,
): Promise<{ events: PlayByPlayEvent[]; statsCheck: FeedCheck | null }> {
  const res = await getGeniusMatch(sb, competitionId, Number(match.sourceGameId));
  if (!res.ok) throw new Error(`Failed to fetch game data: ${res.error}`);
  const { fixture, actions, feedCheck } = res.data;
  const events = normalizeGeniusActions(actions, homeCompetitor(fixture)?.teamId ?? 0);
  await savePlays(sb, match.id, events);
  const statsCheck = feedCheck ?? null;
  if (feedCheck) await saveGameReadings(sb, match.id, { statsCheck: feedCheck });
  return { events, statsCheck };
}

export interface ImportInput {
  /** The existing import's id on a re-import, else a fresh one. */
  id: string;
  /** The league API's stable game uuid: stable across re-imports, dedupes the quota log. */
  sourceGameId?: string;
  title: string;
  /** YYYY-MM-DD. */
  date: string;
  homeTeam: { name: string; color: string };
  awayTeam: { name: string; color: string };
  homeRoster: StoredMatch["homeRoster"];
  awayRoster: StoredMatch["awayRoster"];
  /** The video's local path, or none yet. */
  videoUrl: string | null;
  events: PlayByPlayEvent[];
  leagueId: string;
  seasonId?: string;
  stageId?: string;
  orgId?: string;
  /** The tip-off in the video, or none set. */
  syncSeconds: number | null;
  tipoffRealWorldTime: string | null;
  periodMarks?: SyncPoint["marks"];
  /** Whether the video skips the breaks (the switch as it stands), and the coach's own answer: null = never answered. */
  breaksCut: boolean;
  breaksCutChoice: boolean | null;
  /** The quarters set during the import. */
  periodSyncs: Record<string, PeriodSync>;
  /** Where the game's footage begins, when the recording jumps into the game after something else (lib/sync-anchor.ts). */
  footageStart?: number | null;
  /** The basket the tip-off was worked out from, when it isn't in the video ("Tip-off not in the video?"). */
  basket?: { eventId: number; videoTime: number } | null;
  /** The earlier import of this game, when it is one. */
  existing: { syncPoint?: SyncPoint; videoUrl?: string } | null;
  /** The league's check of the feed (GeniusGameData.feedCheck), kept with the game; absent when the function sent none. */
  statsCheck?: FeedCheck | null;
}

/**
 * The match an import saves. Its sync is built from the picker's answers:
 * the league's marks are kept even for a video that holds the whole game
 * (the quarters can still be synced later), `breaksCut` is true with its
 * quarters, false when the coach said so, absent when never asked. A
 * re-import onto the same video keeps the quarters and cuts already fixed.
 */
export function importedMatch(input: ImportInput): StoredMatch {
  let syncPoint: SyncPoint | undefined;
  if (input.syncSeconds !== null) {
    syncPoint = {
      syncVideoTime: input.syncSeconds,
      syncRealWorldTime: input.tipoffRealWorldTime ?? "",
      ...(input.periodMarks && Object.keys(input.periodMarks).length > 0 ? { marks: input.periodMarks } : {}),
      ...(input.breaksCut
        ? { breaksCut: true, ...(Object.keys(input.periodSyncs).length > 0 ? { periods: input.periodSyncs } : {}) }
        : input.breaksCutChoice === false
          ? { breaksCut: false }
          : {}),
      ...(input.footageStart != null && input.footageStart > 0 ? { footageStart: input.footageStart } : {}),
      ...(input.basket ? { basket: input.basket } : {}),
    };
    syncPoint = carrySyncOver(input.existing?.syncPoint, syncPoint, !!input.videoUrl && input.existing?.videoUrl === input.videoUrl);
  }
  return {
    id: input.id,
    sourceGameId: input.sourceGameId,
    title: input.title,
    date: input.date,
    homeTeam: input.homeTeam,
    awayTeam: input.awayTeam,
    homeRoster: input.homeRoster,
    awayRoster: input.awayRoster,
    videoUrl: input.videoUrl ?? undefined,
    syncPoint,
    events: input.events,
    leagueId: input.leagueId,
    seasonId: input.seasonId,
    stageId: input.stageId,
    orgId: input.orgId,
    ...(input.statsCheck !== undefined ? { statsCheck: input.statsCheck } : {}),
  };
}

/**
 * The coach picked an archived game again, so it belongs in the library. A
 * write of its own, not part of saveMatch's upsert: on a database the archive
 * migration hasn't reached it fails (and is reported) while the import goes
 * through. Never throws.
 */
async function unarchiveOnReimport(sb: SupabaseClient, matchId: string, report?: (error: unknown) => void): Promise<void> {
  let failure: Error | null = null;
  try {
    const { error } = await sb.from("matches").update({ archived_at: null }).eq("id", matchId).not("archived_at", "is", null);
    if (error) failure = new Error(`Failed to unarchive re-imported game: ${error.message}`);
  } catch (e) {
    failure = e instanceof Error ? e : new Error(String(e));
  }
  if (!failure) return;
  if (report) report(failure);
  else reportDbError("unarchiveOnReimport", { message: failure.message });
}

/**
 * Saves the match; a re-import refreshes its plays in place (the league may
 * have corrected them; clips keep working, keyed on match and event). A
 * re-import of a synced game may have moved the sync: uploads that can't say
 * where they were cut stop being served (best effort, reported through
 * `opts.report` or reportDbError), and `followSync` tells the host to let
 * the rest follow (afterSyncChange). A re-import brings an archived game back
 * to the library.
 */
export async function importGame(
  sb: SupabaseClient,
  match: StoredMatch,
  existing: { syncPoint?: SyncPoint } | null,
  opts?: { report?: (error: unknown) => void },
): Promise<{ followSync: boolean }> {
  await saveMatch(sb, match, { refreshEvents: !!existing });
  // A write of its own, so a database without the column takes the import (saveGameReadings never throws).
  if (match.statsCheck !== undefined) await saveGameReadings(sb, match.id, { statsCheck: match.statsCheck });
  if (existing) await unarchiveOnReimport(sb, match.id, opts?.report);
  const followSync = !!(existing?.syncPoint && match.syncPoint);
  if (followSync) {
    void clearLegacyShippedClipsForMatch(sb, match.id).catch((e) => {
      if (opts?.report) opts.report(e);
      else reportDbError("clearLegacyShippedClipsForMatch", { message: e instanceof Error ? e.message : String(e) });
    });
  }
  return { followSync };
}
