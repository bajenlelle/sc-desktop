// =============================================================================
// Basketball AI Analytics — Core Data Types
// Derived from the AI engine's output structures (ByteTrack + RF-DETR + OCR)
// =============================================================================

import type { CropKeyframe } from '../lib/crop-path';
import type { StatsCardSpec } from '../lib/stats-card';
import type { ClipDrawing } from '../lib/clip-drawing';
import type { SlowSection } from '../lib/clip-timeline';
import type { GameMarks } from './game-marks';
import type { FeedCheck } from '../lib/feed-check';
export type { CropKeyframe };

export type MatchStatus = "pending" | "processing" | "completed" | "failed";
export type EventOutcome = "success" | "miss" | "turnover" | "foul";
export type EventType =
  | "jump_shot"
  | "three_pointer"
  | "free_throw"
  | "layup"
  | "dunk"
  | "pass"
  | "assist"
  | "rebound"
  | "steal"
  | "block"
  | "turnover"
  | "foul";

// --- Team & Player -----------------------------------------------------------

export interface Player {
  id: string;
  jerseyNumber: number;
  name: string;
  teamId: string;
}

export interface PlayerStats {
  playerId: string;
  jerseyNumber: number;
  playerName: string;
  teamId: string;
  totalActions: number;
  jumpShots: { made: number; missed: number };
  threePointers: { made: number; missed: number };
  freeThrows: { made: number; missed: number };
  passes: number;
  assists: number;
  rebounds: number;
  steals: number;
  blocks: number;
  turnovers: number;
  successRate: number; // 0–100
}

export interface Team {
  id: string;
  name: string;
  color: string; // hex
  players: Player[];
}

export interface TeamStats {
  teamId: string;
  teamName: string;
  totalShots: number;
  shotsMade: number;
  shootingPercentage: number;
  threePointPercentage: number;
  freeThrowPercentage: number;
  totalRebounds: number;
  totalAssists: number;
  totalSteals: number;
  totalTurnovers: number;
  possessionPercentage: number;
}

// --- Events / Timeline -------------------------------------------------------

export interface GameEvent {
  id: string;
  frameIndex: number;
  timestamp: string; // "MM:SS"
  timestampSeconds: number;
  playerId: string;
  playerName: string;
  jerseyNumber: number;
  teamId: string;
  type: EventType;
  outcome: EventOutcome;
  courtPosition?: CourtPosition;
  description: string;
}

// --- Court / Tracking --------------------------------------------------------

export interface CourtPosition {
  x: number; // feet (0–94 for NBA court)
  y: number; // feet (0–50 for NBA court)
}

export interface VideoBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PlayerPosition {
  playerId: string;
  trackerId: number;
  videoBox: VideoBox;
  courtPosition?: CourtPosition;
  confidence: number;
}

export interface FrameData {
  index: number;
  timestamp: number; // seconds
  playerPositions: PlayerPosition[];
}

// --- Play-by-Play (Genius Sports Warehouse API) ------------------------------

export interface PlayByPlayEvent {
  eventId: number;
  type: string;       // "2pt", "3pt", "freethrow", "rebound", "turnover", "steal", "foul", "foulon", "block", "assist"
  subType: string;    // "jumpshot", "offensive", "defensive", "badpass", "start", etc.
  period: number;     // global: OT1 = 5, OT2 = 6, …
  gameClockTime: string; // "MM:SS" countdown
  realWorldTime: string; // ISO UTC — used for video sync
  isSuccessful: number;  // 1 = made/success, 0 = miss
  player?: {
    playerId: number;
    pno: number;
    firstName: string;
    familyName: string;
    teamNumber: number; // 1 = home, 2 = away
    /** Set on Profixio plays: its personIds share Genius's numbers, so a person is keyed by provider (lib/events.ts personKey). */
    source?: "profixio";
  } | null;
  eventTeam?: {
    teamCode: string;
    teamName: string;
    teamNumber: number;
  } | null;
  qualifiers: string[];
  // Genius-only fields below — null/absent on matches imported from the old
  // scrape. All optional so pre-Genius rows and readers are unaffected.
  x?: number | null;              // shot coords, 0-100 court space (shots only)
  y?: number | null;
  area?: string | null;           // named zone: "underbasket", "outsideleftwing", …
  shotClock?: string | null;      // schema-ready; all zeros in the feed so far
  previousAction?: number | null; // actionNumber this one follows (assist → shot)
  onCourtHome?: number[] | null;  // Genius personIds on court at this action
  onCourtAway?: number[] | null;
  scoreHome?: number | null;      // running score at this action
  scoreAway?: number | null;
  /**
   * Set on a play the scorer's table logged late: the feed's own stamp, when
   * it was typed in. `realWorldTime` is then where the play was placed by its
   * game clock (lib/late-plays.ts). Never stored: it is worked out on read.
   */
  loggedAt?: string;
}

/** What a sync's reference event is, so a coach can find it in the video. */
export type SyncAnchorKind = "first_basket" | "match_start" | "period_start" | "play";

/**
 * One period's own sync, for a video that skips the breaks between quarters:
 * each cut moves every later play, so each quarter is placed on its own.
 */
export interface PeriodSync {
  syncVideoTime: number;
  syncRealWorldTime: string;
  anchor?: { kind: SyncAnchorKind; label: string };
}

/**
 * A period's reference times from the league's play-by-play, kept at import
 * so a quarter can be synced (or predicted) later: when the period started
 * and ended on the wall clock, and the event to look for in the video.
 */
export interface PeriodMark {
  startRealWorldTime?: string;
  endRealWorldTime?: string;
  anchor: { realWorldTime: string; kind: SyncAnchorKind; label: string };
}

/**
 * A cut inside the video that isn't at a quarter break ("From this play on"
 * in Fix sync): from `syncRealWorldTime` on, plays are placed from this
 * moment instead, up to the next quarter that has its own sync. `period` is
 * the quarter the cut is in.
 */
export interface SyncCut {
  period: number;
  syncVideoTime: number;
  syncRealWorldTime: string;
  /** The play the fix was made from, which names the cut on the game page. Absent on older cuts. */
  eventId?: number;
  /**
   * The cut is at a jump in the recording (a dropped stream joined back on,
   * lib/video-jumps.ts): the plays the sync before it puts after it were lost
   * and are not in the video. Absent on a cut made from a play.
   */
  jump?: true;
}

/**
 * A play the coach confirmed in the video (the game view's Check sync, or a
 * Fix sync made on it): the stretch of the game it is in is placed right. A
 * later fix in the game view never moves it (lib/sync-check.ts). `videoTime`
 * is where the play was when it was confirmed: a sync changed some other way
 * (Details, a playlist's Fix sync, an older desktop) that puts the play
 * somewhere else leaves the check standing for nothing, and it is not read.
 */
export interface SyncCheck {
  period: number;
  eventId: number;
  realWorldTime: string;
  videoTime: number;
}

export interface SyncPoint {
  syncVideoTime: number;    // seconds into the video
  syncRealWorldTime: string; // ISO UTC of the reference event (Q1 tip-off)
  /**
   * Per-period syncs, keyed by global period ("2" … "4", "5" = OT1), for a
   * video that skips the breaks. A period without one follows the nearest
   * earlier period that has one, and Q1 is the fields above. Desktop 1.6.1 and
   * older ignore (and on re-save drop) this and the fields below.
   */
  periods?: Record<string, PeriodSync>;
  /** The league's reference times per global period, from the import. */
  marks?: Record<string, PeriodMark>;
  /** The coach's answer to "does the video skip the breaks?"; undefined = never asked. */
  breaksCut?: boolean;
  /** Cuts inside quarters, in time order (see SyncCut). */
  cuts?: SyncCut[];
  /**
   * Plays with a place of their own in the video, in seconds, by event id
   * ("Only this play" in the game view's Fix sync): whatever the sync says,
   * this play is here. Desktop 2.0.0 and older place these plays by the sync.
   */
  playTimes?: Record<string, number>;
  /** Plays the coach has seen happen where the sync puts them, in time order (see SyncCheck). */
  checks?: SyncCheck[];
  /**
   * Seconds into the video where the game's footage begins, when the
   * recording shows something else first and then jumps into the game (a
   * dropped stream joined back on, the tip-off lost in it). A play the sync
   * puts before it is not in the video (lib/sync-anchor.ts). Absent: the
   * footage starts with the recording.
   */
  footageStart?: number;
  /**
   * The basket the coach synced on when the tip-off isn't in the video
   * ("Tip-off not in the video?"): its play and where it is in the video. The
   * tip-off above is worked out from it; this is what the game page shows
   * and adjusts. Absent: the tip-off was set itself.
   */
  basket?: { eventId: number; videoTime: number };
}

export interface PlaylistClipItem {
  type: 'clip';
  matchId: string;
  eventId: number;
  preRollOffset?: number;  // signed delta in seconds added on top of global pre-roll
  postRollOffset?: number; // signed delta in seconds added on top of global post-roll
  note?: string;           // per-clip note scoped to this playlist
  r2Url?: string;          // set after Clip & Ship upload
  groupId?: string;        // ordering-lock group (editor-only); members stay contiguous
  /** Vertical-export pan path; absent = static centered crop. See lib/crop-path.ts. */
  cropKeyframes?: CropKeyframe[];
  /** Drawings on the clip: each freezes one frame (absolute source time) for `hold` seconds. See lib/clip-drawing.ts. */
  drawings?: ClipDrawing[];
  /** Slow-motion sections (absolute source time). See lib/clip-timeline.ts. */
  slowMotion?: SlowSection[];
}

export interface PlaylistTextCard {
  type: 'text';
  id: string;          // UUID, stable key
  text: string;        // for a stats card: its readable fallback line (fallbackText)
  durationSeconds: number;
  groupId?: string;    // ordering-lock group (editor-only); members stay contiguous
  /** A stats card's spec (lib/stats-card.ts); absent on a plain text card. */
  card?: StatsCardSpec;
}

/**
 * A coach's own clip in a playlist (custom_clips; lib/custom-clip.ts): a
 * stretch of a game, not a play. Its range is the clip's own; the offsets
 * trim it in this playlist as a play's trim its clip. The fields a text card
 * has (`id`, `text`) are not here on purpose: code that reads anything that
 * isn't a play as a text card stops compiling instead of going wrong.
 */
export interface PlaylistCustomItem {
  type: 'custom';
  matchId: string;
  /** custom_clips.id */
  clipId: string;
  /** Seconds added before the clip's own start in this playlist (signed). */
  preRollOffset?: number;
  /** Seconds added after the clip's own end in this playlist (signed). */
  postRollOffset?: number;
  note?: string;
  r2Url?: string;
  groupId?: string;
  cropKeyframes?: CropKeyframe[];
  drawings?: ClipDrawing[];
  slowMotion?: SlowSection[];
}

export type PlaylistItem = PlaylistClipItem | PlaylistTextCard | PlaylistCustomItem;

/** A play's clip (not a custom clip, not a card). */
export const isClipItem = (i: PlaylistItem): i is PlaylistClipItem => i.type === 'clip';
/** A coach's own clip. */
export const isCustomItem = (i: PlaylistItem): i is PlaylistCustomItem => i.type === 'custom';
/** Footage: a play's clip or a custom clip. */
export const isVideoItem = (i: PlaylistItem): i is PlaylistClipItem | PlaylistCustomItem => i.type === 'clip' || i.type === 'custom';
/** A text card. */
export const isTextItem = (i: PlaylistItem): i is PlaylistTextCard => i.type === 'text';

// Legacy alias kept for backward compatibility during migration
export type PlaylistClip = PlaylistClipItem;

export interface PlaylistFolder {
  id: string;
  name: string;
  sortOrder: number;
  parentId?: string; // references PlaylistFolder.id; undefined = root folder
  /** Org (space) this folder belongs to; undefined only for rows written by pre-org clients. */
  orgId?: string;
}

/** What a row of `playlists` holds: a playlist, or a scouting report's own clips. */
export type PlaylistKind = 'playlist' | 'report';

/** Whether this is a scouting report's own clips, not a playlist the coach sees. */
export function isReportClips(p: { kind?: string }): boolean {
  return p.kind === 'report';
}

export interface Playlist {
  id: string;        // crypto.randomUUID()
  name: string;
  items: PlaylistItem[]; // ordered items (clips and text cards)
  folderId?: string; // references PlaylistFolder.id; undefined = Uncategorized
  /** When it was made, and when a clip was last put in (playlist_clips.created_at); absent where the read didn't have them. */
  createdAt?: string;
  lastAddedAt?: string;
  /** Org (space) this playlist belongs to; undefined only for rows written by pre-org clients. */
  orgId?: string;
  /**
   * "report": a scouting report's own clips (docs/scouting-reports.md), never
   * listed or shared as a playlist. Absent for a playlist, and wherever the
   * read didn't ask for it.
   */
  kind?: 'report';
  teamId?: string;   // kept for backward compat; prefer teamIds
  teamIds?: string[]; // all teams this playlist is shared with (from playlist_shares)
  userIds?: string[]; // user IDs this playlist is directly shared with (coach view)
  directShare?: boolean; // true when current user has a direct share record (receiver view)
  createdBy?: string; // user_id of the coach who created it
  /** When this playlist was shared with the current user — drives "what's new". */
  sharedAt?: string;
  /** Who shared it. Only direct shares record this; team shares fall back to createdBy. */
  sharedBy?: string;
}

/** A game's final score by its plays (lib/library-summary.ts finalScore). */
export interface FinalScore {
  home: number;
  away: number;
}

/** What the Games page knows about a game without opening it (lib/library-summary.ts; matches.library_summary). */
export interface LibrarySummary {
  v: 1;
  /** summaryKey of the video and sync it was worked out for. */
  key: string;
  checkedAt: string;
  /** The video's length, when it could be read. */
  durationS: number | null;
  /** cutsKey of the recording's cuts it was worked out with; null when they weren't known. A summary from before has none. */
  cutsKey?: string | null;
  issues: {
    /** Plays the sync puts past the end of the video (0 without a length). */
    pastEnd: number;
    /** Two quarters' plays overlap in the video and the fixes aren't all checked. */
    overlaps: boolean;
    /** Jumps in the recording not answered yet; null while its cuts aren't known. */
    jumps: number | null;
  };
}

export interface StoredMatch {
  id: string;
  title: string;
  date: string;
  homeTeam: { name: string; color: string };
  awayTeam: { name: string; color: string };
  homeRoster: Array<{ jerseyNumber: string; playerName: string }>;
  awayRoster: Array<{ jerseyNumber: string; playerName: string }>;
  videoUrl?: string;
  syncPoint?: SyncPoint;
  events: PlayByPlayEvent[];
  /**
   * How many plays the game has, when it was listed with
   * listMatchesLight's withEventCount (lists show the count without loading
   * the plays themselves, whose `events` stay empty).
   */
  eventCount?: number;
  leagueId?: string;
  /** Season the game was imported from, e.g. "2025-26". */
  seasonId?: string;
  /** Stage within the season, e.g. "regular" | "playoff". */
  stageId?: string;
  orgId?: string;
  /** Seeded sample game — excluded from quota, export/replace-video gated. */
  isDemo?: boolean;
  /** The league API's stable game uuid — dedupes re-imports in the quota log. */
  sourceGameId?: string;
  /**
   * Who imported this copy (matches.user_id). Only they can change it; a coach can open another coach's copy from
   * a playlist that coach shared with them. Absent on a match not read from the database.
   */
  ownerId?: string;
  /** Timeouts and period bounds from the league feed (lib/game-marks.ts); absent until the game view has read them. */
  gameMarks?: GameMarks;
  /** When the owner archived the game (hidden from the desktop's Library, Home and Add clips); absent = in the library. Every playback surface keeps archived games. */
  archivedAt?: string;
  /** The Games page's check of the game (lib/library-summary.ts); absent until something worked it out. */
  librarySummary?: LibrarySummary | null;
  /** The final score by the plays (matches.final_score), the same for every coach with the game; absent when unknown. */
  finalScore?: FinalScore | null;
  /** Whether the league's stats for this copy look whole (lib/feed-check.ts, matches.stats_check); absent until checked. */
  statsCheck?: FeedCheck | null;
}

// --- Match -------------------------------------------------------------------

export interface Match {
  id: string;
  title: string;
  date: string; // ISO date
  status: MatchStatus;
  homeTeam: Team;
  awayTeam: Team;
  videoPath?: string;
  duration?: number; // seconds
  fps?: number;
  frameCount?: number;
  playerStats?: PlayerStats[];
  events?: GameEvent[];
  homeTeamStats?: TeamStats;
  awayTeamStats?: TeamStats;
  videoUrl?: string;
  syncPoint?: SyncPoint;
  playByPlayEvents?: PlayByPlayEvent[];
  gameUuid?: string;
}
