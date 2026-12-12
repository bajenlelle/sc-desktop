/**
 * A coach's own clips in the lists that span games (Add clips, Teams Plays, the playlist editor):
 * where each is in its game's video now, and how its row reads (docs/custom-clips.md). The game
 * view has its own timeline and reads its clips through it.
 */
import { useEffect, useState } from "react";
import { buildGameTimeline } from "@scoutable/shared/lib/game-timeline";
import { listCustomClips } from "@/lib/custom-clips-db";
import { placeWhistles } from "@scoutable/shared/lib/possession";
import { clockWords, customClipTitle, gameClockAt, lengthWords, timeCustomClips, type ClipBand, type ClockPlay, type ClockWhistle, type TimedCustomClip } from "@scoutable/shared/lib/clip-composer";
import { customClipPeopleWords, keyPlayOf, type CustomClip } from "@scoutable/shared/lib/custom-clip";
import { eventLabel, formatGameClock, periodLabel } from "@scoutable/shared/lib/events";
import type { PlayByPlayEvent, StoredMatch } from "@/types/match";

type Game = Pick<StoredMatch, "id" | "events" | "syncPoint" | "gameMarks">;

interface GameAxis {
  plays: ClockPlay[];
  whistles: ClockWhistle[];
  bands: ClipBand[];
}

/** One game's plays, whistles and periods on its video, read once per game object. */
const axes = new WeakMap<object, GameAxis>();
function axisOf(m: Game): GameAxis {
  const hit = axes.get(m);
  if (hit) return hit;
  let out: GameAxis = { plays: [], whistles: [], bands: [] };
  if (m.syncPoint) {
    const tl = buildGameTimeline({ matchId: m.id, events: m.events ?? [], sync: m.syncPoint, marks: m.gameMarks ?? null, durationSeconds: null, preRoll: 0 });
    out = { plays: tl.plays, whistles: placeWhistles(m.gameMarks?.whistles, tl.timeOf), bands: tl.bands };
  }
  axes.set(m, out);
  return out;
}

/** A game's own clips where they are in its video now, by start. */
export function timedClipsOf(m: Game, clips: readonly CustomClip[]): TimedCustomClip[] {
  return timeCustomClips(clips.filter((c) => c.matchId === m.id), m.events ?? [], m.syncPoint, axisOf(m).bands);
}

/** Where second `t` of a game's video is in the game, read off its plays and the clock's whistles: the period and the clock (null where none is kept). */
export function ownClipMoment(m: Game | undefined, t: number): { period: number; clock: number | null } | null {
  const axis = m ? axisOf(m) : null;
  return axis ? gameClockAt(t, axis.plays, axis.whistles) : null;
}

export interface OwnClipWords {
  /** "Q2 04:52": the quarter and the game clock of its key play, else where it ends. */
  clock: string;
  /** Its name, else its key play's kind ("3PT made"), else its labels, else "Clip". */
  title: string;
  titleIsLabels: boolean;
  /** "31 s" */
  length: string;
  /** Who is in it, as a play's row names its player: "#8 Ali Kılıç, #5 Sam Berg"; empty when it names nobody. */
  people: string;
  /** The play it is about (custom-clip.ts keyPlayOf); null without one. */
  keyPlay: PlayByPlayEvent | null;
}

/**
 * How a clip's row reads in a list of several games' plays. `window`: the stretch it plays, when a row trims it.
 * Dated as a play is: its key play's clock, else the clock where it ends (it is listed where it ends).
 */
export function ownClipWords(m: Game | undefined, c: TimedCustomClip, labelNames: readonly string[], window: { start: number; end: number } = c): OwnClipWords {
  const axis = m ? axisOf(m) : null;
  const names = [...labelNames].sort();
  const key = keyPlayOf(c.clip, m?.events);
  const at = key ? null : axis ? gameClockAt(window.end, axis.plays, axis.whistles) : null;
  return {
    clock: key
      ? `${periodLabel(key.period)} ${formatGameClock(key.gameClockTime)}`
      : at
        ? `${periodLabel(at.period)}${at.clock !== null ? ` ${clockWords(at.clock).padStart(5, "0")}` : ""}`
        : c.period !== null
          ? periodLabel(c.period)
          : "",
    title: customClipTitle(c.clip, key ? eventLabel(key) : null, names),
    titleIsLabels: !c.clip.name?.trim() && names.length > 0,
    length: lengthWords(window.end - window.start),
    people: customClipPeopleWords(c.clip.players),
    keyPlay: key,
  };
}

/**
 * The coach's own clips of these games in this space, read once per set of games. Empty until read,
 * and on a database without them.
 */
export function useOwnClipsOf(orgId: string | null, matchIds: readonly string[]): readonly CustomClip[] {
  const key = [...matchIds].sort().join(",");
  const [state, setState] = useState<{ key: string; clips: CustomClip[] }>({ key: "", clips: [] });
  useEffect(() => {
    if (!orgId || !key) return;
    let cancelled = false;
    void listCustomClips(orgId, key.split(",")).then((clips) => {
      if (!cancelled) setState({ key: `${orgId}|${key}`, clips });
    });
    return () => {
      cancelled = true;
    };
  }, [orgId, key]);
  return state.key === `${orgId}|${key}` ? state.clips : EMPTY;
}
const EMPTY: readonly CustomClip[] = [];
