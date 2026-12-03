/**
 * The highlight preview's sound: each clip at the level the export gives it (the game's level, the clip's own,
 * lowered under a song when asked), and the song itself under the whole video.
 *
 * The song plays from memory with Web Audio (song-audio.ts: never streamed on an <audio> element, which could freeze
 * WebKit's media process), following the preview's clock over its own stretch of the video: it starts where the video is,
 * is put back in place when it drifts more than a third of a second (a cut's short wait, a held frame), fades in
 * and out as the export does, and stops with the video. The export mixes it exactly; the preview is close.
 */
import { useEffect, useRef, useState } from "react";
import type { HighlightPlan, PlannedMusic } from "@scoutable/shared/lib/highlight-export-plan";
import { clipIdOf } from "@scoutable/shared/lib/highlight-export-plan";
import { loadSong, songContext } from "@/lib/song-audio";
import type { SequencePlayer, SequenceSnapshot } from "@/lib/sequence-player";
import { streamFileSrc } from "@/lib/stream";

const DRIFT = 0.33;
/** The song's start and stop fade, a time constant in seconds (about 50 ms to silence). */
const FADE = 0.008;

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
    const id = snapshot.itemId;
    const level = enabled && id ? (levels.current.get(id) ?? levels.current.get(clipIdOf(id)) ?? 1) : 1;
    // The player sets the video's volume: this level, faded out and in around jumps (cutGain).
    player.setLevel(level);
  }, [player, snapshot.itemId, snapshot.active, enabled, plan]);

  const music = enabled ? (plan?.music ?? null) : null;
  const path = music?.path ?? null;
  const musicRef = useRef(music);
  musicRef.current = music;

  // The song in memory (song-audio.ts): read and decoded once, never streamed on an <audio> element.
  const [song, setSong] = useState<{ path: string; buffer: AudioBuffer | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    void loadSong(path, streamFileSrc(path)).then((buffer) => live && setSong({ path, buffer }));
    return () => {
      live = false;
    };
  }, [path]);
  const buffer = song && song.path === path ? song.buffer : null;

  // While the preview plays: the song from where the video is, through a gain that fades as the export does, started
  // again in place when the two drift apart (a cut's short wait, a held frame).
  useEffect(() => {
    const ctx = songContext();
    if (!ctx || !buffer || !snapshot.playing) return;
    void ctx.resume().catch(() => {});
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    // The song now playing, through its own gain: started and stopped with a few milliseconds' fade, never cut
    // off mid-wave (a hard start or stop clicks).
    let voice: { src: AudioBufferSourceNode; level: GainNode } | null = null;
    let startedAt = 0;
    let startedFrom = 0;
    const stopSong = () => {
      if (!voice) return;
      const { src, level } = voice;
      voice = null;
      const now = ctx.currentTime;
      level.gain.cancelScheduledValues(now);
      level.gain.setTargetAtTime(0, now, FADE);
      try {
        src.stop(now + FADE * 6);
      } catch {
        // Already stopped.
      }
      src.onended = () => {
        src.disconnect();
        level.disconnect();
      };
    };
    const startSong = (from: number) => {
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const level = ctx.createGain();
      level.gain.setValueAtTime(0, now);
      level.gain.setTargetAtTime(1, now, FADE);
      src.connect(level);
      level.connect(gain);
      src.start(now, from);
      voice = { src, level };
      startedAt = now;
      startedFrom = from;
    };
    let raf = 0;
    const tick = () => {
      const m = musicRef.current;
      if (m) {
        // Seconds into the song's own stretch of the video: before it starts and after it's cut it's quiet.
        const t = player.time() - (m.delaySeconds ?? 0);
        if (t < 0 || t >= m.playSeconds) stopSong();
        else {
          const want = m.startSeconds + t;
          const at = voice ? startedFrom + (ctx.currentTime - startedAt) : null;
          if (at === null || Math.abs(at - want) > DRIFT) {
            stopSong();
            if (want < buffer.duration) startSong(want);
          }
          gain.gain.setTargetAtTime(musicLevel(m, t), ctx.currentTime, 0.02);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      stopSong();
      // After the last fade: the master gain goes once nothing plays through it.
      setTimeout(() => gain.disconnect(), 200);
    };
  }, [player, snapshot.playing, buffer]);
}
