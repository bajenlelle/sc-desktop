/**
 * A highlight project: the video a player or coach is making, kept as one
 * document (`highlight_projects.content`, migration 20261202100000) that the
 * desktop's Highlights editor saves as it goes and opens again later.
 *
 * Its own model, not a playlist: a playlist holds a play once and cuts a clip
 * around it, while a highlight cuts any stretch of a game, splits it and
 * plays it twice. So every clip is a stretch of its game's video, `in` to
 * `out` in absolute source seconds, and everything on it (the 9:16 pan, slow
 * sections, held frames, text) is in source seconds too: a split is two
 * copies with other ends, and a move changes nothing on the clip.
 *
 * Source seconds move when a game's sync is fixed. Each clip remembers the
 * play it was cut around and where that play was (`anchorAt`), and
 * `rebaseProject` moves the clip and all on it with the play.
 *
 * Suggestions are applied once, when the project is made (`createProject`);
 * nothing later puts them back over what the user did.
 *
 * Pure. The desktop keeps the document, its history and its saves
 * (apps/desktop/src/lib/use-highlight-project.ts).
 */
import type { PlayByPlayEvent, SyncPoint } from "../types/match";
import type { ClipDrawing } from "./clip-drawing";
import { computeVideoTime } from "./clip-timing";
import { playClock } from "./events";
import type { SlowRate, SlowSection } from "./clip-timeline";
import { shiftKeyframes, type CropKeyframe } from "./crop-path";
import { candidateWindow, eventWindow, type SubjectPlay, type Who } from "./highlight-games";
import { highlightOrder, pickHighlights, type HighlightCandidate } from "./highlight-picks";
import { buildSequence, type SequenceItem } from "./highlight-sequence";
import { fitZoom, type ZoomSection } from "./highlight-zoom";
import type { StatsCardSpec } from "./stats-card";

export const HIGHLIGHT_PROJECT_VERSION = 1;
/** The table's checks (20261202100000): what a save may send. */
export const HIGHLIGHT_PROJECT_MAX_BYTES = 524288;
export const HIGHLIGHT_PROJECT_MAX_ITEMS = 200;

export type HighlightFormat = "9:16" | "16:9";
/** "custom": a video made from a playlist's clips (2026-12-05), not a suggestion of anyone's plays. */
export type HighlightPreset = "game_recap" | "single_play" | "mix" | "recruiting" | "team_recap" | "potg" | "custom";

/** Whose plays: one player's, a team's, or (a video made from a playlist) any clips, of either team. */
export type HighlightSubject =
  | { kind: "player"; personKey: string; name: string; number: string | null; teamName: string | null }
  | { kind: "team"; teamName: string; leagueTeamId?: string }
  | { kind: "clips" };

/** Where a project came from when it wasn't suggested: the playlist its clips were copied from. */
export interface ProjectOrigin {
  kind: "playlist";
  id: string;
  name: string;
}

/** A game the project cuts from. `sourceGameId` finds it again after a merge into a club or a re-import. */
export interface ProjectGame {
  matchId: string;
  sourceGameId?: string;
  title: string;
  date: string;
}

export interface ClipSource {
  matchId: string;
  /** The suggestion it came from (`HighlightCandidate.key`); null for a stretch the user cut. */
  playKey: string | null;
  eventIds: number[];
  /** The play the clip's times follow when the game's sync changes. */
  anchorEventId: number | null;
  /** Where that play was in the video when the clip's times were last set. */
  anchorAt: number | null;
  /**
   * The coach's own clip (custom_clips, custom-clip.ts) this stretch is: saved when it was cut from the game in the
   * editor, or the playlist row's clip it was copied from (projectFromPlaylist). A reference only: the highlight
   * keeps its own `in`/`out` and anchor, a trim here doesn't change the saved clip, and the saved clip may since
   * have been deleted. Left out on plays and on older documents.
   */
  customClipId?: string;
}

export type ClipCrop =
  /** Waiting for the framing: shown and exported centred meanwhile. */
  | { mode: "pending" }
  | { mode: "auto"; keyframes: CropKeyframe[]; check?: boolean; shotMissing?: boolean }
  | { mode: "manual"; keyframes: CropKeyframe[] }
  /** The middle of the frame: framing switched off, failed, or the user's choice. */
  | { mode: "centre"; reason?: "off" | "failed" };

export interface ClipText {
  id: string;
  role: "hook" | "label" | "text";
  text: string;
  sub?: string;
  /** Absolute source seconds; left out = the whole clip. */
  from?: number;
  to?: number;
  pos: "top" | "middle" | "lower";
}

/** The graphic over a clip: the play's label ("Q1 05:43 ● 2PT made 13–15"), the hook (name and stats), or none. */
export type ClipGraphic = "none" | "label" | "hook";

export interface HighlightClipItem {
  kind: "clip";
  id: string;
  source: ClipSource;
  in: number;
  out: number;
  /** The user set the ends: the framing never tightens them again. */
  trimmed?: boolean;
  crop: ClipCrop;
  slows?: SlowSection[];
  drawings?: ClipDrawing[];
  /** The key moment again, slowed; `muted` plays it without the game's sound (otherwise slowed and deeper). */
  replay?: { from: number; to: number; rate: SlowRate; muted?: boolean };
  /** Stretches zoomed in on a point (highlight-zoom.ts), in source seconds, apart from each other. */
  zooms?: ZoomSection[];
  texts?: ClipText[];
  /** The kind's own hook or label left off this clip (older documents; `graphic` "none" now). */
  hideAuto?: boolean;
  /** What's drawn over the clip: the play's label, the player's name and stats, or nothing. Left out: the kind's choice. */
  graphic?: ClipGraphic;
  /** 0..1, 1 when left out. */
  volume?: number;
  muted?: boolean;
}

export type HighlightCard =
  | { type: "intro"; fields: { name: string; number?: string; position?: string; height?: string; year?: string; team?: string; contact?: string; photoKey?: string } }
  | { type: "end"; line: string }
  | { type: "text"; text: string }
  | { type: "image"; path: string }
  | { type: "stats"; spec: StatsCardSpec }
  | { type: "potg"; name: string; result: string; line: string; logoUrl?: string; photoKey?: string }
  /** A game's result: the teams and the final score, the subject's team marked when it's a team's video. */
  | { type: "result"; home: string; away: string; score: string; ours?: "home" | "away" };

export interface HighlightCardItem {
  kind: "card";
  id: string;
  seconds: number;
  card: HighlightCard;
}

export type HighlightItem = HighlightClipItem | HighlightCardItem;

export interface HighlightMusic {
  path: string;
  name: string;
  durationMs: number;
  /** Where in the song it starts playing, seconds of the song. */
  offset: number;
  /** Where in the video the song starts, seconds of the video; from the start when not set. */
  at?: number;
  /** Where in the video it stops; at the video's end when not set (it follows the video as clips come and go). */
  until?: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  duckGame: boolean;
}

export interface HighlightProjectDoc {
  v: 1;
  format: HighlightFormat;
  preset: HighlightPreset;
  subject: HighlightSubject;
  games: ProjectGame[];
  items: HighlightItem[];
  music: HighlightMusic | null;
  audio: { gameVolume: number };
  transitions: "cut" | "fade";
  /** What the length meter aims at, seconds. */
  targetSeconds: number;
  /** Labels on the plays after the first, when the user chose; otherwise the kind of video decides. */
  labels?: boolean;
  /** The playlist it was made from, if it was. */
  origin?: ProjectOrigin;
}

export interface PresetDefaults {
  format: HighlightFormat;
  targetSeconds: number;
  /** How many plays the suggestion puts in. */
  min: number;
  max: number;
  /** One game, or as many as the user picks. */
  games: "one" | "many";
}

export const PRESETS: Record<HighlightPreset, PresetDefaults> = {
  game_recap: { format: "9:16", targetSeconds: 30, min: 4, max: 10, games: "one" },
  single_play: { format: "9:16", targetSeconds: 10, min: 1, max: 1, games: "one" },
  mix: { format: "9:16", targetSeconds: 60, min: 6, max: 18, games: "many" },
  recruiting: { format: "16:9", targetSeconds: 180, min: 12, max: 40, games: "many" },
  team_recap: { format: "9:16", targetSeconds: 45, min: 5, max: 12, games: "one" },
  potg: { format: "9:16", targetSeconds: 20, min: 3, max: 5, games: "one" },
  // No suggestion and no length to aim at: the clips are the playlist's.
  custom: { format: "16:9", targetSeconds: 0, min: 0, max: 0, games: "many" },
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** Smaller moves of a play than this are the sync's own rounding, not a change. */
const REBASE_MIN = 0.05;

// ── making one ──

/** A game as the suggestions see it: the project's record of it, its sync, and its plays to suggest in game order. */
export interface ProjectGameInput {
  game: ProjectGame;
  syncPoint: SyncPoint | undefined;
  candidates: HighlightCandidate[];
  /** The subject's line in the game ("22 pts · 6 reb", "Won 78–60"): what a Player of the game card says. */
  line?: string;
  /** The game's teams and final score ("78–60", home first), for a result card. */
  result?: { home: string; away: string; score: string | null };
}

/** A clip around a suggested play, or null when the game's sync can't place it. */
export function clipFromCandidate(c: HighlightCandidate, sync: SyncPoint | undefined, framing: boolean, id: string): HighlightClipItem | null {
  const window = candidateWindow(c, sync);
  const at = sync ? computeVideoTime(c.anchor, sync) : null;
  if (!window || at == null) return null;
  return {
    kind: "clip",
    id,
    source: { matchId: c.matchId, playKey: c.key, eventIds: c.events.map((e) => e.eventId), anchorEventId: c.anchor.eventId, anchorAt: r3(at) },
    in: r3(window.start),
    out: r3(window.end),
    crop: framing ? { mode: "pending" } : { mode: "centre", reason: "off" },
  };
}

/**
 * A clip around any play of the subject's: a suggestion is framed (when `framing`), an assist or a rebound starts
 * centred (the framing follows a shooter).
 */
export function clipFromPlay(p: SubjectPlay, sync: SyncPoint | undefined, framing: boolean, id: string): HighlightClipItem | null {
  if (p.candidate) return clipFromCandidate(p.candidate, sync, framing, id);
  const window = eventWindow(p.anchor, sync);
  const at = sync ? computeVideoTime(p.anchor, sync) : null;
  if (!window || at == null) return null;
  return {
    kind: "clip",
    id,
    source: { matchId: p.matchId, playKey: p.key, eventIds: [p.anchor.eventId], anchorEventId: p.anchor.eventId, anchorAt: r3(at) },
    in: r3(window.start),
    out: r3(window.end),
    crop: { mode: "centre" },
  };
}

/** A stretch of a game the user cut by hand, following the play nearest it when the game's sync changes. */
export function customClip(
  matchId: string,
  start: number,
  end: number,
  nearest: { eventId: number; at: number } | null,
  id: string,
): HighlightClipItem {
  return {
    kind: "clip",
    id,
    source: { matchId, playKey: null, eventIds: [], anchorEventId: nearest?.eventId ?? null, anchorAt: nearest ? r3(nearest.at) : null },
    in: r3(Math.min(start, end)),
    out: r3(Math.max(start, end)),
    trimmed: true,
    crop: { mode: "centre" },
  };
}

/**
 * A new project with the preset's suggestion on its timeline: the best plays
 * of the games (oldest game first), best first and the second best last.
 * A team recap keeps the game's order and ends on the result; a player of the
 * game opens on their card; a recruiting tape on who the player is.
 * `framing` false starts every clip centred instead of waiting for framing.
 */
export function createProject(args: {
  preset: HighlightPreset;
  subject: HighlightSubject;
  games: ProjectGameInput[];
  framing: boolean;
  newId: () => string;
}): HighlightProjectDoc {
  const defaults = PRESETS[args.preset];
  const games = [...args.games].sort((a, b) => (a.game.date < b.game.date ? -1 : a.game.date > b.game.date ? 1 : 0));
  const syncOf = new Map(games.map((g) => [g.game.matchId, g.syncPoint]));
  const placeable = games.flatMap((g) => g.candidates.filter((c) => candidateWindow(c, g.syncPoint)));
  const keys = pickHighlights(placeable, { targetSeconds: defaults.targetSeconds, min: defaults.min, max: defaults.max });
  const picked = placeable.filter((c) => keys.has(c.key));
  const ordered = args.preset === "team_recap" ? picked : highlightOrder(picked);
  const clips = ordered.flatMap((c) => clipFromCandidate(c, syncOf.get(c.matchId), args.framing, args.newId()) ?? []);
  const first = games[0];
  const items: HighlightItem[] = [...clips];
  if (args.preset === "recruiting" && args.subject.kind === "player") items.unshift(introCard(args.subject, args.newId()));
  if (args.preset === "potg" && args.subject.kind === "player" && first) items.unshift(potgCard(args.subject, first, args.newId()));
  if (args.preset === "team_recap" && first?.result?.score) items.push(resultCard(first.result, args.subject, args.newId()));
  return {
    v: HIGHLIGHT_PROJECT_VERSION,
    format: defaults.format,
    preset: args.preset,
    subject: args.subject,
    games: games.map((g) => g.game),
    items,
    music: null,
    audio: { gameVolume: 1 },
    transitions: "cut",
    targetSeconds: defaults.targetSeconds,
  };
}

// ── edits ──

function mapClip(doc: HighlightProjectDoc, id: string, change: (clip: HighlightClipItem) => HighlightClipItem): HighlightProjectDoc {
  let changed = false;
  const items = doc.items.map((i) => {
    if (i.id !== id || i.kind !== "clip") return i;
    const next = change(i);
    if (next !== i) changed = true;
    return next;
  });
  return changed ? { ...doc, items } : doc;
}

/** The clip put in at `index` (the end when left out). */
export function addClip(doc: HighlightProjectDoc, clip: HighlightItem, index?: number): HighlightProjectDoc {
  const items = [...doc.items];
  items.splice(index === undefined ? items.length : Math.max(0, Math.min(index, items.length)), 0, clip);
  return { ...doc, items };
}

export function removeItem(doc: HighlightProjectDoc, id: string): HighlightProjectDoc {
  const items = doc.items.filter((i) => i.id !== id);
  return items.length === doc.items.length ? doc : { ...doc, items };
}

/** The shortest a clip may be, seconds. */
export const MIN_CLIP_SECONDS = 1;

/** The clip's ends moved by the user: kept at least MIN_CLIP_SECONDS apart and not before the video's start. */
export function trimClip(doc: HighlightProjectDoc, id: string, ends: { in?: number; out?: number }): HighlightProjectDoc {
  return mapClip(doc, id, (c) => {
    let start = Math.max(0, ends.in ?? c.in);
    let end = ends.out ?? c.out;
    if (end - start < MIN_CLIP_SECONDS) {
      if (ends.in !== undefined && ends.out === undefined) start = end - MIN_CLIP_SECONDS;
      else end = start + MIN_CLIP_SECONDS;
    }
    start = r3(Math.max(0, start));
    end = r3(Math.max(end, start + MIN_CLIP_SECONDS));
    return start === c.in && end === c.out ? c : { ...c, in: start, out: end, trimmed: true };
  });
}

/** A clip's frame held for a drawing, put in or replaced (by id). */
export function upsertDrawing(doc: HighlightProjectDoc, id: string, drawing: ClipDrawing): HighlightProjectDoc {
  return mapClip(doc, id, (c) => {
    const rest = (c.drawings ?? []).filter((d) => d.id !== drawing.id);
    return { ...c, drawings: [...rest, drawing].sort((a, b) => a.t - b.t) };
  });
}

export function removeDrawing(doc: HighlightProjectDoc, id: string, drawingId: string): HighlightProjectDoc {
  return mapClip(doc, id, (c) => {
    const drawings = (c.drawings ?? []).filter((d) => d.id !== drawingId);
    return drawings.length === (c.drawings ?? []).length ? c : { ...c, drawings };
  });
}

/** An effect on a clip: slow motion, a frame held with a drawing, or a zoom. */
export type EffectKind = "slow" | "freeze" | "zoom";

/** Removes one effect from its clip. */
export function removeEffect(doc: HighlightProjectDoc, clipId: string, kind: EffectKind, effectId: string): HighlightProjectDoc {
  if (kind === "freeze") return removeDrawing(doc, clipId, effectId);
  if (kind === "zoom") return setZoom(doc, clipId, effectId, null);
  return mapClip(doc, clipId, (c) => {
    const slows = (c.slows ?? []).filter((x) => x.id !== effectId);
    return slows.length === (c.slows ?? []).length ? c : { ...c, slows };
  });
}

/**
 * A copy of one effect next to it, under `copyId`: right after it where there's room (the same length, or what
 * room there is), else right before; a held frame half a second later. The same document when there's no room.
 */
export function duplicateEffect(doc: HighlightProjectDoc, clipId: string, kind: EffectKind, effectId: string, copyId: string): HighlightProjectDoc {
  const clip = doc.items.find((i): i is HighlightClipItem => i.kind === "clip" && i.id === clipId);
  if (!clip) return doc;
  const GAP = 0.1;
  /** Where a copy `len` long goes among `taken` stretches: after `[a, b]` if it fits, else before. */
  const place = (a: number, b: number, len: number, minLen: number, taken: [number, number][]): [number, number] | null => {
    const nextStart = Math.min(clip.out, ...taken.filter(([s]) => s >= b).map(([s]) => s));
    if (nextStart - (b + GAP) >= minLen) return [r3(b + GAP), r3(Math.min(nextStart, b + GAP + len))];
    const prevEnd = Math.max(clip.in, ...taken.filter(([, e]) => e <= a).map(([, e]) => e));
    if (a - GAP - prevEnd >= minLen) return [r3(Math.max(prevEnd, a - GAP - len)), r3(a - GAP)];
    return null;
  };
  if (kind === "zoom") {
    const z = (clip.zooms ?? []).find((x) => x.id === effectId);
    if (!z) return doc;
    const spot = place(z.from, z.to, z.to - z.from, 0.5, (clip.zooms ?? []).filter((x) => x.id !== z.id).map((x) => [x.from, x.to]));
    return spot ? setZoom(doc, clipId, copyId, { ...z, id: copyId, from: spot[0], to: spot[1] }) : doc;
  }
  if (kind === "slow") {
    const sl = (clip.slows ?? []).find((x) => x.id === effectId);
    if (!sl) return doc;
    const spot = place(sl.t, sl.t + sl.length, sl.length, 0.5, (clip.slows ?? []).filter((x) => x.id !== sl.id).map((x) => [x.t, x.t + x.length]));
    return spot ? setSlows(doc, clipId, [...(clip.slows ?? []), { ...sl, id: copyId, t: spot[0], length: r3(spot[1] - spot[0]) }]) : doc;
  }
  const d = (clip.drawings ?? []).find((x) => x.id === effectId);
  if (!d) return doc;
  const t = d.t + 0.5 <= clip.out - 0.1 ? d.t + 0.5 : d.t - 0.5;
  if (t < clip.in) return doc;
  return upsertDrawing(doc, clipId, { ...d, id: copyId, t: r3(t), shapes: d.shapes.map((sh) => ({ ...sh })) });
}

export function setSlows(doc: HighlightProjectDoc, id: string, slows: SlowSection[]): HighlightProjectDoc {
  return mapClip(doc, id, (c) => ({ ...c, slows: [...slows].sort((a, b) => a.t - b.t) }));
}

/** A replay's length when it's added, seconds of the game. */
export const REPLAY_DEFAULT_SECONDS = 2;

/** The moment a replay shows by default: the two seconds up to just after the play, inside the clip. */
export function defaultReplay(clip: HighlightClipItem): { from: number; to: number; rate: SlowRate } {
  const len = Math.min(REPLAY_DEFAULT_SECONDS, clip.out - clip.in);
  const end = Math.min(clip.out, Math.max(clip.in + len, (clip.source.anchorAt ?? clip.out) + 0.3));
  return { from: r3(end - len), to: r3(end), rate: 0.5 };
}

/** A zoom put in or changed (kept inside the clip and off its others), or taken out with `null`. */
export function setZoom(doc: HighlightProjectDoc, clipId: string, zoomId: string, zoom: ZoomSection | null): HighlightProjectDoc {
  return mapClip(doc, clipId, (c) => {
    const rest = (c.zooms ?? []).filter((z) => z.id !== zoomId);
    if (!zoom) {
      if (rest.length === (c.zooms ?? []).length) return c;
      if (rest.length === 0) {
        const { zooms: _gone, ...clip } = c;
        return clip;
      }
      return { ...c, zooms: rest };
    }
    const fitted = fitZoom(rest, { ...zoom, id: zoomId }, { start: c.in, end: c.out });
    return { ...c, zooms: [...rest, fitted].sort((a, b) => a.from - b.from) };
  });
}

export function setReplay(doc: HighlightProjectDoc, id: string, replay: HighlightClipItem["replay"] | null): HighlightProjectDoc {
  return mapClip(doc, id, (c) => {
    if (!replay) {
      if (!c.replay) return c;
      const { replay: _gone, ...rest } = c;
      return rest;
    }
    const from = r3(Math.max(c.in, Math.min(replay.from, c.out - 0.5)));
    const to = r3(Math.min(c.out, Math.max(replay.to, from + 0.5)));
    return { ...c, replay: { from, to, rate: replay.rate, ...(replay.muted ? { muted: true } : {}) } };
  });
}

export function setClipTexts(doc: HighlightProjectDoc, id: string, texts: ClipText[]): HighlightProjectDoc {
  return mapClip(doc, id, (c) => ({ ...c, texts }));
}

export function setHideAuto(doc: HighlightProjectDoc, id: string, hide: boolean): HighlightProjectDoc {
  return mapClip(doc, id, (c) => (!!c.hideAuto === hide ? c : { ...c, hideAuto: hide }));
}

/** How much of the game's sound is left under a song when the user lowers it. */
/** The clip's graphic chosen by the user (null: back to the kind's choice). */
export function setGraphic(doc: HighlightProjectDoc, id: string, graphic: ClipGraphic | null): HighlightProjectDoc {
  return mapClip(doc, id, (c) => {
    if ((c.graphic ?? null) === graphic && !c.hideAuto) return c;
    const { hideAuto: _h, graphic: _g, ...rest } = c;
    return graphic ? { ...rest, graphic } : rest;
  });
}

export const DUCKED_GAME = 0.35;

/**
 * A clip's sound in the video: muted, or the game's level times its own, lowered when asked while the song plays
 * over it (`underSong`: the plan knows where the clip is; anywhere else, assume the song is there).
 */
export function clipLevel(doc: Pick<HighlightProjectDoc, "audio" | "music">, clip: Pick<HighlightClipItem, "volume" | "muted">, underSong = true): number {
  if (clip.muted) return 0;
  const level = doc.audio.gameVolume * (clip.volume ?? 1) * (doc.music?.duckGame && underSong ? DUCKED_GAME : 1);
  return Math.round(Math.min(1, Math.max(0, level)) * 1000) / 1000;
}

export function setGameVolume(doc: HighlightProjectDoc, volume: number): HighlightProjectDoc {
  const v = Math.round(Math.min(1, Math.max(0, volume)) * 100) / 100;
  return v === doc.audio.gameVolume ? doc : { ...doc, audio: { ...doc.audio, gameVolume: v } };
}

export function setClipSound(doc: HighlightProjectDoc, id: string, sound: { volume?: number; muted?: boolean }): HighlightProjectDoc {
  return mapClip(doc, id, (c) => ({
    ...c,
    ...(sound.volume !== undefined ? { volume: Math.round(Math.min(1, Math.max(0, sound.volume)) * 100) / 100 } : {}),
    ...(sound.muted !== undefined ? { muted: sound.muted } : {}),
  }));
}

export function setMusic(doc: HighlightProjectDoc, music: HighlightMusic | null): HighlightProjectDoc {
  return { ...doc, music };
}

/** The shortest stretch a song can be cut to, seconds. */
export const MIN_MUSIC_SECONDS = 1;

/** Where the song plays in a video `total` seconds long: from `at` to `until`, both inside the video. */
export function musicRange(music: Pick<HighlightMusic, "at" | "until" | "offset" | "durationMs">, total: number): [number, number] {
  const at = Math.min(Math.max(0, total - MIN_MUSIC_SECONDS), Math.max(0, music.at ?? 0));
  const songLeft = music.durationMs > 0 ? music.durationMs / 1000 - music.offset : Number.POSITIVE_INFINITY;
  const until = Math.min(total, music.until ?? total, at + songLeft);
  return [r3(at), r3(Math.max(Math.min(total, at + MIN_MUSIC_SECONDS), until))];
}

/**
 * The song placed again: moved in the video (`at`), cut at either end, or slid under its stretch (`offset`). An end
 * at the video's own end stays unset, so the song keeps running to the end as the video changes length.
 */
export function setMusicRange(doc: HighlightProjectDoc, total: number, next: { at: number; until: number; offset: number }): HighlightProjectDoc {
  const m = doc.music;
  if (!m) return doc;
  const offset = r3(Math.max(0, next.offset));
  const at = r3(Math.max(0, next.at));
  const toEnd = next.until >= total - 0.01;
  const music: HighlightMusic = { ...m, offset, at };
  if (toEnd) delete music.until;
  else music.until = r3(next.until);
  if (at === 0) delete music.at;
  const same = music.offset === m.offset && (music.at ?? 0) === (m.at ?? 0) && music.until === m.until;
  return same ? doc : { ...doc, music };
}

// ── cards ──

/** How long a new card shows, seconds. */
export const CARD_SECONDS: Record<"intro" | "text" | "potg" | "result", number> = { intro: 4, text: 3, potg: 3.5, result: 3 };
/** How short and long a card may be, seconds. */
export const CARD_MIN_SECONDS = 1;
export const CARD_MAX_SECONDS = 10;

/** An intro card with what the project knows of the player; the rest is the user's to fill in. */
export function introCard(subject: Extract<HighlightSubject, { kind: "player" }>, id: string): HighlightCardItem {
  return {
    kind: "card",
    id,
    seconds: CARD_SECONDS.intro,
    card: { type: "intro", fields: { name: subject.name, ...(subject.number ? { number: subject.number } : {}), ...(subject.teamName ? { team: subject.teamName } : {}) } },
  };
}

/** The player of the game: their name, their line, the game's result. */
export function potgCard(subject: Extract<HighlightSubject, { kind: "player" }>, game: Pick<ProjectGameInput, "line" | "result">, id: string): HighlightCardItem {
  const r = game.result;
  return {
    kind: "card",
    id,
    seconds: CARD_SECONDS.potg,
    card: {
      type: "potg",
      name: `${subject.number ? `#${subject.number} ` : ""}${subject.name}`,
      line: game.line ?? "",
      result: r?.score ? `${r.home} ${r.score} ${r.away}` : "",
    },
  };
}

/** A game's result, the subject's team marked. */
export function resultCard(result: { home: string; away: string; score: string | null }, subject: HighlightSubject, id: string): HighlightCardItem {
  const team = subject.kind === "clips" ? null : subject.teamName;
  const ours = team === result.home ? "home" : team === result.away ? "away" : undefined;
  return { kind: "card", id, seconds: CARD_SECONDS.result, card: { type: "result", home: result.home, away: result.away, score: result.score ?? "", ...(ours ? { ours } : {}) } };
}

export function textCard(id: string, text = ""): HighlightCardItem {
  return { kind: "card", id, seconds: CARD_SECONDS.text, card: { type: "text", text } };
}

function mapCard(doc: HighlightProjectDoc, id: string, change: (card: HighlightCardItem) => HighlightCardItem): HighlightProjectDoc {
  let changed = false;
  const items = doc.items.map((i) => {
    if (i.id !== id || i.kind !== "card") return i;
    const next = change(i);
    if (next !== i) changed = true;
    return next;
  });
  return changed ? { ...doc, items } : doc;
}

export function setCard(doc: HighlightProjectDoc, id: string, card: HighlightCard): HighlightProjectDoc {
  return mapCard(doc, id, (c) => (JSON.stringify(c.card) === JSON.stringify(card) ? c : { ...c, card }));
}

/** How long the card shows, kept between CARD_MIN_SECONDS and CARD_MAX_SECONDS. */
export function setCardSeconds(doc: HighlightProjectDoc, id: string, seconds: number): HighlightProjectDoc {
  const s = Math.round(Math.min(CARD_MAX_SECONDS, Math.max(CARD_MIN_SECONDS, seconds)) * 10) / 10;
  return mapCard(doc, id, (c) => (c.seconds === s ? c : { ...c, seconds: s }));
}

/** The video's shape. Each clip keeps its window, so going back to 9:16 frames it as before. */
/** Labels on every play or none, for the whole video. */
export function setLabels(doc: HighlightProjectDoc, on: boolean): HighlightProjectDoc {
  return doc.labels === on ? doc : { ...doc, labels: on };
}

export function setFormat(doc: HighlightProjectDoc, format: HighlightFormat): HighlightProjectDoc {
  return doc.format === format ? doc : { ...doc, format };
}

/** A copy of the item right after it. */
export function duplicateItem(doc: HighlightProjectDoc, id: string, newId: string): HighlightProjectDoc {
  const at = doc.items.findIndex((i) => i.id === id);
  if (at < 0) return doc;
  return addClip(doc, { ...doc.items[at], id: newId }, at + 1);
}

/**
 * The next best suggestions of these games added at the end, best first, until the video is about
 * `doc.targetSeconds` long. Suggestions already in the project aren't added again. The same document when none is
 * added.
 */
export function fillToTarget(
  doc: HighlightProjectDoc,
  candidates: readonly HighlightCandidate[],
  syncOf: (matchId: string) => SyncPoint | undefined,
  framing: boolean,
  newId: () => string,
): HighlightProjectDoc {
  const have = playKeysInProject(doc);
  const ranked = candidates.filter((c) => !have.has(c.key)).sort((a, b) => b.score - a.score);
  let next = doc;
  let seconds = projectSeconds(doc);
  for (const c of ranked) {
    if (seconds >= doc.targetSeconds) break;
    const clip = clipFromCandidate(c, syncOf(c.matchId), framing, newId());
    if (!clip) continue;
    next = addClip(next, clip);
    seconds += clip.out - clip.in;
  }
  return next;
}

/** The item moved to `index`. */
export function moveItem(doc: HighlightProjectDoc, id: string, index: number): HighlightProjectDoc {
  const from = doc.items.findIndex((i) => i.id === id);
  if (from < 0) return doc;
  const to = Math.max(0, Math.min(index, doc.items.length - 1));
  if (to === from) return doc;
  const items = [...doc.items];
  const [moved] = items.splice(from, 1);
  items.splice(to, 0, moved);
  return { ...doc, items };
}

/** The items in this order (ids not in the project are ignored, items left out keep their place at the end). */
export function reorderItems(doc: HighlightProjectDoc, ids: readonly string[]): HighlightProjectDoc {
  const byId = new Map(doc.items.map((i) => [i.id, i]));
  const named = ids.flatMap((id) => byId.get(id) ?? []);
  const rest = doc.items.filter((i) => !ids.includes(i.id));
  const items = [...named, ...rest];
  return items.every((i, k) => i === doc.items[k]) ? doc : { ...doc, items };
}

export function setCrop(doc: HighlightProjectDoc, id: string, crop: ClipCrop): HighlightProjectDoc {
  return mapClip(doc, id, (c) => ({ ...c, crop }));
}

export interface FramingResult {
  keyframes: CropKeyframe[];
  /** The tighter window the framing suggests; null to keep the clip's. */
  window: { start: number; end: number } | null;
  check: boolean;
  /** A made basket whose release the framing didn't see: the game's sync may be off. */
  shotMissing: boolean;
}

/**
 * The framing's answer on a clip still waiting for it: the pan, and the
 * tighter ends unless the user set the ends. A clip framed or set by hand
 * since is left as it is.
 */
export function applyFraming(doc: HighlightProjectDoc, id: string, result: FramingResult): HighlightProjectDoc {
  return mapClip(doc, id, (c) => {
    if (c.crop.mode !== "pending") return c;
    const tighten = !c.trimmed && result.window && result.window.end > result.window.start;
    return {
      ...c,
      ...(tighten ? { in: r3(result.window!.start), out: r3(result.window!.end) } : {}),
      crop: { mode: "auto", keyframes: result.keyframes, check: result.check, shotMissing: result.shotMissing },
    };
  });
}

/** A clip the framing couldn't do: centred until it's tried again. */
export function framingFailed(doc: HighlightProjectDoc, id: string): HighlightProjectDoc {
  return mapClip(doc, id, (c) => (c.crop.mode === "pending" ? { ...c, crop: { mode: "centre", reason: "failed" } } : c));
}

export function retryFraming(doc: HighlightProjectDoc, id: string): HighlightProjectDoc {
  return mapClip(doc, id, (c) => (c.crop.mode === "centre" ? { ...c, crop: { mode: "pending" } } : c));
}

/** The pan a clip shows: its keyframes, none (the middle) while centred or waiting. */
export function clipKeyframes(clip: HighlightClipItem): CropKeyframe[] {
  return clip.crop.mode === "auto" || clip.crop.mode === "manual" ? clip.crop.keyframes : [];
}

/** The suggestions already on the timeline. */
/** Every game the project cuts from: its games and the game of each clip, once each, in that order. */
export function projectGameIds(doc: HighlightProjectDoc): string[] {
  const ids = [...doc.games.map((g) => g.matchId), ...doc.items.flatMap((i) => (i.kind === "clip" ? [i.source.matchId] : []))];
  return [...new Set(ids)];
}

export function playKeysInProject(doc: HighlightProjectDoc): Set<string> {
  return new Set(doc.items.flatMap((i) => (i.kind === "clip" && i.source.playKey ? [i.source.playKey] : [])));
}

/** The stretches the user cut by hand from each game, in the video's order. */
/** What a video is made of, for analytics: counts of each tool used, no names or text. */
export function projectUsage(doc: HighlightProjectDoc) {
  const clips = doc.items.filter((i): i is HighlightClipItem => i.kind === "clip");
  const count = (f: (c: HighlightClipItem) => number) => clips.reduce((n, c) => n + f(c), 0);
  return {
    format: doc.format,
    clips: clips.length,
    cuts: clips.filter((c) => !c.source.playKey).length,
    trimmed: clips.filter((c) => c.trimmed).length,
    cards: doc.items.length - clips.length,
    slows: count((c) => c.slows?.length ?? 0),
    freezes: count((c) => c.drawings?.length ?? 0),
    replays: count((c) => (c.replay ? 1 : 0)),
    zooms: count((c) => c.zooms?.length ?? 0),
    texts: count((c) => c.texts?.filter((t) => t.role === "text").length ?? 0),
    framed_by_hand: clips.filter((c) => c.crop.mode === "manual").length,
    music: !!doc.music,
    music_placed: !!doc.music && (doc.music.at !== undefined || doc.music.until !== undefined),
  };
}

/** The project with no clip naming the coach's own clip `customClipId` any more (its save failed). The same document when none did. */
export function forgetCustomClip(doc: HighlightProjectDoc, customClipId: string): HighlightProjectDoc {
  if (!doc.items.some((i) => i.kind === "clip" && i.source.customClipId === customClipId)) return doc;
  return {
    ...doc,
    items: doc.items.map((i) => {
      if (i.kind !== "clip" || i.source.customClipId !== customClipId) return i;
      const source = { ...i.source };
      delete source.customClipId;
      return { ...i, source };
    }),
  };
}

export function cutsByGame(doc: HighlightProjectDoc): Map<string, HighlightClipItem[]> {
  const out = new Map<string, HighlightClipItem[]>();
  for (const i of doc.items) {
    if (i.kind !== "clip" || i.source.playKey) continue;
    out.set(i.source.matchId, [...(out.get(i.source.matchId) ?? []), i]);
  }
  return out;
}

/** Every stretch of one game already in the video, sorted and merged where they overlap. */
export function usedStretches(doc: HighlightProjectDoc, matchId: string): [number, number][] {
  const spans = doc.items
    .flatMap((i) => (i.kind === "clip" && i.source.matchId === matchId ? [[i.in, i.out] as [number, number]] : []))
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  return merged;
}

/** Where a clip the user cut is in its game, as the game clock of the play nearest it ("Q3 4:12"). */
export function cutClock(clip: HighlightClipItem, events: readonly PlayByPlayEvent[]): string | null {
  const id = clip.source.anchorEventId;
  if (id === null) return null;
  const e = events.find((x) => x.eventId === id);
  return e ? playClock(e) : null;
}

// ── keeping it true to its games ──

/** The clip and everything on it `delta` seconds later in the video. */
export function shiftClip(clip: HighlightClipItem, delta: number): HighlightClipItem {
  const at = (t: number) => r3(t + delta);
  const crop: ClipCrop = clip.crop.mode === "auto" || clip.crop.mode === "manual" ? { ...clip.crop, keyframes: shiftKeyframes(clip.crop.keyframes, delta) } : clip.crop;
  return {
    ...clip,
    source: { ...clip.source, anchorAt: clip.source.anchorAt == null ? null : at(clip.source.anchorAt) },
    in: at(clip.in),
    out: at(clip.out),
    crop,
    ...(clip.slows ? { slows: clip.slows.map((s) => ({ ...s, t: at(s.t) })) } : {}),
    ...(clip.drawings ? { drawings: clip.drawings.map((d) => ({ ...d, t: at(d.t) })) } : {}),
    ...(clip.replay ? { replay: { ...clip.replay, from: at(clip.replay.from), to: at(clip.replay.to) } } : {}),
    ...(clip.zooms ? { zooms: clip.zooms.map((z) => ({ ...z, from: at(z.from), to: at(z.to) })) } : {}),
    ...(clip.texts ? { texts: clip.texts.map((x) => ({ ...x, ...(x.from != null ? { from: at(x.from) } : {}), ...(x.to != null ? { to: at(x.to) } : {}) })) } : {}),
  };
}

/**
 * Every clip moved with its play where the play's place in the video has
 * changed since the clip was set (a fixed sync). Clips whose game or play
 * isn't there stay as they are. The same document when nothing moved.
 */
export function rebaseProject(
  doc: HighlightProjectDoc,
  games: ReadonlyMap<string, { syncPoint?: SyncPoint; events: readonly PlayByPlayEvent[] }>,
): { doc: HighlightProjectDoc; changed: number } {
  let changed = 0;
  const items = doc.items.map((item) => {
    if (item.kind !== "clip") return item;
    const { anchorEventId, anchorAt, matchId } = item.source;
    const g = games.get(matchId);
    if (anchorEventId == null || anchorAt == null || !g?.syncPoint) return item;
    const event = g.events.find((e) => e.eventId === anchorEventId);
    const now = event ? computeVideoTime(event, g.syncPoint) : null;
    if (now == null || Math.abs(now - anchorAt) < REBASE_MIN) return item;
    changed++;
    return shiftClip(item, now - anchorAt);
  });
  return changed === 0 ? { doc, changed } : { doc: { ...doc, items }, changed };
}

/**
 * A project whose game is gone (merged into a club's copy, imported again)
 * pointed at the game in the space with the same league game. The same
 * document when every game is there or none can be found.
 */
export function healGames(doc: HighlightProjectDoc, available: readonly { id: string; sourceGameId?: string }[]): { doc: HighlightProjectDoc; healed: number } {
  const ids = new Set(available.map((a) => a.id));
  const moves = new Map<string, string>();
  for (const g of doc.games) {
    if (ids.has(g.matchId) || !g.sourceGameId) continue;
    const found = available.find((a) => a.sourceGameId === g.sourceGameId);
    if (found) moves.set(g.matchId, found.id);
  }
  if (moves.size === 0) return { doc, healed: 0 };
  const games = doc.games.map((g) => (moves.has(g.matchId) ? { ...g, matchId: moves.get(g.matchId)! } : g));
  const items = doc.items.map((i) => {
    if (i.kind !== "clip" || !moves.has(i.source.matchId)) return i;
    const to = moves.get(i.source.matchId)!;
    const playKey = i.source.playKey ? `${to}${i.source.playKey.slice(i.source.matchId.length)}` : null;
    return { ...i, source: { ...i.source, matchId: to, playKey } };
  });
  return { doc: { ...doc, games, items }, healed: moves.size };
}

// ── reading and measuring ──

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function readItem(raw: unknown): HighlightItem | null {
  if (!isObj(raw) || typeof raw.id !== "string") return null;
  if (raw.kind === "card") {
    return isNum(raw.seconds) && isObj(raw.card) && typeof raw.card.type === "string" ? (raw as unknown as HighlightCardItem) : null;
  }
  if (raw.kind !== "clip" || !isNum(raw.in) || !isNum(raw.out) || !isObj(raw.source) || typeof raw.source.matchId !== "string") return null;
  const crop = isObj(raw.crop) && ["pending", "auto", "manual", "centre"].includes(raw.crop.mode as string) ? raw.crop : { mode: "centre" };
  const clip = raw as unknown as HighlightClipItem;
  // A custom clip's id is a string or nothing: anything else is dropped, the clip kept.
  let source = clip.source;
  if ("customClipId" in raw.source && typeof raw.source.customClipId !== "string") {
    source = { ...clip.source };
    delete source.customClipId;
  }
  return { ...clip, source, crop: crop as ClipCrop };
}

/** The stored document, or null when it isn't one this build reads. An item it can't read is left out. */
export function parseProject(raw: unknown): HighlightProjectDoc | null {
  if (!isObj(raw) || raw.v !== HIGHLIGHT_PROJECT_VERSION || !Array.isArray(raw.items) || !Array.isArray(raw.games) || !isObj(raw.subject)) return null;
  if (raw.subject.kind !== "player" && raw.subject.kind !== "team" && raw.subject.kind !== "clips") return null;
  const format: HighlightFormat = raw.format === "16:9" ? "16:9" : "9:16";
  const preset = (Object.keys(PRESETS) as HighlightPreset[]).includes(raw.preset as HighlightPreset) ? (raw.preset as HighlightPreset) : "game_recap";
  return {
    v: HIGHLIGHT_PROJECT_VERSION,
    format,
    preset,
    subject: raw.subject as unknown as HighlightSubject,
    games: (raw.games as unknown[]).filter((g): g is ProjectGame => isObj(g) && typeof g.matchId === "string"),
    items: raw.items.flatMap((i) => readItem(i) ?? []),
    music: isObj(raw.music) ? (raw.music as unknown as HighlightMusic) : null,
    audio: isObj(raw.audio) && isNum(raw.audio.gameVolume) ? { gameVolume: raw.audio.gameVolume } : { gameVolume: 1 },
    transitions: raw.transitions === "fade" ? "fade" : "cut",
    targetSeconds: isNum(raw.targetSeconds) ? raw.targetSeconds : PRESETS[preset].targetSeconds,
    ...(typeof raw.labels === "boolean" ? { labels: raw.labels } : {}),
    ...(isObj(raw.origin) && raw.origin.kind === "playlist" && typeof raw.origin.id === "string" && typeof raw.origin.name === "string"
      ? { origin: { kind: "playlist" as const, id: raw.origin.id, name: raw.origin.name } }
      : {}),
  };
}

export function projectBytes(doc: HighlightProjectDoc): number {
  return new TextEncoder().encode(JSON.stringify(doc)).length;
}

/** The items as a player's sequence; a clip's file is its game's id unless `fileOf` names its video. */
export function sequenceItems(doc: HighlightProjectDoc, fileOf: (matchId: string) => string = (id) => id): SequenceItem[] {
  return doc.items.map((i): SequenceItem =>
    i.kind === "card"
      ? { kind: "card", id: i.id, seconds: i.seconds }
      : { kind: "clip", id: i.id, file: fileOf(i.source.matchId), in: i.in, out: i.out, slows: i.slows, drawings: i.drawings },
  );
}

/** How long the video is, seconds: the same cut the preview and the export make. */
export function projectSeconds(doc: HighlightProjectDoc): number {
  return buildSequence(sequenceItems(doc)).duration;
}

/** A project's name from what it is: "Huddinge – Fryshuset", "3PT · Huddinge – Fryshuset", "Season mix". */
export function defaultProjectTitle(preset: HighlightPreset, games: readonly ProjectGame[], firstPlay?: string): string {
  const game = games[0]?.title ?? "Highlight";
  if (preset === "single_play") return firstPlay ? `${firstPlay} · ${game}` : game;
  if (preset === "mix") return games.length > 1 ? `Season mix · ${games.length} games` : `Season mix · ${game}`;
  if (preset === "recruiting") return games.length > 1 ? `Recruiting tape · ${games.length} games` : `Recruiting tape · ${game}`;
  return game;
}

/** Whose plays the project is about, as the game logic reads it (highlight-games.ts). */
export function whoOf(subject: HighlightSubject): Who {
  if (subject.kind === "clips") return { kind: "all" };
  return subject.kind === "player" ? { kind: "player", personKey: subject.personKey } : { kind: "team", teamName: subject.teamName };
}
