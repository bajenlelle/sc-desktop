import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clipBounds, computeVideoTime } from "@scoutable/shared/lib/clip-timing";
import { nextPlayable, previousPlayable, type TeamPlayRow } from "@scoutable/shared/lib/team-video";
import type { StoredMatch } from "@/types/match";
import { isLocalPath, streamFileSrc, useVideoSrc } from "@/lib/stream";

/** A listed play, or one of the coach's own clips (docs/custom-clips.md): what plays. */
type PlayRow = Extract<TeamPlayRow, { kind: "play" | "custom" }>;

/**
 * Plays a team's plays across games on one video element (docs/teams.md,
 * "Plays"): a play's game's file is loaded if it isn't the one in the
 * element, the play is sought to its pre-roll and played to its post-roll,
 * and playback runs on to the next listed play whose game can play, into the
 * next game, until the last. The seek and run-on are Add clips' own
 * (clip-browser-panel.tsx), with its queue replaced by the listed rows.
 */
export function useCrossGamePlayback({
  video,
  rows,
  matches,
  playable,
  preRoll,
  postRoll,
}: {
  video: HTMLVideoElement;
  rows: readonly TeamPlayRow[];
  matches: ReadonlyMap<string, StoredMatch>;
  playable: (gameId: string) => boolean;
  preRoll: number;
  postRoll: number;
}) {
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const playableRef = useRef(playable);
  playableRef.current = playable;
  const matchesRef = useRef(matches);
  matchesRef.current = matches;
  const rollRef = useRef({ preRoll, postRoll });
  rollRef.current = { preRoll, postRoll };
  const currentRef = useRef(currentKey);
  currentRef.current = currentKey;
  const clipEndRef = useRef<number | undefined>(undefined);
  /** A play waiting for its game's file to load, and whether it plays once there (or is only shown, `cue`). */
  const pendingRef = useRef<{ row: PlayRow; run: boolean } | null>(null);
  /** Which game's file the element holds. */
  const loadedRef = useRef<string | null>(null);

  const rowOf = useCallback((key: string | null): PlayRow | null => {
    if (!key) return null;
    const r = rowsRef.current.find((x) => x.kind !== "game" && x.key === key);
    return r && r.kind !== "game" ? r : null;
  }, []);

  const current = useMemo(() => rowOf(currentKey), [rowOf, currentKey, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const gameId = current?.game.gameId ?? null;
  const src = useVideoSrc(gameId ? matches.get(gameId)?.videoUrl : null);
  useEffect(() => {
    loadedRef.current = src ? gameId : null;
  }, [src, gameId]);

  /** Where a row plays in its game's video: a play from its pre-roll to its post-roll, a coach's own clip its own stretch. */
  const windowOf = useCallback((r: PlayRow, roll: { preRoll: number; postRoll: number }): { start: number; end: number } | null => {
    if (r.kind === "custom") return { start: r.clip.start, end: r.clip.end };
    const m = matchesRef.current.get(r.game.gameId);
    if (!m?.syncPoint) return null;
    const t = computeVideoTime(r.event, m.syncPoint);
    return t === null ? null : clipBounds(t, roll.preRoll, roll.postRoll);
  }, []);

  /** Pause, seek to the row's start, play to its end (`run`), or stay there paused. */
  const seek = useCallback(
    (row: PlayRow, run = true) => {
      const w = windowOf(row, rollRef.current);
      if (!w) return;
      const start = w.start;
      clipEndRef.current = undefined;
      video.pause();
      const onSeeked = () => {
        // A stale seek still landing: wait for ours.
        if (video.currentTime > start + 2) {
          video.addEventListener("seeked", onSeeked, { once: true });
          return;
        }
        if (!run) return;
        clipEndRef.current = w.end;
        video.play().catch(() => {});
      };
      video.addEventListener("seeked", onSeeked, { once: true });
      video.currentTime = start;
    },
    [video, windowOf],
  );

  const play = useCallback(
    (key: string) => {
      const r = rowOf(key);
      if (!r) return;
      setCurrentKey(key);
      currentRef.current = key;
      if (!playableRef.current(r.game.gameId)) {
        // Listed but can't play here: it is the play shown, and nothing runs.
        video.pause();
        clipEndRef.current = undefined;
        setRunning(false);
        return;
      }
      setRunning(true);
      if (loadedRef.current === r.game.gameId) seek(r);
      else pendingRef.current = { row: r, run: true };
    },
    [rowOf, seek, video],
  );
  const playRef = useRef(play);
  playRef.current = play;

  /** The play shown on the stage at its start, paused: the play a page left on, shown again on the way back. */
  const cue = useCallback(
    (key: string) => {
      const r = rowOf(key);
      if (!r) return;
      setCurrentKey(key);
      currentRef.current = key;
      clipEndRef.current = undefined;
      setRunning(false);
      video.pause();
      if (!playableRef.current(r.game.gameId)) return;
      if (loadedRef.current === r.game.gameId) seek(r, false);
      else pendingRef.current = { row: r, run: false };
    },
    [rowOf, seek, video],
  );

  const stop = useCallback(() => {
    clipEndRef.current = undefined;
    pendingRef.current = null;
    video.pause();
    setRunning(false);
  }, [video]);

  const ok = useCallback((id: string) => playableRef.current(id), []);
  const next = useCallback(() => {
    const key = nextPlayable(rowsRef.current, currentRef.current, ok);
    if (key) playRef.current(key);
  }, [ok]);
  const previous = useCallback(() => {
    const key = previousPlayable(rowsRef.current, currentRef.current, ok);
    if (key) playRef.current(key);
  }, [ok]);
  const replay = useCallback(() => {
    const r = rowOf(currentRef.current);
    if (r) playRef.current(r.key);
  }, [rowOf]);
  const playAll = useCallback(() => {
    const key = nextPlayable(rowsRef.current, null, ok);
    if (key) playRef.current(key);
  }, [ok]);

  // The seek waiting for another game's file, once the stage has loaded it.
  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending || !src || pending.row.game.gameId !== gameId) return;
    pendingRef.current = null;
    const go = () => seek(pending.row, pending.run);
    if (video.readyState >= 1) go();
    else video.addEventListener("loadedmetadata", go, { once: true });
  }, [src, gameId, seek, video]);

  // Run on: at the play's post-roll, the next listed play that can play, in this game or the next; past the last, stop.
  useEffect(() => {
    const onTime = () => {
      const end = clipEndRef.current;
      if (end === undefined || video.currentTime < end || video.currentTime > end + 60) return;
      clipEndRef.current = undefined;
      const key = nextPlayable(rowsRef.current, currentRef.current, ok);
      if (key) playRef.current(key);
      else {
        video.pause();
        setRunning(false);
      }
    };
    video.addEventListener("timeupdate", onTime);
    return () => video.removeEventListener("timeupdate", onTime);
  }, [video, ok]);

  // The element outlives the view: nothing plays on once it goes.
  useEffect(() => () => video.pause(), [video]);

  const clipWindow = useMemo(
    () => (current ? windowOf(current, { preRoll, postRoll }) : null),
    // `matches` is read through its ref; a new one can place the play anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, matches, preRoll, postRoll, windowOf],
  );

  return { currentKey, current, src, running, play, cue, next, previous, replay, stop, playAll, clipWindow };
}
