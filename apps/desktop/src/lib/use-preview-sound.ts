/**
 * The highlight preview's sound: each clip at the level the export gives it (the game's level, the clip's own,
 * lowered under a song when asked), and the song itself under the whole video.
 *
 * The song plays on an <audio> element of its own, following the preview's clock over its own stretch of the video: it
 * starts where the video is,
 * is put back in place when it drifts more than a third of a second (a cut's short wait, a held frame), fades in
 * and out as the export does, and stops with the video. The export mixes it exactly; the preview is close.
 */
import { useEffect, useRef } from "react";
import type { HighlightPlan, PlannedMusic } from "@scoutable/shared/lib/highlight-export-plan";
import { clipIdOf } from "@scoutable/shared/lib/highlight-export-plan";
import { releaseVideo } from "@/lib/release-video";
import type { SequencePlayer, SequenceSnapshot } from "@/lib/sequence-player";
import { streamFileSrc } from "@/lib/stream";

const DRIFT = 0.33;

/** The song's level at second `t` of the song's own stretch: its volume, faded in and out. */
export function musicLevel(m: PlannedMusic, t: number): number {
  if (t < 0 || t > m.playSeconds) return 0;
  let k = 1;
  if (m.fadeInSeconds > 0 && t < m.fadeInSeconds) k = Math.min(k, Math.max(0, t / m.fadeInSeconds));
  const outFrom = m.playSeconds - m.fadeOutSeconds;
  if (m.fadeOutSeconds > 0 && t > outFrom) k = Math.min(k, Math.max(0, (m.playSeconds - t) / m.fadeOutSeconds));
  return Math.min(1, Math.max(0, m.volume * k));
}

export function usePreviewSound(player: SequencePlayer, snapshot: SequenceSnapshot, plan: HighlightPlan | null, enabled: boolean) {
  // Each clip's level, set on the video when the clip changes.
  const levels = useRef(new Map<string, number>());
  levels.current = new Map((plan?.segments ?? []).flatMap((s) => (s.kind === "clip" ? [[s.itemId, s.volume] as const] : [])));
  useEffect(() => {
    const v = player.video();
    const id = snapshot.itemId;
    const level = enabled && id ? (levels.current.get(id) ?? levels.current.get(clipIdOf(id)) ?? 1) : 1;
    if (Math.abs(v.volume - level) > 1e-3) v.volume = level;
  }, [player, snapshot.itemId, snapshot.active, enabled, plan]);

  const music = enabled ? (plan?.music ?? null) : null;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const path = music?.path ?? null;
  useEffect(() => {
    if (!path) return;
    const audio = new Audio(streamFileSrc(path));
    audio.preload = "auto";
    audioRef.current = audio;
    return () => {
      audioRef.current = null;
      releaseVideo(audio as unknown as HTMLVideoElement);
    };
  }, [path]);

  const musicRef = useRef(music);
  musicRef.current = music;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !musicRef.current) return;
    if (!snapshot.playing) {
      audio.pause();
      return;
    }
    let raf = 0;
    const tick = () => {
      const m = musicRef.current;
      if (!m) return;
      // Seconds into the song's own stretch of the video: before it starts and after it's cut it's quiet.
      const t = player.time() - (m.delaySeconds ?? 0);
      const want = m.startSeconds + t;
      if (t < 0 || t >= m.playSeconds) audio.pause();
      else {
        if (Math.abs(audio.currentTime - want) > DRIFT) audio.currentTime = want;
        audio.volume = musicLevel(m, t);
        if (audio.paused) void audio.play().catch(() => {});
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      audio.pause();
    };
  }, [player, snapshot.playing, path]);
}
