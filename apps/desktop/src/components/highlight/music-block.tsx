/**
 * The song on the highlight timeline: a block where it plays in the video, with its waveform.
 *
 * - Drag the body to move the song in the video; drag an end to cut it there (the start keeps the song in place in
 *   time, so the cut-off part is what goes). Both snap to clip starts with a guide line.
 * - Option-drag the body to slide the song under its stretch: the waveform moves, the block stays (which part of
 *   the song plays).
 * - The small handles in the top corners set how long it fades in and out.
 * - A click selects it; its settings show in the inspector, and Delete takes it out.
 */
import { useEffect, useRef, useState } from "react";
import { Music } from "lucide-react";
import { musicRange, MIN_MUSIC_SECONDS, type HighlightMusic } from "@scoutable/shared/lib/highlight-project";
import { formatLength } from "@/components/highlight/highlight-parts";
import { useBlockDrag } from "@/components/highlight/use-block-drag";
import { PEAKS_PER_SECOND, useMusicPeaks } from "@/lib/music-waveform";
import { cn } from "@/lib/utils";
import { ALT_KEY_NAME } from "@/lib/platform";

export const MUSIC_H = 30;

export function MusicBlock({
  music,
  total,
  pps,
  pad,
  selected,
  snapTargets,
  onSelect,
  onPlace,
  onFades,
}: {
  music: HighlightMusic;
  /** How long the video is, seconds. */
  total: number;
  pps: number;
  /** The track's left padding, pixels. */
  pad: number;
  selected: boolean;
  snapTargets: () => number[];
  onSelect: () => void;
  /** Where it plays in the video and which part of the song plays there. */
  onPlace: (next: { at: number; until: number; offset: number }, label: string) => void;
  onFades: (fades: { fadeIn: number; fadeOut: number }) => void;
}) {
  const [at, until] = musicRange(music, total);
  const songSeconds = music.durationMs > 0 ? music.durationMs / 1000 : Number.POSITIVE_INFINITY;
  const block = useBlockDrag({
    range: [at, until],
    pxPerSecond: pps,
    bounds: (mode) =>
      mode === "start"
        ? { min: Math.max(0, at - music.offset), max: total, minLength: MIN_MUSIC_SECONDS }
        : mode === "end"
          ? { min: 0, max: Math.min(total, at + songSeconds - music.offset), minLength: MIN_MUSIC_SECONDS }
          : { min: 0, max: total, minLength: MIN_MUSIC_SECONDS },
    snapTargets,
    onCommit: ([a, b], mode) => {
      if (mode === "start") onPlace({ at: a, until: b, offset: music.offset + (a - at) }, "Cut the song's start");
      else if (mode === "end") onPlace({ at: a, until: b, offset: music.offset }, "Cut the song's end");
      else onPlace({ at: a, until: b, offset: music.offset }, "Move the song");
    },
    onClick: () => onSelect(),
  });

  // Option-drag: the song slides under the block.
  const [slipOffset, setSlipOffset] = useState<number | null>(null);
  const slip = useRef<{ pointerId: number; x: number; base: number; last: number } | null>(null);
  const maxOffset = Math.max(0, songSeconds - (until - at));
  // Fade handles: the length of each fade while it's dragged.
  const [fadeLive, setFadeLive] = useState<{ which: "in" | "out"; value: number } | null>(null);
  const fade = useRef<{ pointerId: number; x: number; which: "in" | "out"; base: number; last: number } | null>(null);

  const [a, b] = block.shown;
  const offset = slipOffset ?? (block.live?.mode === "start" ? music.offset + (a - at) : music.offset);
  const left = pad + a * pps;
  const w = Math.max(8, (b - a) * pps);
  const fadeIn = Math.min((b - a) / 2, fadeLive?.which === "in" ? fadeLive.value : music.fadeIn);
  const fadeOut = Math.min((b - a) / 2, fadeLive?.which === "out" ? fadeLive.value : music.fadeOut);

  const bodyDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.altKey) {
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      slip.current = { pointerId: e.pointerId, x: e.clientX, base: music.offset, last: music.offset };
      return;
    }
    block.handlers("move").onPointerDown(e);
  };
  const bodyMove = (e: React.PointerEvent) => {
    const s = slip.current;
    if (s && s.pointerId === e.pointerId) {
      // Dragged right, the song moves right: an earlier part of it plays here.
      s.last = Math.round(Math.min(maxOffset, Math.max(0, s.base - (e.clientX - s.x) / pps)) * 1000) / 1000;
      setSlipOffset(s.last);
      return;
    }
    block.handlers("move").onPointerMove(e);
  };
  const bodyUp = (e: React.PointerEvent) => {
    const s = slip.current;
    if (s && s.pointerId === e.pointerId) {
      slip.current = null;
      setSlipOffset(null);
      if (Math.abs(s.last - s.base) > 0.001) onPlace({ at, until, offset: s.last }, "Pick the part of the song");
      return;
    }
    block.handlers("move").onPointerUp(e);
  };

  const fadeDown = (which: "in" | "out") => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const base = which === "in" ? music.fadeIn : music.fadeOut;
    fade.current = { pointerId: e.pointerId, x: e.clientX, which, base, last: base };
  };
  const fadeMove = (e: React.PointerEvent) => {
    const f = fade.current;
    if (!f || f.pointerId !== e.pointerId) return;
    const dx = (e.clientX - f.x) / pps;
    f.last = Math.round(Math.min(5, (until - at) / 2, Math.max(0, f.base + (f.which === "in" ? dx : -dx))) * 10) / 10;
    setFadeLive({ which: f.which, value: f.last });
  };
  const fadeUp = (e: React.PointerEvent) => {
    const f = fade.current;
    fade.current = null;
    setFadeLive(null);
    if (!f || f.pointerId !== e.pointerId || f.last === f.base) return;
    onFades(f.which === "in" ? { fadeIn: f.last, fadeOut: music.fadeOut } : { fadeIn: music.fadeIn, fadeOut: f.last });
  };

  return (
    <div className="relative" style={{ height: MUSIC_H }}>
      <div
        role="button"
        tabIndex={-1}
        aria-label={`Music: ${music.name}, ${formatLength(b - a)}`}
        aria-pressed={selected}
        title={`Drag to move the song. Drag an end to cut it. ${ALT_KEY_NAME}-drag to pick the part of the song.`}
        onPointerDown={bodyDown}
        onPointerMove={bodyMove}
        onPointerUp={bodyUp}
        onPointerCancel={bodyUp}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "group/music absolute top-0 h-full cursor-grab touch-none overflow-hidden rounded-md bg-violet-500/15 active:cursor-grabbing",
          selected ? "ring-2 ring-violet-500" : "ring-1 ring-inset ring-violet-500/25",
          slipOffset !== null && "cursor-ew-resize",
        )}
        style={{ left, width: w }}
        data-lane="music"
        data-music-at={a.toFixed(2)}
        data-music-until={b.toFixed(2)}
      >
        <Waveform path={music.path} from={offset} seconds={b - a} width={w} height={MUSIC_H} />
        {/* The fades, as the level they ramp from. */}
        <svg className="pointer-events-none absolute inset-0 size-full" preserveAspectRatio="none" viewBox={`0 0 ${w} ${MUSIC_H}`} aria-hidden>
          {fadeIn > 0 && <polygon points={`0,0 ${fadeIn * pps},0 0,${MUSIC_H}`} className="fill-background/55" />}
          {fadeOut > 0 && <polygon points={`${w},0 ${w - fadeOut * pps},0 ${w},${MUSIC_H}`} className="fill-background/55" />}
        </svg>
        <span className="pointer-events-none absolute bottom-0.5 left-3 flex max-w-[calc(100%-12px)] items-center gap-1 truncate text-[10px] leading-4 font-medium text-violet-700 dark:text-violet-300">
          <Music className="size-3 shrink-0" />
          <span className="truncate">{music.name}</span>
          {(block.live || slipOffset !== null) && <span className="font-normal nums"> · {slipOffset !== null ? `from ${formatLength(offset)} in the song` : formatLength(b - a)}</span>}
        </span>
        {block.live?.snappedAt != null && (
          <span className={cn("pointer-events-none absolute inset-y-0 w-0.5 bg-primary", block.live.snappedAt === a ? "left-0" : "right-0")} data-snap-guide />
        )}
        {(["start", "end"] as const).map((edge) => (
          <div
            key={edge}
            role="slider"
            aria-label={edge === "start" ? "Start of the song" : "End of the song"}
            aria-valuenow={edge === "start" ? a : b}
            tabIndex={-1}
            {...block.handlers(edge)}
            className={cn(
              "absolute top-0 z-10 flex h-full w-2.5 cursor-ew-resize touch-none items-center justify-center opacity-0 transition-opacity duration-100 group-hover/music:opacity-100",
              edge === "start" ? "left-0" : "right-0",
              (selected || block.live?.mode === edge) && "opacity-100",
            )}
            data-music-edge={edge}
          >
            <span className="h-4 w-1 rounded-full bg-violet-500 shadow ring-1 ring-black/20" />
          </div>
        ))}
        {(["in", "out"] as const).map((which) => (
          <div
            key={which}
            role="slider"
            aria-label={which === "in" ? "Fade in" : "Fade out"}
            aria-valuenow={which === "in" ? fadeIn : fadeOut}
            tabIndex={-1}
            onPointerDown={fadeDown(which)}
            onPointerMove={fadeMove}
            onPointerUp={fadeUp}
            onPointerCancel={fadeUp}
            onClick={(e) => e.stopPropagation()}
            title={which === "in" ? "Drag to fade in longer" : "Drag to fade out longer"}
            className={cn(
              "absolute top-0 z-20 -mt-px size-2.5 -translate-x-1/2 cursor-ew-resize touch-none rounded-full border border-violet-500 bg-background opacity-0 transition-opacity duration-100 group-hover/music:opacity-100",
              (selected || fadeLive?.which === which) && "opacity-100",
            )}
            style={{ left: which === "in" ? Math.max(5, fadeIn * pps) : Math.min(w - 5, w - fadeOut * pps) }}
            data-music-fade={which}
          />
        ))}
      </div>
    </div>
  );
}

/** The song's loudness from second `from` of it, `seconds` long, drawn across the block. */
function Waveform({ path, from, seconds, width, height }: { path: string; from: number; seconds: number; width: number; height: number }) {
  const peaks = useMusicPeaks(path);
  const ref = useRef<HTMLCanvasElement>(null);
  const px = Math.max(1, Math.min(4096, Math.round(width)));
  useEffect(() => {
    const c = ref.current;
    if (!c || !peaks) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(px * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = getComputedStyle(c).color;
    const mid = c.height / 2 + 3 * dpr;
    const amp = (c.height / 2 - 5 * dpr) * 0.95;
    for (let x = 0; x < c.width; x++) {
      const t = from + (x / c.width) * seconds;
      const i0 = Math.floor(t * PEAKS_PER_SECOND);
      const i1 = Math.max(i0 + 1, Math.floor((from + ((x + 1) / c.width) * seconds) * PEAKS_PER_SECOND));
      let v = 0;
      for (let i = i0; i < i1 && i < peaks.length; i++) v = Math.max(v, peaks[i]);
      const h = Math.max(dpr * 0.5, v * amp);
      g.fillRect(x, mid - h, 1, h * 2);
    }
  }, [peaks, from, seconds, px, height]);
  if (!peaks) return null;
  return <canvas ref={ref} className="pointer-events-none absolute inset-0 size-full text-violet-500/45" aria-hidden data-waveform />;
}
