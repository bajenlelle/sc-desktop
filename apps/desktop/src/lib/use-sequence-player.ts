import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Sequence } from "@scoutable/shared/lib/highlight-sequence";
import { releaseVideo } from "@/lib/release-video";
import { SequencePlayer, type SequenceSnapshot } from "@/lib/sequence-player";
import { streamFileSrc } from "@/lib/stream";

function makeVideo(): HTMLVideoElement {
  const video = document.createElement("video");
  video.playsInline = true;
  video.preload = "auto";
  return video;
}

/**
 * A sequence player and the video elements it drives, for the life of the
 * page (or until `elements` changes). The stage that shows them appends them
 * and takes them off the page again (preview-stage.tsx); once they are off,
 * their decoders are given back (release-video.ts).
 */
export function useSequencePlayer(
  sequence: Sequence,
  elements: 1 | 2 = 1,
  opts: { keepPlaying?: boolean } = {},
): { player: SequencePlayer; videos: HTMLVideoElement[]; snapshot: SequenceSnapshot } {
  const videos = useMemo(() => Array.from({ length: elements }, makeVideo), [elements]);
  const player = useMemo(() => new SequencePlayer(videos, streamFileSrc), [videos]);
  const keepPlaying = useRef(opts.keepPlaying ?? false);
  keepPlaying.current = opts.keepPlaying ?? false;

  useEffect(() => {
    // A new sequence stops the player. With keepPlaying (the highlight's Review view) it plays on from the same
    // second: a play removed, a replay switched on or a framing that came in doesn't stop the video being watched.
    const playing = keepPlaying.current && player.getSnapshot().playing;
    player.setSequence(sequence);
    if (playing) player.play();
  }, [player, sequence]);

  useEffect(
    () => () => {
      // The stage's own cleanup has run by now. StrictMode runs this on a live page too: the elements are off the
      // page for a moment then, and the sequence effect above loads them again.
      player.forget();
      for (const v of videos) if (!v.isConnected) releaseVideo(v);
    },
    [player, videos],
  );

  const snapshot = useSyncExternalStore(player.subscribe, player.getSnapshot);
  return { player, videos, snapshot };
}
