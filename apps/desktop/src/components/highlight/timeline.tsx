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
 * - In 9:16 a badge on each clip says how its window moves (following the player, framed by hand, centred), with a
 *   mark along its foot where the window was set by hand; a click on it opens the framing.
 * - An Effects lane under each clip holds its slow motion, held frames and zooms (effects-lane.tsx).
 * - Cards (an intro, a card of text) are blocks on the same track: moved like a clip, selected to change their words
 *   and length in the inspector.
 *
 * Positions are written outside React while things move (the playhead every frame); React lays out the blocks.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate, motion, Reorder, useDragControls } from "framer-motion";
import { Crosshair, Film, Minus, Music, Plus, Scissors, Sparkles } from "lucide-react";
import { cxAt } from "@scoutable/shared/lib/crop-path";
import { segmentTimeline } from "@scoutable/shared/lib/clip-timeline";
import { END_CARD_ID, renderedTimeOf, replayId } from "@scoutable/shared/lib/highlight-export-plan";
import type { SubjectPlay } from "@scoutable/shared/lib/highlight-games";
import { clipKeyframes, cutClock, type HighlightMusic, type HighlightCardItem, type HighlightClipItem, type HighlightItem } from "@scoutable/shared/lib/highlight-project";
import type { Sequence } from "@scoutable/shared/lib/highlight-sequence";
import { clampPps, clipLaneSpans, laneRows, fitScale, MAX_PPS, MIN_PPS, rulerLabel, rulerTicks, snapTo, trimLimits, zoomAround } from "@scoutable/shared/lib/highlight-timeline";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { formatLength } from "@/components/highlight/highlight-parts";
import { subjectPlayName } from "@/components/highlight/plays-panel";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useFilmstrip } from "@/lib/highlight-filmstrips";
import { useBlockDrag } from "@/components/highlight/use-block-drag";
import { MUSIC_H, MusicBlock } from "@/components/highlight/music-block";
import { EffectsLane, effectsLaneHeight, type EffectsLaneActions } from "@/components/highlight/effects-lane";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import type { SequencePlayer } from "@/lib/sequence-player";
import { cn } from "@/lib/utils";

const TRACK_H = 72;
const RULER_H = 20;

const LANE_GAP = 4;
/** Half the gap between two blocks on the track, px: drawn inside each block, so it never moves one off its time. */
const GAP = 1.5;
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
  effectSelected = null,
  effects,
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
  /** Open a clip's framing (its framing badge was clicked). */
  onFraming?: (id: string) => void;
  onReorder: (ids: string[]) => void;
  onTrim: (id: string, ends: { in?: number; out?: number }) => void;
  /** A clip's replay moved or trimmed to another stretch of it (source seconds). */
  onReplay?: (id: string, range: [number, number]) => void;
  /** The effect selected on its own (a zoom, a slow motion, a held frame), by id. */
  effectSelected?: string | null;
  /** What the Effects lane under each clip does. */
  effects?: EffectsLaneActions;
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
      if (!e.ctrlKey && !e.metaKey) {
        // A mouse wheel (Windows, or a mouse on a Mac) scrolls the timeline sideways, as scroll-row.tsx does.
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        return;
      }
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      // A pinch sends small steps; a mouse wheel's notch is about 100 (or 3 lines): kept to about 1.3× a notch.
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomTo(pps * Math.exp(-Math.sign(d) * Math.min(Math.abs(d), 25) * 0.01), e.clientX - rect.left);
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
  // Every clip's Effects lane has as many rows as the busiest one needs, so the lanes line up.
  const effectRows = Math.max(
    1,
    ...items.map((i) => (i.kind === "clip" ? Math.max(0, ...laneRows(clipLaneSpans(i)).values()) + 1 : 1)),
  );
  // The rows, top to bottom: the clips, their effects, how their window moves (9:16), then the song.
  const effectsH = effects ? effectsLaneHeight(effectRows) : 0;
  const effectsY = TRACK_H + LANE_GAP;
  const trackH = effects ? effectsY + effectsH : TRACK_H;
  const rows: { key: string; label: string; icon: React.ReactNode; top: number; height: number }[] = [
    { key: "clips", label: "Clips and cards", icon: <Film />, top: RULER_H, height: TRACK_H },
    ...(effects ? [{ key: "effects", label: "Effects: slow motion, freeze frames, zooms", icon: <Sparkles />, top: RULER_H + effectsY, height: effectsH }] : []),
    ...(music ? [{ key: "music", label: "Music", icon: <Music />, top: RULER_H + trackH + LANE_GAP, height: MUSIC_H }] : []),
  ];
  // A line that follows the pointer over the timeline: where a click would put the playhead.
  const skimRef = useRef<HTMLDivElement>(null);
  const skim = (e: React.PointerEvent<HTMLDivElement>) => {
    const line = skimRef.current;
    if (!line) return;
    if (e.buttons !== 0 || (e.target as Element).closest("[data-effect],[data-lane],[role=slider]")) {
      line.style.opacity = "0";
      return;
    }
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    line.style.transform = `translate3d(${x}px, 0, 0)`;
    line.style.opacity = "1";
  };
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
        <input
          type="range"
          aria-label="Zoom"
          min={0}
          max={1000}
          value={Math.round((Math.log(pps / MIN_PPS) / Math.log(MAX_PPS / MIN_PPS)) * 1000)}
          onChange={(e) => zoomTo(MIN_PPS * Math.pow(MAX_PPS / MIN_PPS, Number(e.target.value) / 1000))}
          className="h-1 w-24 cursor-pointer accent-foreground"
        />
        <Button variant="ghost" size="icon-xs" aria-label="Zoom in" onClick={() => zoomTo(pps * 1.5, undefined, true)}><Plus /></Button>
        <Button variant="ghost" size="xs" onClick={fit}>Fit</Button>
      </div>
      <div className="flex min-w-0">
      {/* What each row is, beside it. */}
      <div className="relative w-8 shrink-0 border-r border-separator/60" aria-hidden>
        {rows.map((r) => (
          <Tooltip key={r.key}>
            <TooltipTrigger asChild>
              <span
                className="absolute inset-x-0 flex items-center justify-center text-muted-foreground/70 [&_svg]:size-3.5"
                style={{ top: r.top, height: r.height }}
                data-row-label={r.key}
              >
                {r.icon}
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">{r.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <div ref={scrollRef} className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden pb-2" data-pps={pps.toFixed(2)}>
        <div
          className="relative"
          style={{ width }}
          onPointerMove={skim}
          onPointerLeave={() => {
            if (skimRef.current) skimRef.current.style.opacity = "0";
          }}
        >
          <div className="relative cursor-pointer border-b border-separator/60 select-none" style={{ height: RULER_H }} {...scrubHandlers} aria-label="Ruler">
            {ticks.map((t) => (
              <span key={t.t} className="pointer-events-none absolute bottom-0" style={{ left: PAD + t.t * pps }}>
                <span className={cn("absolute bottom-0 w-px", t.major ? "h-2 bg-muted-foreground/50" : "h-1 bg-muted-foreground/25")} />
                {t.major && <span className="absolute bottom-[7px] left-1 text-[10px] leading-none text-muted-foreground/80 nums">{rulerLabel(t.t)}</span>}
              </span>
            ))}
          </div>
          {/* Each row of the timeline as one band behind its blocks. */}
          {rows.slice(1).map((r) => (
            <div key={r.key} className="pointer-events-none absolute right-2 rounded-md bg-fill-1/60" style={{ left: PAD - 4, top: r.top, height: r.height }} data-row-band={r.key} />
          ))}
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
                    effectSelected={effectSelected}
                    effects={effects}
                    effectRows={effectRows}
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
              <div className="flex shrink-0 items-center justify-center rounded-lg bg-fill-2 text-[11px] text-muted-foreground ring-1 ring-inset ring-black/5 dark:ring-white/5" style={{ width: Math.max(2, (endCard[1][1] - endCard[1][0]) * pps - 2 * GAP), marginLeft: GAP, height: TRACK_H }} title="End card">
                {(endCard[1][1] - endCard[1][0]) * pps > 50 ? "End card" : ""}
              </div>
            )}
          </div>
          {music && videoSeconds > 0 && (
            <div style={{ marginTop: LANE_GAP }} onPointerDown={(e) => e.target === e.currentTarget && onDeselect?.()}>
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
          <div ref={skimRef} className="pointer-events-none absolute top-0 left-0 z-10 w-px bg-foreground/25 opacity-0 transition-opacity duration-100" style={{ height: RULER_H + trackH + (music ? MUSIC_H + LANE_GAP : 0) }} aria-hidden />
          <div ref={playheadRef} className={cn("pointer-events-none absolute top-0 left-0 z-20", inactive && "hidden")} style={{ height: RULER_H + trackH + (music ? MUSIC_H + LANE_GAP : 0) }} aria-hidden data-playhead>
            <svg className="absolute -left-[6px] top-0 drop-shadow-sm" width="12" height="15" viewBox="0 0 12 15" aria-hidden>
              <path d="M2 0h8a2 2 0 0 1 2 2v6.6a2 2 0 0 1-.7 1.5L6 14.7.7 10.1A2 2 0 0 1 0 8.6V2a2 2 0 0 1 2-2Z" className="fill-destructive" />
            </svg>
            <div className="absolute left-0 top-3 bottom-0 w-[1.5px] -translate-x-1/2 rounded-full bg-destructive" />
          </div>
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
  effectSelected,
  effects,
  effectRows,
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
  effectSelected: string | null;
  effects?: EffectsLaneActions;
  effectRows: number;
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
  const cut = useMemo(() => segmentTimeline(drawings, slows, a, b, { ease: true }), [drawings, slows, a, b]);
  const was = useMemo(() => segmentTimeline(drawings, slows, clip.in, clip.out, { ease: true }).duration, [drawings, slows, clip.in, clip.out]);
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
      whileDrag={reduced ? { zIndex: 30 } : { scale: 1.03, zIndex: 30 }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn("relative flex h-full shrink-0", trim && "z-10")}
      // Exactly as wide as it plays: the gap between blocks is drawn inside (GAP), never added, so every block and its
      // effects sit at their time under the ruler and the playhead (3 px a block once added up to over a second).
      style={{ width: w + replayW, marginLeft: -shift }}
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
            onClick((e.clientX - rect.left + GAP) / pps);
          }}
          onDoubleClick={onDoubleClick}
          style={{ height: TRACK_H, marginLeft: GAP, width: Math.max(2, w - GAP - (replayW > 0 ? 0 : GAP)) }}
          className={cn(
            "group/clip relative shrink-0 cursor-grab touch-none rounded-lg bg-fill-2 active:cursor-grabbing",
            replayW > 0 && "rounded-r-none",
            trim ? "overflow-visible" : "overflow-hidden",
          )}
        >
          {strip.map((f) => {
            const outside = f.t + 1 <= a || f.t >= b;
            if (!trim && outside) return null;
            // Frames at their time: the block starts GAP after the clip does.
            const left = xOf(f.t) - GAP;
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
          {/* The outline: a hairline, brighter on hover, the accent inside the block when selected (never over a neighbour). */}
          <div
            className={cn(
              "pointer-events-none absolute inset-0 z-[1] rounded-lg ring-inset transition-shadow duration-100",
              replayW > 0 && "rounded-r-none",
              selected ? "ring-2 ring-primary" : "ring-1 ring-black/10 group-hover/clip:ring-black/25 dark:ring-white/10 dark:group-hover/clip:ring-white/30",
            )}
          />
          <span className="pointer-events-none absolute top-1.5 left-2 z-[2] flex max-w-[calc(100%-16px)] items-center truncate rounded-md bg-black/45 px-1.5 text-[11px] leading-[18px] font-medium text-white backdrop-blur-sm">
            {byHand && <Scissors className="mr-1 size-2.5 shrink-0" aria-label="Cut by you" />}
            <span className="truncate">{name}</span>
            <span className="ml-1 shrink-0 font-normal text-white/70 nums">{formatLength(b - a)}</span>
          </span>
          {hasText && <span className="pointer-events-none absolute top-1.5 right-3 z-[2] rounded-md bg-black/45 px-1.5 text-[11px] leading-[18px] font-semibold text-white backdrop-blur-sm" title="Has text">T</span>}
          {vertical && <FollowBadge clip={clip} framing={framing} xOf={(t) => xOf(t) - GAP} onClick={() => (onFraming ? onFraming() : onClick(0))} />}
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
                "absolute top-0 z-10 flex h-full w-3 cursor-ew-resize touch-none items-center justify-center opacity-0 transition-opacity duration-100 group-hover/clip:opacity-100",
                edge === "in" ? "left-0 rounded-l-lg" : "right-0 rounded-r-lg",
                // Selected: the handles are part of its outline, in the accent, like the grips of a trimmer.
                selected || trim?.edge === edge ? "bg-primary opacity-100" : "bg-black/35",
                edge === "out" && replayW > 0 && "rounded-r-none",
              )}
            >
              <span className="h-5 w-[3px] rounded-full bg-white/90" />
            </div>
          ))}
        </div>
        {effects && (
          <div style={{ marginTop: LANE_GAP }}>
            <EffectsLane clip={clip} width={w} rows={effectRows} pps={pps} xOf={xOf} windows={cut.windows} selectedEffect={effectSelected} actions={effects} />
          </div>
        )}
      </div>
      {replayW > 0 && (
        <div
          role="button"
          tabIndex={-1}
          aria-label={`Slow-mo replay, ${formatLength(replay.shown[1] - replay.shown[0])} of the play`}
          {...replay.handlers("move")}
          className={cn(
            "group/replay relative flex shrink-0 cursor-grab touch-none items-center justify-center overflow-hidden rounded-r-lg border-l border-dashed border-foreground/25 bg-fill-3 text-[10.5px] font-medium text-muted-foreground transition-colors duration-100 hover:bg-fill-2 active:cursor-grabbing",
            replay.live && "ring-2 ring-inset ring-primary/60",
          )}
          style={{ width: Math.max(2, replayW - GAP), height: TRACK_H }}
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
  // As wide as it plays, like a clip: a wider card would push everything after it off its time.
  const w = (seconds || item.seconds) * pps;
  const name = cardName(item);
  return (
    <Reorder.Item
      as="div"
      value={item.id}
      dragListener={false}
      dragControls={controls}
      transition={reduced ? { duration: 0 } : springs.standard}
      whileDrag={reduced ? { zIndex: 30 } : { scale: 1.03, zIndex: 30 }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className="relative flex h-full shrink-0"
      style={{ width: w }}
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
        style={{ height, width: Math.max(2, w - 2 * GAP), marginLeft: GAP }}
        className={cn(
          "relative flex shrink-0 cursor-grab touch-none items-center overflow-hidden rounded-lg bg-[#161b24] px-2 transition-shadow duration-100 active:cursor-grabbing",
          selected ? "ring-2 ring-inset ring-primary" : "ring-1 ring-inset ring-white/10 hover:ring-white/25",
          seconds === 0 && "opacity-50",
        )}
      >
        <span className="truncate text-[11px] leading-4 font-medium text-white/90">
          {name}
          <span className="font-normal text-white/60 nums"> {Number.isInteger(item.seconds) ? `${item.seconds} s` : `${item.seconds.toFixed(1)} s`}</span>
        </span>
        {playing && <span className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
      </div>
    </Reorder.Item>
  );
}

/**
 * How the clip's 9:16 window moves, as a badge on the clip (not a row of its own: it's mostly "Centred" and rarely
 * changes). Amber when it wants a look; the points set by hand as small marks along the clip's foot. A click opens
 * the framing.
 */
function FollowBadge({ clip, framing, xOf, onClick }: {
  clip: HighlightClipItem;
  framing: boolean;
  xOf: (t: number) => number;
  onClick: () => void;
}) {
  const crop = clip.crop;
  const check = crop.mode === "auto" && (crop.check || crop.shotMissing);
  const label = framing
    ? "Following…"
    : crop.mode === "auto"
      ? check
        ? "Check framing"
        : "Follows"
      : crop.mode === "manual"
        ? "Framed by you"
        : crop.mode === "pending"
          ? "Waiting"
          : "Centred";
  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        aria-label={`Framing: ${label}. Edit framing`}
        title="Edit framing"
        className={cn(
          "absolute bottom-1.5 left-2 z-[2] flex max-w-[calc(100%-16px)] items-center gap-1 rounded-md px-1.5 text-[10.5px] leading-[18px] font-medium backdrop-blur-sm transition-colors duration-100",
          check ? "bg-amber-400/90 text-black hover:bg-amber-300" : "bg-black/45 text-white/90 hover:bg-black/65",
        )}
        data-follow={crop.mode}
      >
        <Crosshair className="size-3 shrink-0" />
        <span className="truncate">{label}</span>
      </button>
      {crop.mode === "manual" &&
        crop.keyframes
          .filter((k) => k.t >= clip.in && k.t <= clip.out)
          .map((k) => (
            <span
              key={k.t}
              className="pointer-events-none absolute bottom-0.5 z-[2] size-[6px] -translate-x-1/2 rotate-45 rounded-[1px] bg-white shadow ring-1 ring-black/30"
              style={{ left: xOf(k.t) }}
              data-follow-point
            />
          ))}
    </>
  );
}
