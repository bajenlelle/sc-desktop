/**
 * The scouting report: a playlist's clips laid out under the players of its
 * draft (lib/report-draft.ts), as the public page shows it. Pure, so the
 * desktop's view and the page the recipient opens come from one walk.
 *
 * The walk (deriveReportLayout) follows the draft's sections (blocksOf): Keys,
 * the players, Their actions, How they play, Their games and the coach's own,
 * in the coach's order, hidden ones left out, empty ones too. A draft from
 * before sections walks as it always did: a Team section first, holding the
 * intro and the clips no player claims, left out when empty; then a section
 * per draft player, in draft order, with the clips placed under them; so its
 * report, and its content key, are what they were. The playlist's
 * text and stats cards are video cards and not part of the report. Nothing
 * else is dropped except a clip that has no hosted file yet or whose play the
 * game data no longer has (`missing`). A coach's own clip (docs/custom-clips.md)
 * joins when the builder is handed the clips (`customClips`): it is a clip like
 * a play's, its name for a label, its moment in the game for a period and a
 * clock (`type` "custom"); one that couldn't be read is `missing`.
 *
 * The report is a SNAPSHOT: only a game's owner can read the plays a report
 * is built from, and the page is anonymous. It carries storage KEYS, never
 * URLs (the page prepends the media host; the database checks the key shapes
 * below), so a coach can't point a report at an arbitrary address.
 */
import type { PlayByPlayEvent, Playlist, PlaylistItem } from "../types/match";
import { drawingShapeKey, HOLD_MAX, HOLD_MIN, parseDrawingShape, type DrawingPoint, type DrawingShape } from "./clip-drawing";
import { clockWords, customClipTitle } from "./clip-composer";
import { SLOW_MAX_LENGTH, SLOW_RATES } from "./clip-timeline";
import { shippedCustomWindow } from "./clip-timing";
import { customItemWindow, keyPlayOf, type CustomClip } from "./custom-clip";
import { eventLabel, formatGameClock, periodLabel } from "./events";
import { cyrb53 } from "./highlight-shares-db";
import { itemKey } from "./playlist-edits";
import {
  blocksOf,
  deriveReportLayout,
  holdsClips,
  keyLines,
  sectionLabel,
  sectionPlayer,
  REPORT_MAX_SECTIONS,
  REPORT_TITLE_MAX,
  type ReportBlockKind,
  type ReportCustomClips,
  type ReportDraft,
  type ReportItem,
} from "./report-draft";
import { isPlayerPhotoKey } from "./player-photos";
import { cardContent, type StatsCardSpec } from "./stats-card";
import { clipWatchEffects, customWatchEffects, gameMomentAt, type WatchDrawing, type WatchGame, type WatchSlow } from "./watch-queue";

export { REPORT_MAX_SECTIONS, REPORT_TITLE_MAX };

export const SCOUTING_REPORT_VERSION = 1 as const;

/** What the database accepts (publish_scouting_report checks the same numbers; sections and the title are in report-draft.ts). */
export const REPORT_MAX_CLIPS = 300;

/** What a clip's effects are held to, built and read: more than anyone draws, few enough that a page can't be made to choke. */
export const REPORT_MAX_DRAWINGS = 20;
export const REPORT_MAX_SHAPES = 40;
export const REPORT_MAX_SLOWS = 20;
/** A clip file is never this long; an effect said to be later than this isn't read. */
const MAX_FILE_SECONDS = 3600;
/** The shortest slow-motion section the players play (watch-queue's clipWatchEffects keeps the same). */
const MIN_SLOW_SECONDS = 0.1;

/** presign-upload's CLIP_KEY: a clip file in the public media bucket. */
export const REPORT_CLIP_KEY =
  /^clips\/[A-Za-z0-9-]{1,64}\/(?:\d{1,12}_pre-?\d{1,4}\.\d_post-?\d{1,4}\.\d(?:_s\d{1,6}\.\d)?|c-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_s\d{1,6}\.\d_e\d{1,6}\.\d)\.mp4$/;
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
/** A poster: highlights/<user>/<uuid>.jpg, the shape presign-upload already admits. */
export const REPORT_POSTER_KEY = new RegExp(`^highlights/(${UUID})/${UUID}\\.jpg$`);

export interface ReportCell {
  value: string;
  label: string;
}

export interface ReportStats {
  /** "Season averages · Superettan Herr 2025/26 · 18 games" or "vs AIK · 12 Oct 2026 · W 78–70". */
  context: string;
  cells: ReportCell[];
  /** When the numbers were read (ISO). */
  asOf: string;
}

export interface ReportPlayer {
  id: string;
  name: string;
  number: string | null;
  teamName: string;
  /** Media key of the player's 200 px photo (lib/player-photos.ts); absent when there is none. */
  photoKey?: string;
}

/** A ReportClip's `type` when it is a coach's own clip, not a play (docs/custom-clips.md). */
export const CUSTOM_REPORT_CLIP_TYPE = "custom";

export interface ReportClip {
  kind: "clip";
  /** c1, c2, … in page order: the anchor a print link points at. */
  id: string;
  clipKey: string;
  posterKey: string | null;
  /** "3PT made"; a coach's own clip's name, else its key play's kind, else "Clip" (never its labels). */
  label: string;
  /** The play's type, sub type and result, so the page colours its badge as the apps do. CUSTOM_REPORT_CLIP_TYPE for a coach's own clip. */
  type: string;
  subType: string;
  made: boolean;
  /** "Q2"; "" for a coach's own clip whose moment in the game isn't known. */
  period: string;
  /** "04:31"; "" where the game's clock isn't known there (a coach's own clip). */
  clock: string;
  /** The game, only when the report's clips come from more than one. */
  game: string | null;
  note: string | null;
  /** The coach's labels on the clip, at most two. */
  labels: string[];
  /**
   * The coach's drawings, in the clip file's time (watch-queue's
   * clipWatchEffects), ids d1…, shapes s1…, points at three decimals: the
   * page freezes on each and draws it. Absent when none.
   */
  drawings?: WatchDrawing[];
  /** Slow-motion sections in the clip file's time, ids w1…. Absent when none. */
  slowMotion?: WatchSlow[];
}

export interface ReportText {
  kind: "text";
  text: string;
}

export interface ReportStatsBlock {
  kind: "stats";
  heading: string;
  stats: ReportStats;
}

/** The Keys section's points, a line each. */
export interface ReportKeysBlock {
  kind: "keys";
  items: string[];
}

/** One row of How they play, written as the desktop's Team page writes it. */
export interface ReportProfileRow {
  label: string;
  own: string;
  /** "3rd"; null before five games. */
  ownPlace: string | null;
  allowed: string;
  allowedPlace: string | null;
}

/** How they play: their numbers at both ends against their group, as the Team page shows them. */
export interface ReportProfileBlock {
  kind: "profile";
  /** "Against Norra · 12 games". */
  context: string;
  rows: ReportProfileRow[];
  /** "74 possessions a game, 3rd fastest", "Points a game from …". */
  lines: string[];
}

export interface ReportGameRow {
  /** "Sat 28 Nov". */
  date: string;
  opponent: string;
  home: boolean;
  /** "W 82–78"; null for a game still to play. */
  result: string | null;
}

/** Their games: results, newest first, then the games still to play. */
export interface ReportGamesBlock {
  kind: "games";
  rows: ReportGameRow[];
}

export type ReportBlock = ReportClip | ReportText | ReportStatsBlock | ReportKeysBlock | ReportProfileBlock | ReportGamesBlock;

/** team: a report from before sections (its intro and the clips no player claims). The rest are the draft's blocks. */
export type ReportSectionKind = "team" | "player" | Exclude<ReportBlockKind, "players">;

export interface ReportSection {
  /** "team", p1, p2, …; keys, actions, profile, games, x1, x2, … */
  id: string;
  kind: ReportSectionKind;
  /** A custom section's name; absent elsewhere (the kind names it: reportSectionTitle). */
  title?: string;
  player: ReportPlayer | null;
  note: string;
  stats: ReportStats | null;
  blocks: ReportBlock[];
}

export interface ScoutingReport {
  v: typeof SCOUTING_REPORT_VERSION;
  header: {
    title: string;
    opponent: string | null;
    /** ISO. Not part of the content key. */
    preparedAt: string;
    players: number;
    clips: number;
    /** Always true now (the builder's default). The page shows the "made with scoutable." mark regardless. */
    attribution: boolean;
    /** The summary under the title; absent in a report from before sections (its intro opened the Team section). */
    intro?: string;
    /**
     * The game the report prepares for (the draft's `game`): when it starts
     * (ISO) and whether the opponent is at home. The players' app dates the
     * report by it; absent when the report has no game to come.
     */
    game?: { at: string; home: boolean };
  };
  sections: ReportSection[];
}

/** What a section is called on the page and in the editor. */
export function reportSectionTitle(kind: ReportSectionKind, title?: string): string {
  switch (kind) {
    case "team":
      return "Team";
    case "player":
      return "Player";
    case "keys":
      return "Keys";
    case "actions":
      return "Their actions";
    case "profile":
      return "How they play";
    case "games":
      return "Their games";
    case "custom":
      return title?.trim() || "Untitled section";
  }
}

/** A section a clip can be added to, as a menu lists it. */
export interface ReportClipTarget {
  /** The placement: a block's id (Keys, Their actions, a section of the coach's own) or a player section's. */
  id: string;
  label: string;
  hidden: boolean;
}

/**
 * The sections a clip can go to, in reading order: Keys, Their actions and
 * the coach's own sections, and each player where the players sit. Hidden
 * ones are listed (a coach may fill one before showing it). For "Add to
 * report ▸ AIK ▸ …" outside the report (the game view's play menu).
 */
export function reportClipTargets(draft: ReportDraft): ReportClipTarget[] {
  const out: ReportClipTarget[] = [];
  for (const b of blocksOf(draft)) {
    if (b.kind === "players") {
      for (const s of draft.sections) out.push({ id: s.id, label: sectionLabel(sectionPlayer(s)), hidden: b.hidden });
    } else if (holdsClips(b.kind)) {
      out.push({ id: b.id, label: reportSectionTitle(b.kind, b.title), hidden: b.hidden });
    }
  }
  return out;
}

/**
 * The team's season as the report shows it, read by the desktop from the
 * league's numbers when it builds the report: a snapshot, as the stats cards
 * are. Null parts when the report has no team or its season couldn't be read.
 */
export interface ReportSeasonSnapshot {
  profile: Omit<ReportProfileBlock, "kind"> | null;
  games: ReportGameRow[] | null;
}

export interface MissingClip {
  key: string;
  matchId: string;
  /** The play's; null for a coach's own clip. */
  eventId: number | null;
  /** A coach's own clip's id. */
  clipId?: string;
  /** not_shipped: no hosted file yet. no_play: the game data no longer has the play. no_clip: a coach's own clip that couldn't be read. */
  reason: "not_shipped" | "no_play" | "no_clip";
}

export interface BuildReportInput {
  draft: ReportDraft;
  playlist: Pick<Playlist, "items">;
  /** Plays by `<matchId>:<eventId>`. */
  eventByKey: ReadonlyMap<string, PlayByPlayEvent>;
  matchLabel?: (matchId: string) => string;
  /** The share sheet's title; the draft's when absent. */
  title?: string;
  /** The share sheet's opponent; the draft's when absent (null = none). */
  opponent?: string | null;
  /** Poster storage key by clip item key (`<matchId>:<eventId>`). */
  posters?: ReadonlyMap<string, string>;
  /** The coach's labels by clip item key. */
  labelsByKey?: ReadonlyMap<string, readonly string[]>;
  /** Player photo media keys by player id (lib/player-photos.ts). */
  photos?: ReadonlyMap<string, string>;
  attribution?: boolean;
  /** How they play and Their games, when the report has them. */
  season?: ReportSeasonSnapshot | null;
  /**
   * The coach's own clips the playlist holds, by id (custom_clips.id). Without
   * them the report has none of them (as before they could be in one).
   */
  customClips?: ReadonlyMap<string, CustomClip>;
  /** A coach's own clip's game (its plays, sync and whistles), for the period and clock it starts at. */
  gameFor?: (matchId: string) => WatchGame | undefined;
  now?: Date;
}

export interface BuiltReport {
  report: ScoutingReport;
  /** Hash of what the page says, not of posters or timestamps: equal keys, equal pages. */
  contentKey: string;
  /** The clip files the report plays, in page order. */
  clipKeys: string[];
  missing: MissingClip[];
}

/** The storage key of a hosted clip's public URL, or null when it isn't one of ours. */
export function clipKeyFromUrl(url: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  // The bucket's public host may carry a path prefix; the key is the tail.
  const at = path.indexOf("clips/");
  const key = at < 0 ? "" : path.slice(at);
  return REPORT_CLIP_KEY.test(key) ? key : null;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r3Point = (p: DrawingPoint): DrawingPoint => ({ x: r3(p.x), y: r3(p.y) });

function compactShape(s: DrawingShape, id: string): DrawingShape {
  switch (s.kind) {
    case "spotlight":
      return { kind: "spotlight", id, at: r3Point(s.at), r: r3(s.r), ...(s.look ? { look: s.look } : {}), ...(s.look === "ring" && s.color ? { color: s.color } : {}), ...(s.look === "ring" && s.flat !== undefined ? { flat: r3(s.flat) } : {}) };
    case "arrow":
      return {
        kind: "arrow",
        id,
        arrow: s.arrow,
        from: r3Point(s.from),
        to: r3Point(s.to),
        ...(s.bend !== undefined ? { bend: r3(s.bend) } : {}),
        ...(s.color ? { color: s.color } : {}),
      };
    // `text: ""` for released apps (clip-drawing.ts, the zone's type).
    case "zone":
      return { kind: "zone", id, at: r3Point(s.at), more: s.more.map(r3Point), ...(s.color ? { color: s.color } : {}), text: "" };
    case "vision":
      return { kind: "vision", id, at: r3Point(s.at), to: r3Point(s.to), spread: r3(s.spread), ...(s.flat !== undefined ? { flat: r3(s.flat) } : {}), ...(s.color ? { color: s.color } : {}), text: "" };
    case "wall":
      return { kind: "wall", id, at: r3Point(s.at), to: r3Point(s.to), h: r3(s.h), ...(s.color ? { color: s.color } : {}), text: "" };
    case "text":
      return { kind: "text", id, at: r3Point(s.at), text: s.text, ...(s.color ? { color: s.color } : {}), ...(s.number !== undefined ? { number: s.number } : {}), ...(s.scale !== undefined ? { scale: r3(s.scale) } : {}), ...(s.tied ? { tied: true as const } : {}) };
  }
}

/**
 * A clip's drawings and slow motion as the report stores them: in its file's
 * time, as the players get them, with short ids and points at three decimals
 * (0.1% of the frame), so a report of 300 clips stays within the database's
 * 256 KB. Nothing for a file whose key doesn't say where it starts.
 */
function reportEffects(fx: { drawings?: WatchDrawing[]; slowMotion?: WatchSlow[] }): Pick<ReportClip, "drawings" | "slowMotion"> {
  const drawings = (fx.drawings ?? [])
    .filter((d) => d.shapes.length > 0)
    .slice(0, REPORT_MAX_DRAWINGS)
    .map((d, i) => ({ id: `d${i + 1}`, at: d.at, hold: d.hold, shapes: d.shapes.slice(0, REPORT_MAX_SHAPES).map((s, j) => compactShape(s, `s${j + 1}`)), ...(d.stepped ? { stepped: true as const } : {}) }));
  const slowMotion = (fx.slowMotion ?? []).slice(0, REPORT_MAX_SLOWS).map((s, i) => ({ id: `w${i + 1}`, at: s.at, length: s.length, rate: s.rate }));
  return effectsOf(drawings, slowMotion);
}

/** A report player, with the photo key only when it is one of ours. */
function reportPlayer(p: Omit<ReportPlayer, "photoKey">, photoKey: string | undefined): ReportPlayer {
  const player: ReportPlayer = { id: p.id, name: p.name, number: p.number, teamName: p.teamName };
  if (photoKey && isPlayerPhotoKey(photoKey)) player.photoKey = photoKey;
  return player;
}

function statsOf(card: StatsCardSpec): ReportStats {
  const c = cardContent(card);
  return { context: c.context, cells: c.cells, asOf: card.asOf };
}

export function buildScoutingReport(input: BuildReportInput): BuiltReport {
  const { draft, playlist, eventByKey, now = new Date() } = input;
  const title = (input.title ?? draft.title ?? "").trim();
  const opponent = input.opponent === undefined ? draft.opponent : input.opponent;
  const customClips = input.customClips;
  const layout = deriveReportLayout(draft, playlist.items, eventByKey, { customClips });
  const missing: MissingClip[] = layout.missing.map((m) => ({ ...m, reason: m.clipId ? "no_clip" : "no_play" }));

  // The clips that make the page, to know whether it spans several games.
  const games = new Set<string>();
  for (const s of layout.sections) {
    for (const item of s.clips) if (item.r2Url && clipKeyFromUrl(item.r2Url)) games.add(item.matchId);
  }
  const multiGame = games.size > 1;

  let clipCount = 0;
  const clipKeys: string[] = [];

  const clipBlock = (item: ReportItem): ReportClip | null => {
    const key = itemKey(item);
    const clipKey = item.r2Url ? clipKeyFromUrl(item.r2Url) : null;
    if (!clipKey) {
      missing.push({ key, matchId: item.matchId, ...(item.type === "clip" ? { eventId: item.eventId } : { eventId: null, clipId: item.clipId }), reason: "not_shipped" });
      return null;
    }
    clipCount++;
    clipKeys.push(clipKey);
    const shared = {
      kind: "clip" as const,
      id: `c${clipCount}`,
      clipKey,
      posterKey: input.posters?.get(key) ?? null,
      game: multiGame ? (input.matchLabel?.(item.matchId) ?? null) : null,
      note: item.note?.trim() ? item.note.trim() : null,
      labels: [...(input.labelsByKey?.get(key) ?? [])].slice(0, 2),
    };
    if (item.type === "custom") {
      const clip = customClips!.get(item.clipId)!; // the layout placed it, so it was read
      return { ...shared, ...customClipWords(item, clip, item.r2Url!, input.gameFor?.(item.matchId)), ...reportEffects(customWatchEffects(item, item.r2Url!)) };
    }
    const event = eventByKey.get(key)!; // the layout placed it, so its play exists
    return {
      ...shared,
      label: eventLabel(event),
      type: event.type,
      subType: event.subType ?? "",
      made: !!event.isSuccessful,
      period: periodLabel(event.period),
      clock: formatGameClock(event.gameClockTime),
      ...reportEffects(clipWatchEffects(item, item.r2Url!)),
    };
  };

  const sections: ReportSection[] = [];
  let players = 0;
  const playerSection = (sec: NonNullable<(typeof layout.sections)[number]["section"]>, blocks: ReportBlock[]): ReportSection => ({
    id: `p${++players}`,
    kind: "player",
    player: reportPlayer(sectionPlayer(sec), input.photos?.get(sec.player.id)),
    note: sec.note.trim(),
    stats: sec.stats ? statsOf(sec.stats) : null,
    blocks,
  });
  const clipsOf = (items: readonly ReportItem[]): ReportBlock[] => items.flatMap((item) => clipBlock(item) ?? []);

  if (!draft.blocks) {
    // A draft from before sections: the report it always made.
    for (const s of layout.sections) {
      const blocks: ReportBlock[] = [];
      if (!s.section) {
        const intro = draft.intro.trim();
        if (intro) blocks.push({ kind: "text", text: intro });
      }
      blocks.push(...clipsOf(s.clips));
      if (!s.section) {
        // The layout lists the team only when it has an intro or clips; with every clip unshipped it would be empty.
        if (blocks.length > 0) sections.push({ id: "team", kind: "team", player: null, note: "", stats: null, blocks });
        continue;
      }
      sections.push(playerSection(s.section, blocks));
    }
  } else {
    let custom = 0;
    for (const s of layout.sections) {
      if (s.hidden) continue;
      if (s.section) {
        sections.push(playerSection(s.section, clipsOf(s.clips)));
        continue;
      }
      const block = s.block!;
      const blocks: ReportBlock[] = [];
      if (block.kind === "keys") {
        const items = keyLines(block.text);
        if (items.length > 0) blocks.push({ kind: "keys", items });
      } else if (block.kind === "profile") {
        const profile = input.season?.profile;
        if (profile && profile.rows.length > 0) blocks.push({ kind: "profile", ...profile });
      } else if (block.kind === "games") {
        const rows = input.season?.games;
        if (rows && rows.length > 0) blocks.push({ kind: "games", rows });
      } else {
        const text = block.text?.trim();
        if (text) blocks.push({ kind: "text", text });
      }
      blocks.push(...clipsOf(s.clips));
      if (blocks.length === 0) continue;
      const kind = block.kind as Exclude<ReportBlockKind, "players">;
      sections.push({
        id: kind === "custom" ? `x${++custom}` : kind,
        kind,
        ...(kind === "custom" ? { title: block.title?.trim() || reportSectionTitle("custom") } : {}),
        player: null,
        note: "",
        stats: null,
        blocks,
      });
    }
  }

  const report: ScoutingReport = {
    v: SCOUTING_REPORT_VERSION,
    header: {
      title,
      opponent: opponent?.trim() ? opponent.trim() : null,
      preparedAt: now.toISOString(),
      players,
      clips: clipCount,
      attribution: input.attribution ?? true,
      ...(draft.blocks && draft.intro.trim() ? { intro: draft.intro.trim() } : {}),
      ...(draft.game?.at ? { game: { at: draft.game.at, home: draft.game.home } } : {}),
    },
    sections,
  };
  return { report, contentKey: reportContentKey(report), clipKeys, missing };
}

/**
 * A coach's own clip as the report names it: its name, else its key play's
 * kind ("3PT made", custom-clip.ts keyPlayOf), coloured as that play is,
 * else "Clip" (its labels are the coach's own words, never its title); and
 * where it is in the game, dated as a play is: its key play's period and
 * clock, else where its file ends, read through the game's plays and the
 * clock's whistles as the players' list reads it (watch-queue's
 * gameMomentAt): the period and the clock, the period alone where the clock
 * can't be read, neither without a synced game. Only a clip without a key
 * play is marked as the coach's own (CUSTOM_REPORT_CLIP_TYPE): one with a
 * key play reads as that play.
 */
export function customClipWords(
  item: Parameters<typeof customItemWindow>[0],
  clip: CustomClip,
  r2Url: string | undefined,
  game: WatchGame | undefined,
): Pick<ReportClip, "label" | "type" | "subType" | "made" | "period" | "clock"> {
  const key = keyPlayOf(clip, game?.events);
  if (key) {
    return {
      label: customClipTitle(clip, eventLabel(key)),
      type: key.type,
      subType: key.subType ?? "",
      made: !!key.isSuccessful,
      period: periodLabel(key.period),
      clock: formatGameClock(key.gameClockTime),
    };
  }
  const end = (r2Url ? shippedCustomWindow(r2Url)?.end : undefined) ?? customItemWindow(item, clip, game?.events ?? [], game?.syncPoint).end;
  const at = gameMomentAt(game, end);
  return {
    label: customClipTitle(clip),
    type: CUSTOM_REPORT_CLIP_TYPE,
    subType: "",
    made: false,
    period: at ? periodLabel(at.period) : "",
    clock: at && at.clock !== null ? clockWords(at.clock).padStart(5, "0") : "",
  };
}

/** Whether a report's clip is a coach's own (not a play's). */
export const isCustomReportClip = (clip: Pick<ReportClip, "type">): boolean => clip.type === CUSTOM_REPORT_CLIP_TYPE;

/**
 * A clip's effects for the content key, in a fixed form: each shape by its
 * fields in order (drawingShapeKey), never by JSON.stringify, since jsonb
 * hands the coach's drawings back with its own key order. Nothing for a clip
 * without effects, so its key is what it was before clips had them.
 */
function effectsKeyOf(b: ReportClip): { d?: string; w?: string } {
  return {
    ...(b.drawings?.length ? { d: b.drawings.map((d) => `${d.at}@${d.hold}${d.stepped ? "+" : ""}:${d.shapes.map(drawingShapeKey).join(",")}`).join("/") } : {}),
    ...(b.slowMotion?.length ? { w: b.slowMotion.map((s) => `${s.at}+${s.length}@${s.rate}`).join(",") } : {}),
  };
}

/**
 * What the playlist says, as a hash: the sections and what is in them, not
 * when the report was made, which poster frames it uses (posters are re-cut on
 * every publish), when the numbers were read, or the share sheet's own fields
 * (the title, the opponent and the footer mark are the coach's to set when
 * publishing, not the playlist's). A coach sees "up to date" while the playlist
 * still builds the same report.
 */
/**
 * A clip's event name as the key reads it: the title case event names had before they took the chips'
 * sentence case (2026-11-23). The name follows from the play alone, so the change says nothing about the
 * report, and a report shared before it stays up to date.
 */
const KEYED_EVENT_LABEL: Readonly<Record<string, string>> = {
  "2PT made": "2PT Made",
  "2PT miss": "2PT Miss",
  "3PT made": "3PT Made",
  "3PT miss": "3PT Miss",
  "FT made": "FT Made",
  "FT miss": "FT Miss",
  "Inbound play": "Inbound Play",
  "Off. rebound": "Off Rebound",
  "Def. rebound": "Def Rebound",
  "Bad pass": "Bad Pass",
  "Ball handling": "Ball Handling",
  "Shot clock": "Shot Clock",
  "Out of bounds": "Out of Bounds",
  "Foul drawn": "Foul Drawn",
};

export function reportContentKey(report: ScoutingReport): string {
  const stable = {
    // The summary and a section's kind and name only where a report has them, so one from before sections keeps its key.
    ...(report.header.intro ? { in: report.header.intro } : {}),
    // The game only where a report has one, so every report from before keeps its key.
    ...(report.header.game ? { gm: report.header.game } : {}),
    s: report.sections.map((s) => ({
      i: s.id,
      ...(s.kind !== "team" && s.kind !== "player" ? { kd: s.kind, t: s.title ?? null } : {}),
      p: s.player,
      n: s.note,
      st: s.stats ? { c: s.stats.context, v: s.stats.cells } : null,
      b: s.blocks.map((b) => {
        switch (b.kind) {
          case "clip":
            return { k: b.clipKey, n: b.note, l: b.labels, g: b.game, y: KEYED_EVENT_LABEL[b.label] ?? b.label, q: b.period, c: b.clock, ...effectsKeyOf(b) };
          case "text":
            return { x: b.text };
          case "stats":
            return { h: b.heading, v: b.stats.cells, c: b.stats.context };
          case "keys":
            return { ky: b.items };
          case "profile":
            return { pf: [b.context, b.rows, b.lines] };
          case "games":
            return { gm: b.rows };
        }
      }),
    })),
  };
  return cyrb53(`r1|${JSON.stringify(stable)}`);
}

// ---------------------------------------------------------------------------
// Reading a stored report
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

function parseStats(raw: unknown): ReportStats | null {
  if (!isObj(raw) || !Array.isArray(raw.cells)) return null;
  const cells: ReportCell[] = [];
  for (const c of raw.cells) {
    if (isObj(c) && typeof c.value === "string" && typeof c.label === "string") cells.push({ value: c.value, label: c.label });
  }
  return { context: str(raw.context), cells, asOf: str(raw.asOf) };
}

const effectsOf = (drawings: WatchDrawing[], slowMotion: WatchSlow[]): Pick<ReportClip, "drawings" | "slowMotion"> => ({
  ...(drawings.length ? { drawings } : {}),
  ...(slowMotion.length ? { slowMotion } : {}),
});
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const inFile = (v: unknown): v is number => finite(v) && v >= 0 && v <= MAX_FILE_SECONDS;

/** A clip's drawings as the page can draw them: in time order, each shape checked, holds and counts held to their limits, ids given afresh. */
function parseDrawings(raw: unknown): WatchDrawing[] {
  if (!Array.isArray(raw)) return [];
  const read: Omit<WatchDrawing, "id">[] = [];
  for (const d of raw) {
    if (!isObj(d) || !inFile(d.at) || !finite(d.hold) || !Array.isArray(d.shapes)) continue;
    const shapes: DrawingShape[] = [];
    for (const s of d.shapes) {
      if (shapes.length >= REPORT_MAX_SHAPES) break;
      const shape = parseDrawingShape(s, `s${shapes.length + 1}`);
      if (shape) shapes.push(shape);
    }
    if (shapes.length > 0) read.push({ at: d.at, hold: Math.min(HOLD_MAX, Math.max(HOLD_MIN, d.hold)), shapes, ...(d.stepped === true ? { stepped: true as const } : {}) });
  }
  return read
    .sort((a, b) => a.at - b.at)
    .slice(0, REPORT_MAX_DRAWINGS)
    .map((d, i) => ({ id: `d${i + 1}`, ...d }));
}

/** A clip's slow-motion sections as the players take them: a rate they have, long enough to play, at most the editor's longest. */
function parseSlows(raw: unknown): WatchSlow[] {
  if (!Array.isArray(raw)) return [];
  const read: Omit<WatchSlow, "id">[] = [];
  for (const s of raw) {
    if (!isObj(s) || !inFile(s.at) || !finite(s.length) || s.length < MIN_SLOW_SECONDS) continue;
    const rate = SLOW_RATES.find((r) => r === s.rate);
    if (rate !== undefined) read.push({ at: s.at, length: Math.min(s.length, SLOW_MAX_LENGTH), rate });
  }
  return read
    .sort((a, b) => a.at - b.at)
    .slice(0, REPORT_MAX_SLOWS)
    .map((s, i) => ({ id: `w${i + 1}`, ...s }));
}

function parseBlock(raw: unknown): ReportBlock | null {
  if (!isObj(raw)) return null;
  if (raw.kind === "clip") {
    if (typeof raw.clipKey !== "string" || !REPORT_CLIP_KEY.test(raw.clipKey)) return null;
    const poster = typeof raw.posterKey === "string" && REPORT_POSTER_KEY.test(raw.posterKey) ? raw.posterKey : null;
    return {
      kind: "clip",
      id: str(raw.id),
      clipKey: raw.clipKey,
      posterKey: poster,
      label: str(raw.label),
      type: str(raw.type),
      subType: str(raw.subType),
      made: raw.made === true,
      period: str(raw.period),
      clock: str(raw.clock),
      game: strOrNull(raw.game),
      note: strOrNull(raw.note),
      labels: Array.isArray(raw.labels) ? raw.labels.filter((l): l is string => typeof l === "string").slice(0, 2) : [],
      ...effectsOf(parseDrawings(raw.drawings), parseSlows(raw.slowMotion)),
    };
  }
  if (raw.kind === "text") return typeof raw.text === "string" && raw.text.trim() ? { kind: "text", text: raw.text } : null;
  if (raw.kind === "stats") {
    const stats = parseStats(raw.stats);
    return stats ? { kind: "stats", heading: str(raw.heading), stats } : null;
  }
  if (raw.kind === "keys") {
    const items = Array.isArray(raw.items) ? raw.items.filter((i): i is string => typeof i === "string" && i.trim() !== "").slice(0, 20) : [];
    return items.length > 0 ? { kind: "keys", items } : null;
  }
  if (raw.kind === "profile") {
    const rows: ReportProfileRow[] = [];
    for (const r of Array.isArray(raw.rows) ? raw.rows.slice(0, 12) : []) {
      if (!isObj(r) || typeof r.label !== "string") continue;
      rows.push({ label: r.label, own: str(r.own), ownPlace: strOrNull(r.ownPlace), allowed: str(r.allowed), allowedPlace: strOrNull(r.allowedPlace) });
    }
    const lines = Array.isArray(raw.lines) ? raw.lines.filter((l): l is string => typeof l === "string").slice(0, 6) : [];
    return rows.length > 0 ? { kind: "profile", context: str(raw.context), rows, lines } : null;
  }
  if (raw.kind === "games") {
    const rows: ReportGameRow[] = [];
    for (const r of Array.isArray(raw.rows) ? raw.rows.slice(0, 60) : []) {
      if (!isObj(r) || typeof r.opponent !== "string") continue;
      rows.push({ date: str(r.date), opponent: r.opponent, home: r.home === true, result: strOrNull(r.result) });
    }
    return rows.length > 0 ? { kind: "games", rows } : null;
  }
  return null;
}

const SECTION_KINDS: readonly ReportSectionKind[] = ["team", "player", "keys", "actions", "profile", "games", "custom"];

/**
 * A stored report as the page can safely draw it, or null when it isn't one
 * this build reads. The database checks a report's size and clip keys when it
 * is published, nothing more, so the page re-checks the shapes it uses and
 * drops what doesn't fit (a block it can't read, a poster that isn't ours).
 */
export function parseScoutingReport(raw: unknown): ScoutingReport | null {
  if (!isObj(raw) || raw.v !== SCOUTING_REPORT_VERSION || !isObj(raw.header) || !Array.isArray(raw.sections)) return null;
  const sections: ReportSection[] = [];
  for (const s of raw.sections) {
    if (!isObj(s) || !SECTION_KINDS.includes(s.kind as ReportSectionKind) || !Array.isArray(s.blocks)) continue;
    const kind = s.kind as ReportSectionKind;
    const p = s.player;
    const player: ReportPlayer | null =
      s.kind === "player" && isObj(p) && typeof p.name === "string"
        ? reportPlayer(
            { id: str(p.id), name: p.name, number: strOrNull(p.number), teamName: str(p.teamName) },
            typeof p.photoKey === "string" ? p.photoKey : undefined,
          )
        : null;
    if (s.kind === "player" && !player) continue;
    sections.push({
      id: str(s.id, `s${sections.length + 1}`),
      kind,
      ...(kind === "custom" ? { title: str(s.title).slice(0, 60) || reportSectionTitle("custom") } : {}),
      player,
      note: str(s.note),
      stats: s.stats == null ? null : parseStats(s.stats),
      blocks: s.blocks.map(parseBlock).filter((b): b is ReportBlock => b !== null),
    });
  }
  const h = raw.header;
  const clips = sections.reduce((n, s) => n + s.blocks.filter((b) => b.kind === "clip").length, 0);
  return {
    v: SCOUTING_REPORT_VERSION,
    header: {
      title: str(h.title),
      opponent: strOrNull(h.opponent),
      preparedAt: str(h.preparedAt),
      players: sections.filter((s) => s.kind === "player").length,
      clips,
      attribution: h.attribution !== false,
      ...(typeof h.intro === "string" && h.intro.trim() ? { intro: h.intro } : {}),
      ...(isObj(h.game) && typeof h.game.at === "string" && !Number.isNaN(Date.parse(h.game.at))
        ? { game: { at: h.game.at, home: h.game.home === true } }
        : {}),
    },
    sections,
  };
}

/** A title the database accepts: trimmed, at most REPORT_TITLE_MAX characters. */
export function clampReportTitle(title: string): string {
  return title.trim().slice(0, REPORT_TITLE_MAX);
}

/**
 * Whether a shared report says something other than the report does now: its
 * content (reportContentKey), or its title. The title is not in the content
 * key, so a rename since sharing is compared here, as the database stores it
 * (clamped, then trimmed again).
 */
export function changedSinceSharing(shared: { contentKey: string; title: string }, now: { contentKey: string; title: string }): boolean {
  return shared.contentKey !== now.contentKey || shared.title !== clampReportTitle(now.title).trim();
}

// ---------------------------------------------------------------------------
// The share sheet's preview
// ---------------------------------------------------------------------------

/** One section as the share sheet lists it. */
export interface OutlineRow {
  id: string;
  /** "#7 Alva Berg", or "Team". */
  label: string;
  clips: number;
  note: boolean;
  stats: boolean;
}

/**
 * What the share sheet previews: a row per section, counting the clips the
 * playlist holds whether or not their files are hosted yet (Generate prepares
 * those; the built report leaves them out until it has). The Team row shows
 * when it has clips or an intro; a player's row always, empty or not.
 */
export function reportOutline(
  draft: ReportDraft,
  items: readonly PlaylistItem[],
  eventByKey: ReadonlyMap<string, PlayByPlayEvent>,
  customClips?: ReportCustomClips,
): OutlineRow[] {
  let players = 0;
  return deriveReportLayout(draft, items, eventByKey, { customClips })
    .sections.filter((s) => !s.hidden)
    .map((s) => {
      if (s.section) {
        return { id: `p${++players}`, label: sectionLabel(sectionPlayer(s.section)), clips: s.clips.length, note: s.section.note.trim().length > 0, stats: s.section.stats !== null };
      }
      if (!draft.blocks) return { id: "team", label: "Team", clips: s.clips.length, note: draft.intro.trim().length > 0, stats: false };
      const b = s.block!;
      const kind = b.kind as Exclude<ReportBlockKind, "players">;
      return { id: b.id, label: reportSectionTitle(kind, b.title), clips: s.clips.length, note: !!b.text?.trim(), stats: kind === "profile" || kind === "games" };
    });
}

// ---------------------------------------------------------------------------
// The page's jump bar
// ---------------------------------------------------------------------------

/** The page shows its jump bar from this many sections (the Team section counts). */
export const JUMP_BAR_MIN_SECTIONS = 3;

function lastName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts[parts.length - 1] || name;
}

/** One chip per section, in page order: a player's as "#7 Berg" (number when known, last name), the others by name ("Keys", "Team"). */
export function reportJumpItems(sections: readonly ReportSection[]): { id: string; label: string }[] {
  return sections.map((s) => ({
    id: s.id,
    label: s.player ? [s.player.number ? `#${s.player.number}` : null, lastName(s.player.name)].filter(Boolean).join(" ") : reportSectionTitle(s.kind, s.title),
  }));
}
