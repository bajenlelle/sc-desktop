/**
 * The highlight's timeline: every clip as a block as long as it plays, end to end with no gaps, over a ruler of the
 * whole video, with the playhead across both (2026-12-02, the highlight editor, step 5).
 *
 * - A block shows its game's frames (lib/highlight-filmstrips.ts), cut to the 9:16 window when the video is 9:16.
 * - Drag a block to move it: the others make room (framer's Reorder), and the new order is one step of the history.
 * - Drag a block's edge to trim it. The edge follows the pointer from where it was grabbed; the end moves the rest
 *   of the video with it, the start keeps the block's end where it is and the rest closes up when it's let go. The
 *   game's footage beyond the clip shows dimmed while an edge moves, the preview shows the frame under the edge,
 *   and the edge snaps to the playhead and to the play's own moment.
 * - Click a block to select it with the playhead where it was clicked; double-click to zoom to it.
 * - The ruler and the empty track scrub. ⌘ or pinch zooms around the pointer; Fit shows the whole video.
 * - In 9:16 a Follow lane under each clip says how its window moves (following the player, set by hand, centred),
 *   with a dot where the window was set by hand. It belongs to its clip and moves with it.
 * - Cards (an intro, a card of text) are blocks on the same track: moved like a clip, selected to change their words
 *   and length in the inspector.
 *
 * Positions are written outside React while things move (the playhead every frame); React lays out the blocks.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate, motion, Reorder, useDragControls } from "framer-motion";
import { Minus, Plus, Scissors } from "lucide-react";
import { cxAt } from "@scoutable/shared/lib/crop-path";
import { segmentTimeline } from "@scoutable/shared/lib/clip-timeline";
import { END_CARD_ID, renderedTimeOf, replayId } from "@scoutable/shared/lib/highlight-export-plan";
import type { SubjectPlay } from "@scoutable/shared/lib/highlight-games";
import { clipKeyframes, cutClock, type HighlightMusic, type HighlightCardItem, type HighlightClipItem, type HighlightItem } from "@scoutable/shared/lib/highlight-project";
import type { Sequence } from "@scoutable/shared/lib/highlight-sequence";
import { clampPps, fitScale, rulerLabel, rulerTicks, snapTo, trimLimits, zoomAround } from "@scoutable/shared/lib/highlight-timeline";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { formatLength } from "@/components/highlight/highlight-parts";
import { subjectPlayName } from "@/components/highlight/plays-panel";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useFilmstrip } from "@/lib/highlight-filmstrips";
import { useBlockDrag } from "@/components/highlight/use-block-drag";
import { MUSIC_H, MusicBlock } from "@/components/highlight/music-block";
import { freeRoom, MIN_ZOOM_SECONDS, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import type { SequencePlayer } from "@/lib/sequence-player";
import { cn } from "@/lib/utils";

const TRACK_H = 72;
const RULER_H = 20;
/** The Follow lane under each clip in 9:16: how its window moves. */
const LANE_H = 18;
const LANE_GAP = 4;
const PAD = 12;
/** Footage shown beyond a clip's edges while one moves, seconds. */
const BEYOND = 8;
/** An edge snaps within this many pixels. */
const SNAP_PX = 8;

interface Trim {
  id: string;
  edge: "in" | "out";
  value: number;
}

export function Timeline({
  items,
  sequence,
  player,
  selected,
  playing,
  vertical,
  matchById,
  missingVideo,
  playOf,
  framing,
  sourceDuration,
  inactive = false,
  music = null,
  videoSeconds = 0,
  musicSelected = false,
  onSelectMusic,
  onMusicPlace,
  onMusicFades,
  reveal = null,
  onSelect,
  onDeselect,
  onFraming,
  onReorder,
  onTrim,
  onReplay,
  zoomSelected = null,
  onSelectZoom,
  onZoom,
  onSplit,
}: {
  /** The clips and cards in order. */
  items: HighlightItem[];
  /** The preview's sequence: where each clip sits and how long it plays. */
  sequence: Sequence;
  player: SequencePlayer;
  selected: string | null;
  playing: string | null;
  vertical: boolean;
  matchById: ReadonlyMap<string, StoredMatch>;
  missingVideo: ReadonlySet<string>;
  playOf: (playKey: string | null) => SubjectPlay | undefined;
  framing: ReadonlySet<string>;
  /** How long a game's video is, seconds, when known. */
  sourceDuration: (matchId: string) => number | undefined;
  /** The preview shows something else (a game being cut from): no playhead, nothing to press. */
  inactive?: boolean;
  /** The song: a row of its own under the clips, where it plays in the video. */
  music?: HighlightMusic | null;
  /** How long the video is, seconds (the song's room). */
  videoSeconds?: number;
  musicSelected?: boolean;
  onSelectMusic?: () => void;
  onMusicPlace?: (next: { at: number; until: number; offset: number }, label: string) => void;
  onMusicFades?: (fades: { fadeIn: number; fadeOut: number }) => void;
  /** Bring this item into view and make it glow a moment (a clip just cut from a game); `n` counts each time. */
  reveal?: { id: string; n: number } | null;
  onSelect: (id: string) => void;
  /** The empty track was clicked: nothing selected, the whole video's settings. */
  onDeselect?: () => void;
  /** Open a clip's framing (its Follow lane was clicked). */
  onFraming?: (id: string) => void;
  onReorder: (ids: string[]) => void;
  onTrim: (id: string, ends: { in?: number; out?: number }) => void;
  /** A clip's replay moved or trimmed to another stretch of it (source seconds). */
  onReplay?: (id: string, range: [number, number]) => void;
  /** The zoom selected (its clip's id and its own), when one is. */
  zoomSelected?: { clipId: string; zoomId: string } | null;
  onSelectZoom?: (clipId: string, zoomId: string) => void;
  /** A zoom moved or trimmed (source seconds). */
  onZoom?: (clipId: string, zoom: ZoomSection) => void;
  onSplit: () => void;
}) {
  const reduced = useReducedMotionSafe();
  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [pps, setPps] = useState(20);
  const zoomed = useRef(false);
  const [trim, setTrim] = useState<Trim | null>(null);
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const dragOrderRef = useRef<string[] | null>(null);
  const dragging = useRef(false);

  const duration = sequence.duration;
  const byId = useMemo(() => new Map(items.map((c) => [c.id, c])), [items]);
  const ids = dragOrder ?? items.map((c) => c.id);
  const hasClip = items.some((i) => i.kind === "clip");
  useEffect(() => {
    setDragOrder(null);
    dragOrderRef.current = null;
  }, [items]);
  const dragEnd = () => {
    window.setTimeout(() => { dragging.current = false; }, 100);
    const next = dragOrderRef.current;
    if (next && next.some((x, k) => x !== items[k]?.id)) onReorder(next);
    else setDragOrder(null);
  };

  // Fit the whole video until the user zooms.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || zoomed.current) return;
    const fit = () => setPps(fitScale(duration, el.clientWidth, PAD * 2 + 80));
    fit();
    const observer = new ResizeObserver(() => !zoomed.current && fit());
    observer.observe(el);
    return () => observer.disconnect();
  }, [duration]);

  const zoomTo = useCallback((nextPps: number, anchorX?: number, smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    zoomed.current = true;
    const anchor = anchorX ?? el.clientWidth / 2;
    const target = zoomAround({ pps, scrollLeft: el.scrollLeft }, nextPps, anchor);
    if (!smooth || reduced) {
      setPps(target.pps);
      requestAnimationFrame(() => { el.scrollLeft = target.scrollLeft; });
      return;
    }
    const from = { pps, scroll: el.scrollLeft };
    animate(0, 1, {
      ...springs.standard,
      onUpdate: (k) => {
        setPps(from.pps + (target.pps - from.pps) * k);
        el.scrollLeft = from.scroll + (target.scrollLeft - from.scroll) * k;
      },
    });
  }, [pps, reduced]);

  // A clip that just came in: scrolled into view (a spring, or at once with reduced motion), then a glow that fades.
  const [glow, setGlow] = useState<{ id: string; n: number } | null>(null);
  const revealed = useRef(-1);
  useEffect(() => {
    const el = scrollRef.current;
    if (!reveal || !el || revealed.current === reveal.n) return;
    const range = sequence.itemRange.get(reveal.id);
    if (!range) return;
    revealed.current = reveal.n;
    const a = PAD + range[0] * pps;
    const b = PAD + range[1] * pps;
    const inView = a >= el.scrollLeft + 24 && b <= el.scrollLeft + el.clientWidth - 24;
    if (!inView) {
      const to = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, (a + b) / 2 - el.clientWidth / 2));
      if (reduced) el.scrollLeft = to;
      else animate(el.scrollLeft, to, { ...springs.standard, onUpdate: (v) => { el.scrollLeft = v; } });
    }
    setGlow({ id: reveal.id, n: reveal.n });
  }, [reveal, sequence, pps, reduced]);

  const fit = () => {
    const el = scrollRef.current;
    if (!el) return;
    zoomed.current = false;
    setPps(fitScale(duration, el.clientWidth, PAD * 2 + 80));
    el.scrollLeft = 0;
  };

  // ⌘-scroll and pinch zoom around the pointer (WebView2 sends a wheel with ctrlKey; WKWebView a gesture).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomTo(pps * Math.exp(-e.deltaY * 0.01), e.clientX - rect.left);
    };
    let base = pps;
    const onStart = (e: Event) => {
      e.preventDefault();
      base = pps;
    };
    const onChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number };
      const rect = el.getBoundingClientRect();
      zoomTo(base * g.scale, (g.clientX ?? rect.left + rect.width / 2) - rect.left);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onStart);
    el.addEventListener("gesturechange", onChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onStart);
      el.removeEventListener("gesturechange", onChange);
    };
  }, [pps, zoomTo]);

  // The playhead, every frame; while playing it keeps itself in view.
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      const x = PAD + player.time() * pps;
      if (x !== last && playheadRef.current) {
        playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
        last = x;
        const el = scrollRef.current;
        if (el && player.getSnapshot().playing && (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40)) {
          el.scrollLeft = Math.max(0, x - el.clientWidth * 0.2);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, pps]);

  const scrubAt = (clientX: number) => {
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    player.seek((clientX - rect.left + el.scrollLeft - PAD) / pps);
  };
  const scrubbing = useRef<number | null>(null);
  const scrubHandlers = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || e.target !== e.currentTarget) return;
      player.pause();
      scrubbing.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      scrubAt(e.clientX);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (scrubbing.current === e.pointerId) scrubAt(e.clientX);
    },
    onPointerUp: () => {
      scrubbing.current = null;
    },
  };

  const ticks = useMemo(() => rulerTicks(pps, duration), [pps, duration]);
  const trackH = vertical ? TRACK_H + LANE_GAP + LANE_H : TRACK_H;
  const width = PAD * 2 + duration * pps + 80;
  const endRange = sequence.itemRange.get(END_CARD_ID);
  const endCard = endRange ? ([END_CARD_ID, endRange] as const) : null;
  const playheadSource = () => {
    const snap = player.getSnapshot();
    return snap.itemId ? player.pictureTime() : null;
  };

  return (
    <div className={cn("flex flex-col select-none", inactive && "pointer-events-none opacity-70")} aria-label="Timeline" role="region">
      <div className="flex h-9 items-center gap-1 px-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="sm" onClick={onSplit} disabled={!hasClip}>
              <Scissors />
              Split
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Split the clip at the playhead <Kbd>S</Kbd></TooltipContent>
        </Tooltip>
        <span className="flex-1" />
        <Button variant="ghost" size="icon-xs" aria-label="Zoom out" onClick={() => zoomTo(pps / 1.5, undefined, true)}><Minus /></Button>
        <Button variant="ghost" size="icon-xs" aria-label="Zoom in" onClick={() => zoomTo(pps * 1.5, undefined, true)}><Plus /></Button>
        <Button variant="ghost" size="xs" onClick={fit}>Fit</Button>
      </div>
      <div ref={scrollRef} className="relative overflow-x-auto overflow-y-hidden pb-2" data-pps={pps.toFixed(2)}>
        <div className="relative" style={{ width }}>
          <div className="relative cursor-pointer select-none" style={{ height: RULER_H }} {...scrubHandlers} aria-label="Ruler">
            {ticks.map((t) => (
              <span key={t.t} className="pointer-events-none absolute bottom-0" style={{ left: PAD + t.t * pps }}>
                <span className={cn("absolute bottom-0 w-px", t.major ? "h-2 bg-muted-foreground/60" : "h-1 bg-muted-foreground/30")} />
                {t.major && <span className="absolute bottom-2 left-1 text-[10px] text-muted-foreground nums">{rulerLabel(t.t)}</span>}
              </span>
            ))}
          </div>
          <div
            className="relative flex"
            style={{ height: trackH, paddingLeft: PAD }}
            {...scrubHandlers}
            onPointerDown={(e) => {
              if (e.button === 0 && e.target === e.currentTarget) onDeselect?.();
              scrubHandlers.onPointerDown(e);
            }}
            data-track
          >
            <Reorder.Group
              as="div"
              axis="x"
              values={ids}
              onReorder={(next) => {
                dragOrderRef.current = next;
                setDragOrder(next);
              }}
              className="flex h-full"
            >
              {ids.flatMap((id) => {
                const clip = byId.get(id);
                const range = sequence.itemRange.get(id);
                if (!clip) return [];
                if (clip.kind === "card") {
                  return [
                    <TimelineCard
                      key={id}
                      item={clip}
                      seconds={range ? range[1] - range[0] : 0}
                      pps={pps}
                      reduced={reduced}
                      selected={selected === id}
                      playing={playing === id}
                      height={TRACK_H}
                      onDragStart={() => { dragging.current = true; }}
                      onDragEnd={dragEnd}
                      onClick={() => {
                        if (dragging.current) return;
                        onSelect(id);
                        if (range) player.seek(range[0]);
                      }}
                    />,
                  ];
                }
                const seconds = range ? range[1] - range[0] : clip.out - clip.in;
                const replayRange = sequence.itemRange.get(replayId(id));
                return [
                  <TimelineClip
                    key={id}
                    clip={clip}
                    replaySeconds={replayRange ? replayRange[1] - replayRange[0] : 0}
                    pps={pps}
                    reduced={reduced}
                    selected={selected === id}
                    playing={playing === id}
                    vertical={vertical}
                    match={matchById.get(clip.source.matchId)}
                    missing={missingVideo.has(clip.source.matchId)}
                    play={playOf(clip.source.playKey)}
                    cutAt={clip.source.playKey ? null : cutClock(clip, matchById.get(clip.source.matchId)?.events ?? [])}
                    glow={glow?.id === id ? glow.n : null}
                    framing={!!clip.source.playKey && framing.has(clip.source.playKey)}
                    trim={trim?.id === id ? trim : null}
                    sourceDuration={sourceDuration(clip.source.matchId)}
                    snapTargets={() => {
                      const at = playheadSource();
                      return [...(at !== null && player.getSnapshot().itemId === id ? [at] : []), ...(clip.source.anchorAt !== null ? [clip.source.anchorAt] : [])];
                    }}
                    onDragStart={() => { dragging.current = true; }}
                    onDragEnd={dragEnd}
                    onFraming={onFraming ? () => onFraming(id) : undefined}
                    onClick={(offsetSeconds) => {
                      if (dragging.current) return;
                      onSelect(id);
                      if (range) player.seek(range[0] + Math.min(seconds - 0.04, Math.max(0, offsetSeconds)));
                    }}
                    onDoubleClick={() => {
                      const el = scrollRef.current;
                      if (!el || !range) return;
                      const target = clampPps((el.clientWidth - 160) / Math.max(1, seconds));
                      zoomed.current = true;
                      const from = { pps, scroll: el.scrollLeft };
                      const toScroll = Math.max(0, PAD + range[0] * target - 80);
                      animate(0, 1, {
                        ...(reduced ? { duration: 0 } : springs.standard),
                        onUpdate: (k) => {
                          setPps(from.pps + (target - from.pps) * k);
                          el.scrollLeft = from.scroll + (toScroll - from.scroll) * k;
                        },
                      });
                    }}
                    onReplayClick={() => {
                      if (dragging.current) return;
                      onSelect(id);
                      if (replayRange) player.seek(replayRange[0]);
                      requestAnimationFrame(() => document.querySelector("[data-inspector-replay]")?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" }));
                    }}
                    onReplayPeek={(t) => {
                      const file = matchById.get(clip.source.matchId)?.videoUrl;
                      if (file) player.peek(id, file, t);
                    }}
                    zoomSelected={zoomSelected?.clipId === id ? zoomSelected.zoomId : null}
                    onSelectZoom={(zid) => {
                      if (dragging.current) return;
                      onSelectZoom?.(id, zid);
                    }}
                    onZoom={(z) => onZoom?.(id, z)}
                    onReplay={(r) => {
                      onReplay?.(id, r);
                      if (replayRange) player.seek(replayRange[0]);
                    }}
                    onTrimMove={(t) => {
                      setTrim(t);
                      const file = matchById.get(clip.source.matchId)?.videoUrl;
                      if (file) player.peek(id, file, t.edge === "in" ? t.value : t.value - 0.04);
                    }}
                    onTrimEnd={(t) => {
                      setTrim(null);
                      if (t) onTrim(id, { [t.edge]: t.value });
                      const start = sequence.itemRange.get(id)?.[0];
                      if (start !== undefined) player.seek(start);
                    }}
                  />,
                ];
              })}
            </Reorder.Group>
            {endCard && (
              <div className="ml-px flex shrink-0 items-center justify-center rounded-md bg-fill-2 text-[11px] text-muted-foreground" style={{ width: (endCard[1][1] - endCard[1][0]) * pps, height: TRACK_H }} title="End card">
                {(endCard[1][1] - endCard[1][0]) * pps > 50 ? "End card" : ""}
              </div>
            )}
          </div>
          {music && videoSeconds > 0 && (
            <div className="mt-1" onPointerDown={(e) => e.target === e.currentTarget && onDeselect?.()}>
              <MusicBlock
                music={music}
                total={videoSeconds}
                pps={pps}
                pad={PAD}
                selected={musicSelected}
                snapTargets={() => [0, videoSeconds, ...[...sequence.itemRange.values()].map(([start]) => start)]}
                onSelect={() => onSelectMusic?.()}
                onPlace={(next, label) => onMusicPlace?.(next, label)}
                onFades={(f) => onMusicFades?.(f)}
              />
            </div>
          )}
          <div ref={playheadRef} className={cn("pointer-events-none absolute top-0 left-0 z-20", inactive && "hidden")} style={{ height: RULER_H + trackH + (music ? MUSIC_H + 4 : 0) }} aria-hidden>
            <div className="absolute -left-[5px] top-0 size-2.5 rounded-full bg-destructive" />
            <div className="absolute left-0 top-0 h-full w-px -translate-x-1/2 bg-destructive" />
          </div>
        </div>
      </div>
    </div>
  );
}

function TimelineClip({
  onFraming,
  clip,
  replaySeconds,
  pps,
  reduced,
  selected,
  playing,
  vertical,
  match,
  missing,
  play,
  cutAt,
  glow,
  framing,
  trim,
  sourceDuration,
  snapTargets,
  onDragStart,
  onDragEnd,
  onClick,
  onDoubleClick,
  onTrimMove,
  onTrimEnd,
  onReplayClick,
  onReplayPeek,
  onReplay,
  zoomSelected,
  onSelectZoom,
  onZoom,
}: {
  clip: HighlightClipItem;
  /** How long its slowed replay plays after it; 0 without one. */
  replaySeconds: number;
  pps: number;
  reduced: boolean;
  selected: boolean;
  playing: boolean;
  vertical: boolean;
  match: StoredMatch | undefined;
  missing: boolean;
  play: SubjectPlay | undefined;
  /** A stretch cut by hand: where it is in the game ("Q3 04:12"). */
  cutAt: string | null;
  /** Glowing a moment after it came in; the number starts it again. */
  glow: number | null;
  framing: boolean;
  trim: Trim | null;
  sourceDuration: number | undefined;
  snapTargets: () => number[];
  onDragStart: () => void;
  onDragEnd: () => void;
  onClick: (offsetSeconds: number) => void;
  onDoubleClick: () => void;
  onTrimMove: (t: Trim) => void;
  onTrimEnd: (t: Trim | null) => void;
  onFraming?: () => void;
  onReplayClick: () => void;
  /** The frame at this source second, in the preview, while the replay's stretch is dragged. */
  onReplayPeek: (t: number) => void;
  onReplay: (range: [number, number]) => void;
  zoomSelected: string | null;
  onSelectZoom: (zoomId: string) => void;
  onZoom: (zoom: ZoomSection) => void;
}) {
  const controls = useDragControls();
  const file = match?.videoUrl && !missing ? match.videoUrl : null;
  const strip = useFilmstrip(file, clip.in - BEYOND, clip.out + BEYOND);
  // The clip as it is now, the edge being dragged included, cut as the export cuts it: slowed stretches and held
  // frames take their own room.
  const a = trim?.edge === "in" ? trim.value : clip.in;
  const b = trim?.edge === "out" ? trim.value : clip.out;
  const drawings = clip.drawings ?? [];
  const slows = clip.slows ?? [];
  const cut = useMemo(() => segmentTimeline(drawings, slows, a, b), [drawings, slows, a, b]);
  const was = useMemo(() => segmentTimeline(drawings, slows, clip.in, clip.out).duration, [drawings, slows, clip.in, clip.out]);
  /** Where source second `t` is on the block, px; the footage beyond the clip at its own pace. */
  const xOf = (t: number) => (t < a ? (t - a) * pps : t > b ? (cut.duration + t - b) * pps : renderedTimeOf(cut.pieces, a, b, t) * pps);
  const w = Math.max(6, cut.duration * pps);
  // Dragging the start keeps the end where it is: the block grows or shrinks to the left.
  const shift = trim?.edge === "in" ? (cut.duration - was) * pps : 0;
  // The replay's stretch: its ends trim it, its body slides it along the clip (same length); 1:1 on screen at its speed.
  const rate = clip.replay?.rate ?? 0.5;
  const replay = useBlockDrag({
    range: clip.replay ? [clip.replay.from, clip.replay.to] : [clip.in, clip.in],
    pxPerSecond: pps / rate,
    bounds: { min: clip.in, max: clip.out, minLength: 0.5 },
    snapTargets: () => (clip.source.anchorAt !== null ? [clip.source.anchorAt] : []),
    onLive: (l) => onReplayPeek(l.mode === "end" ? l.range[1] - 0.04 : l.range[0]),
    onCommit: (r) => onReplay(r),
    onClick: () => onReplayClick(),
  });
  const replayW = replay.live ? ((replay.shown[1] - replay.shown[0]) / rate) * pps : replaySeconds * pps;
  const kfs = clipKeyframes(clip);
  const name = play ? subjectPlayName(play) : (cutAt ?? "Your cut");
  const byHand = !play && !clip.source.playKey;
  const hasText = (clip.texts ?? []).some((x) => x.role === "text" && x.text.trim());
  const grab = useRef<{ pointerId: number; x: number; value: number; edge: "in" | "out" } | null>(null);

  const edgeDown = (edge: "in" | "out") => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { pointerId: e.pointerId, x: e.clientX, value: edge === "in" ? clip.in : clip.out, edge };
  };
  const edgeMove = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const limits = trimLimits(clip, g.edge, sourceDuration);
    const raw = g.value + (e.clientX - g.x) / pps;
    const snapped = snapTo(raw, snapTargets(), SNAP_PX / pps);
    onTrimMove({ id: clip.id, edge: g.edge, value: Math.round(Math.min(limits.max, Math.max(limits.min, snapped)) * 1000) / 1000 });
  };
  const edgeUp = (e: React.PointerEvent) => {
    const g = grab.current;
    grab.current = null;
    if (!g || g.pointerId !== e.pointerId) return;
    onTrimEnd(trim && Math.abs(trim.value - g.value) > 0.001 ? trim : null);
  };

  return (
    <Reorder.Item
      as="div"
      value={clip.id}
      dragListener={false}
      dragControls={controls}
      transition={reduced ? { duration: 0 } : springs.standard}
      whileDrag={{ scale: 1.03, zIndex: 30 }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn("relative flex h-full shrink-0 px-px", trim && "z-10")}
      style={{ width: w + replayW + 2, marginLeft: -shift }}
      data-clip-id={clip.id}
      data-crop={clip.crop.mode}
      data-selected={selected || undefined}
    >
      <div className="flex shrink-0 flex-col" style={{ width: w }}>
        <div
          role="button"
          tabIndex={-1}
          aria-label={play ? `${name}, ${formatLength(clip.out - clip.in)}` : name}
          aria-pressed={selected}
          onPointerDown={(e) => {
            if (e.button === 0) controls.start(e);
          }}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            onClick((e.clientX - rect.left) / pps);
          }}
          onDoubleClick={onDoubleClick}
          style={{ height: TRACK_H }}
          className={cn(
            "group/clip relative shrink-0 cursor-grab touch-none rounded-md bg-fill-2 active:cursor-grabbing",
            replayW > 0 && "rounded-r-none",
            trim ? "overflow-visible" : "overflow-hidden",
            selected && "ring-2 ring-primary",
          )}
        >
          {strip.map((f) => {
            const outside = f.t + 1 <= a || f.t >= b;
            if (!trim && outside) return null;
            const left = xOf(f.t);
            return (
              <img
                key={f.t}
                src={f.url}
                alt=""
                draggable={false}
                className={cn("pointer-events-none absolute top-0 h-full object-cover", outside && "opacity-30 grayscale")}
                style={{ left, width: Math.max(1, xOf(f.t + 1) - left) + 0.5, objectPosition: vertical ? `${cxAt(kfs, f.t + 0.5) * 100}% 50%` : "50% 50%" }}
              />
            );
          })}
          {/* Slowed stretches and held frames, where they are in the clip. */}
          {slows.map((sl) => (
            <span
              key={sl.id}
              className="pointer-events-none absolute bottom-0 flex h-4 items-center overflow-hidden bg-amber-400/80 px-1 text-[10px] font-semibold text-black"
              style={{ left: xOf(sl.t), width: Math.max(2, xOf(sl.t + sl.length) - xOf(sl.t)) }}
              data-effect="slow"
            >
              {sl.rate === 0.5 ? "½×" : "¼×"}
            </span>
          ))}
          {(clip.zooms ?? []).map((z) => (
            <ZoomBlock
              key={z.id}
              zoom={z}
              clip={clip}
              pps={pps}
              xOf={xOf}
              selected={zoomSelected === z.id}
              onSelect={() => onSelectZoom(z.id)}
              onChange={onZoom}
            />
          ))}
          {cut.windows.map((wd) => (
            <span
              key={wd.drawing.id}
              className="pointer-events-none absolute bottom-0 flex h-4 items-center overflow-hidden bg-sky-400/85 px-1 text-[10px] font-semibold text-black"
              style={{ left: wd.from * pps, width: Math.max(2, (wd.to - wd.from) * pps) }}
              data-effect="freeze"
            >
              Freeze
            </span>
          ))}
          <div className={cn("pointer-events-none absolute inset-0 rounded-md ring-1 ring-inset", replayW > 0 && "rounded-r-none", selected ? "ring-transparent" : "ring-black/10 dark:ring-white/10")} />
          <span className="pointer-events-none absolute top-1 left-1.5 max-w-[calc(100%-12px)] truncate rounded bg-black/55 px-1 text-[10px] leading-4 font-medium text-white">
            {byHand && <Scissors className="mr-0.5 inline size-2.5 align-[-1px]" aria-label="Cut by you" />}
            {name}
            <span className="font-normal text-white/70 nums"> {formatLength(b - a)}</span>
          </span>
          {hasText && <span className="pointer-events-none absolute top-1 right-3 rounded bg-black/55 px-1 text-[10px] leading-4 font-semibold text-white" title="Has text">T</span>}
          {framing && <span className="pointer-events-none absolute bottom-5 left-1.5 rounded bg-black/55 px-1 text-[10px] text-white">Framing…</span>}
          {playing && <span className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
          {glow !== null && (
            <motion.span
              key={glow}
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-md ring-2 ring-primary shadow-[0_0_16px_2px] shadow-primary/60"
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 1.2, ease: "easeOut" }}
              data-glow
            />
          )}
          {(["in", "out"] as const).map((edge) => (
            <div
              key={edge}
              role="slider"
              aria-label={edge === "in" ? `Start of ${name}` : `End of ${name}`}
              aria-valuenow={edge === "in" ? a : b}
              tabIndex={-1}
              onPointerDown={edgeDown(edge)}
              onPointerMove={edgeMove}
              onPointerUp={edgeUp}
              onPointerCancel={edgeUp}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "absolute top-0 z-10 flex h-full w-2.5 cursor-ew-resize touch-none items-center justify-center opacity-0 transition-opacity duration-100 group-hover/clip:opacity-100",
                edge === "in" ? "left-0" : "right-0",
                (selected || trim?.edge === edge) && "opacity-100",
              )}
            >
              <span className="h-7 w-1 rounded-full bg-white shadow ring-1 ring-black/20" />
            </div>
          ))}
        </div>
        {vertical && <FollowLane clip={clip} framing={framing} xOf={xOf} onClick={() => (onFraming ? onFraming() : onClick(0))} />}
      </div>
      {replayW > 0 && (
        <div
          role="button"
          tabIndex={-1}
          aria-label={`Slow-mo replay, ${formatLength(replay.shown[1] - replay.shown[0])} of the play`}
          {...replay.handlers("move")}
          className={cn(
            "group/replay relative flex shrink-0 cursor-grab touch-none items-center justify-center overflow-hidden rounded-r-md border-l border-dashed border-white/40 bg-fill-3 text-[10px] font-medium text-muted-foreground active:cursor-grabbing",
            replay.live && "ring-2 ring-primary/60",
          )}
          style={{ width: replayW, height: TRACK_H }}
          data-effect="replay"
          title="Slow-mo replay: drag to pick the moment, drag an end to make it longer or shorter"
        >
          <span className="pointer-events-none truncate px-1">
            {replayW > 44 ? `Replay ${rate === 0.25 ? "¼×" : "½×"}` : "↺"}
            {replay.live && replayW > 90 ? <span className="nums"> · {formatLength(replay.shown[1] - replay.shown[0])}</span> : null}
          </span>
          {replay.live?.snappedAt != null && (
            <span className={cn("pointer-events-none absolute inset-y-0 w-0.5 bg-primary", replay.live.snappedAt === replay.shown[0] ? "left-0" : "right-0")} data-snap-guide />
          )}
          {(["start", "end"] as const).map((edge) => (
            <div
              key={edge}
              role="slider"
              aria-label={edge === "start" ? "Start of the replay" : "End of the replay"}
              aria-valuenow={edge === "start" ? replay.shown[0] : replay.shown[1]}
              tabIndex={-1}
              {...replay.handlers(edge)}
              className={cn(
                "absolute top-0 z-10 flex h-full w-2.5 cursor-ew-resize touch-none items-center justify-center opacity-0 transition-opacity duration-100 group-hover/replay:opacity-100",
                edge === "start" ? "left-0" : "right-0",
                replay.live?.mode === edge && "opacity-100",
              )}
              data-replay-edge={edge}
            >
              <span className="h-7 w-1 rounded-full bg-white shadow ring-1 ring-black/20" />
            </div>
          ))}
        </div>
      )}
    </Reorder.Item>
  );
}

/** What a card says on its block. */
export function cardName(item: HighlightCardItem): string {
  const c = item.card;
  if (c.type === "intro") return c.fields.name.trim() ? `Intro · ${c.fields.name.trim()}` : "Intro card";
  if (c.type === "text") return c.text.trim() || "Text card";
  if (c.type === "potg") return c.name.trim() ? `Player of the game · ${c.name.trim()}` : "Player of the game";
  if (c.type === "result") return c.score ? `Result · ${c.score}` : "Result card";
  if (c.type === "end") return "End card";
  return c.type === "stats" ? "Stats card" : "Image";
}

/** A card on the track: a plain block as long as it shows, moved like a clip. */
function TimelineCard({ item, seconds, pps, reduced, selected, playing, height, onDragStart, onDragEnd, onClick }: {
  item: HighlightCardItem;
  /** How long it shows; 0 when the video leaves it out. */
  seconds: number;
  pps: number;
  reduced: boolean;
  selected: boolean;
  playing: boolean;
  height: number;
  onDragStart: () => void;
  onDragEnd: () => void;
  onClick: () => void;
}) {
  const controls = useDragControls();
  const w = Math.max(24, (seconds || item.seconds) * pps);
  const name = cardName(item);
  return (
    <Reorder.Item
      as="div"
      value={item.id}
      dragListener={false}
      dragControls={controls}
      transition={reduced ? { duration: 0 } : springs.standard}
      whileDrag={{ scale: 1.03, zIndex: 30 }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className="relative flex h-full shrink-0 px-px"
      style={{ width: w + 2 }}
      data-card-id={item.id}
      data-card-type={item.card.type}
      data-selected={selected || undefined}
    >
      <div
        role="button"
        tabIndex={-1}
        aria-label={`${name}, ${item.seconds} s`}
        aria-pressed={selected}
        onPointerDown={(e) => {
          if (e.button === 0) controls.start(e);
        }}
        onClick={onClick}
        style={{ height, width: w }}
        className={cn(
          "relative flex shrink-0 cursor-grab touch-none items-center overflow-hidden rounded-md bg-[#161b24] px-1.5 active:cursor-grabbing",
          selected ? "ring-2 ring-primary" : "ring-1 ring-inset ring-white/10",
          seconds === 0 && "opacity-50",
        )}
      >
        <span className="truncate text-[10px] leading-4 font-medium text-white/90">
          {name}
          <span className="font-normal text-white/60 nums"> {Number.isInteger(item.seconds) ? `${item.seconds} s` : `${item.seconds.toFixed(1)} s`}</span>
        </span>
        {playing && <span className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
      </div>
    </Reorder.Item>
  );
}

/** How the clip's window moves, in a word, and a dot where it was set by hand. */
function FollowLane({ clip, framing, xOf, onClick }: {
  clip: HighlightClipItem;
  framing: boolean;
  xOf: (t: number) => number;
  onClick: () => void;
}) {
  const crop = clip.crop;
  const [label, tone] = framing
    ? ["Following…", "bg-fill-1 text-muted-foreground"]
    : crop.mode === "auto"
      ? crop.check || crop.shotMissing
        ? ["Check", "bg-warning/15 text-warning"]
        : ["Follows", "bg-primary/12 text-primary"]
      : crop.mode === "manual"
        ? ["Set by you", "bg-fill-2 text-foreground"]
        : crop.mode === "pending"
          ? ["Waiting", "bg-fill-1 text-muted-foreground"]
          : ["Centred", "bg-fill-1 text-muted-foreground"];
  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={onClick}
      aria-label={`Window: ${label}`}
      title="Edit framing"
      className={cn("relative shrink-0 overflow-hidden rounded text-left text-[10px] font-medium leading-[18px]", tone)}
      style={{ height: LANE_H, marginTop: LANE_GAP }}
      data-follow={crop.mode}
    >
      <span className="relative z-10 px-1.5">{label}</span>
      {crop.mode === "manual" &&
        crop.keyframes
          .filter((k) => k.t >= clip.in && k.t <= clip.out)
          .map((k) => (
            <span key={k.t} className="absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/60" style={{ left: xOf(k.t) }} />
          ))}
    </button>
  );
}

/** A zoom on its clip's block: drag it to another moment, drag an end to make it longer or shorter, click to change it. */
function ZoomBlock({ zoom, clip, pps, xOf, selected, onSelect, onChange }: {
  zoom: ZoomSection;
  clip: HighlightClipItem;
  pps: number;
  xOf: (t: number) => number;
  selected: boolean;
  onSelect: () => void;
  onChange: (zoom: ZoomSection) => void;
}) {
  const room = freeRoom(clip.zooms ?? [], (zoom.from + zoom.to) / 2, { start: clip.in, end: clip.out }, zoom.id) ?? [clip.in, clip.out];
  const drag = useBlockDrag({
    range: [zoom.from, zoom.to],
    pxPerSecond: pps,
    bounds: { min: room[0], max: room[1], minLength: MIN_ZOOM_SECONDS },
    onCommit: ([from, to]) => onChange({ ...zoom, from, to }),
    onClick: () => onSelect(),
  });
  const [a, b] = drag.shown;
  const left = xOf(a);
  const w = Math.max(6, xOf(b) - left);
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`Zoom ${zoom.scale}×, ${formatLength(b - a)}`}
      aria-pressed={selected}
      title="Zoom: drag to move it, drag an end to change its length"
      {...drag.handlers("move")}
      className={cn(
        "group/zoom absolute bottom-[18px] z-[5] flex h-4 cursor-grab touch-none items-center overflow-hidden rounded-sm bg-indigo-400/85 px-1 text-[10px] font-semibold text-black active:cursor-grabbing",
        selected && "ring-2 ring-white",
      )}
      style={{ left, width: w }}
      data-effect="zoom"
      data-zoom-id={zoom.id}
    >
      <span className="pointer-events-none truncate">{w > 40 ? `Zoom ${zoom.scale}×` : "⊕"}</span>
      {(["start", "end"] as const).map((edge) => (
        <span
          key={edge}
          role="slider"
          aria-label={edge === "start" ? "Start of the zoom" : "End of the zoom"}
          aria-valuenow={edge === "start" ? a : b}
          tabIndex={-1}
          {...drag.handlers(edge)}
          className={cn("absolute inset-y-0 w-1.5 cursor-ew-resize touch-none bg-black/25 opacity-0 group-hover/zoom:opacity-100", edge === "start" ? "left-0" : "right-0", selected && "opacity-100")}
          data-zoom-edge={edge}
        />
      ))}
    </div>
  );
}
