/**
 * The Highlights page's suggestions (2026-12-05): one ready-made video per game of the subject's, the best game
 * first, made by the same rules the click will make it by (`createProject`, framing off), so a card's count and
 * length are what opens. A game that can't make one says why; a game that has its highlight already isn't offered.
 */
import type { HighlightCandidate } from "./highlight-picks";
import type { MyGame } from "./highlight-games";
import {
  clipFromCandidate,
  createProject,
  projectSeconds,
  type HighlightPreset,
  type HighlightProjectDoc,
  type HighlightSubject,
  type ProjectGameInput,
} from "./highlight-project";
import { HIGHLIGHT_END_CARD_SECONDS } from "./highlight-render";
import { clipPosterTime } from "./highlight-review";

export type BlockedReason = "video_missing" | "not_synced" | "no_plays";

export interface GameSuggestion {
  game: MyGame;
  /** Clips the video would open with. */
  plays: number;
  /** Its length as the video plays: cards and the end card counted. */
  seconds: number;
  /** The best play: the card's still. */
  best: HighlightCandidate;
  /** The second of the game's video the still is taken at; null without a sync. */
  posterAt: number | null;
}

export interface Suggestions {
  ready: GameSuggestion[];
  blocked: { game: MyGame; reason: BlockedReason }[];
  /** The best game's, shown large while the space has no highlight yet. */
  heroId: string | null;
}

export function gameSuggestions(opts: {
  /** The subject's games (subjectGames). */
  games: readonly MyGame[];
  /** What createProject reads for one game; null when the game isn't loaded. */
  inputOf: (gameId: string) => ProjectGameInput | null;
  subject: HighlightSubject;
  preset: HighlightPreset;
  missingVideo: ReadonlySet<string>;
  /** Games that have this kind of highlight of this subject already. */
  made: ReadonlySet<string>;
}): Suggestions {
  const ready: GameSuggestion[] = [];
  const blocked: Suggestions["blocked"] = [];
  for (const game of opts.games) {
    if (opts.made.has(game.id)) continue;
    if (opts.missingVideo.has(game.id)) blocked.push({ game, reason: "video_missing" });
    else if (!game.synced) blocked.push({ game, reason: "not_synced" });
    else if (game.candidates.length === 0) blocked.push({ game, reason: "no_plays" });
    else {
      const input = opts.inputOf(game.id);
      if (!input) continue;
      let n = 0;
      const doc = createProject({ preset: opts.preset, subject: opts.subject, games: [input], framing: false, newId: () => `s${++n}` });
      const plays = doc.items.filter((i) => i.kind === "clip").length;
      if (plays === 0) {
        blocked.push({ game, reason: "no_plays" });
        continue;
      }
      const best = [...game.candidates].sort((a, b) => b.score - a.score)[0];
      const clip = clipFromCandidate(best, input.syncPoint, false, "poster");
      ready.push({ game, plays, seconds: projectSeconds(doc) + HIGHLIGHT_END_CARD_SECONDS, best, posterAt: clip ? clipPosterTime(clip) : null });
    }
  }
  // The best game first; equal games, the newer.
  ready.sort((a, b) => b.game.score - a.game.score || (a.game.date < b.game.date ? 1 : a.game.date > b.game.date ? -1 : 0));
  return { ready, blocked, heroId: ready[0]?.game.id ?? null };
}

/** Who a subject is, to tell its highlights from others': a player's person key, a team's name. */
export function subjectId(subject: HighlightSubject): string {
  return subject.kind === "player" ? `player:${subject.personKey}` : subject.kind === "team" ? `team:${subject.teamName}` : "clips";
}

/** The games that have a highlight of this kind of this subject already: one game each. */
export function madeGameIds(projects: readonly { content: HighlightProjectDoc }[], preset: HighlightPreset, subject: HighlightSubject): Set<string> {
  const id = subjectId(subject);
  return new Set(
    projects.flatMap((p) => (p.content.preset === preset && p.content.games.length === 1 && subjectId(p.content.subject) === id ? [p.content.games[0].matchId] : [])),
  );
}
