import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { Check, Pencil, Plus, Scissors, Tag, Users } from "lucide-react";
import { composerWindow, moveEdge, snapTo, type ClipDraft, type ClipEdge } from "@scoutable/shared/lib/clip-composer";
import { personKeyOf, type CustomClipPerson } from "@scoutable/shared/lib/custom-clip";
import type { TimedPlay } from "@scoutable/shared/lib/game-timeline";
import { clamp } from "@scoutable/shared/lib/motion-math";
import type { Label } from "@scoutable/shared/types/labels";
import { LabelChip } from "@/components/labels/LabelChip";
import { useFrameSeek } from "@/components/editor/use-frame-seek";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useFilmstrip } from "@/lib/highlight-filmstrips";
import { IS_MACOS } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { GAME_TIMELINE_HEIGHT } from "./game-timeline-strip";
import type { CollectStatus } from "./game-play-row";

/** The strip's track: as tall as the timeline's, which it stands in for. */
const TRACK_H = GAME_TIMELINE_HEIGHT - 44;
/** The footage's frames along the top of the track. */
const FILM_H = 58;
/** The plays, as dots, under the frames: what an edge snaps to. */
const LANE_Y = 70;
/** The edges' clock readings, under the lane. */
const READING_Y = 92;
/** A handle's width: a finger's worth of grip on each side of the clip. */
const HANDLE_W = 12;
/** How near (in pixels) an edge comes to a play before it lands on it. */
const SNAP_PX = 7;
/** The narrowest a frame of the filmstrip is drawn. */
const FRAME_MIN_PX = 64;
/** An arrow key moves an edge this far; with Shift, `FAR`. */
const STEP_SECONDS = 1;
const FAR_STEP_SECONDS = 5;

const keyWord = (mac: string, other: string) => (IS_MACOS ? mac : other);

/** The video's position as state, for a strip drawn from it: every frame while it plays, on each seek while it doesn't. */
function useVideoClock(video: HTMLVideoElement): number {
  const [t, setT] = useState(video.currentTime);
  useEffect(() => {
    let raf = 0;
    const read = () => setT(video.currentTime);
    const tick = () => {
      read();
      raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      if (!video.paused && !video.ended) {
        if (!raf) raf = requestAnimationFrame(tick);
        return;
      }
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      read();
    };
    sync();
    const events = ["play", "playing", "pause", "ended", "seeking", "seeked", "timeupdate"] as const;
    for (const ev of events) video.addEventListener(ev, sync);
    return () => {
      for (const ev of events) video.removeEventListener(ev, sync);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [video]);
  return t;
}

/** What the composer's line says the clip is, by how it started. */
export function composerTitle(draft: ClipDraft): string {
  if (draft.clipId) return "Edit clip";
  if (draft.prefill === "possession") return "Whole possession";
  if (draft.prefill === "play") return "Around the play";
  return "New clip";
}

/**
 * The clip being made or changed, in the Now bar's place (docs/custom-clips.md):
 * what it is and where it runs in the game's clock, its labels and who is in
 * it, and the way out: Save (Return), Save and add (A, to the playlist the
 * game's adds go to), Cancel (Escape). The footage loops over the clip meanwhile.
 */
export function ClipComposerBar({
  draft,
  range,
  labels,
  labelButton,
  whoButton,
  targetName,
  saving,
  onSave,
  onSaveAndAdd,
  onCancel,
}: {
  draft: ClipDraft;
  /** "Q2 4:52 → 4:09 · 31 s" */
  range: string;
  /** The space's labels, for the chips of the ones on the draft. */
  labels: readonly Label[];
  /** Wraps the Label button in the label picker. */
  labelButton: (trigger: ReactElement) => ReactNode;
  /** Wraps the Who button in its picker. */
  whoButton: (trigger: ReactElement) => ReactNode;
  targetName: string | null;
  saving: boolean;
  onSave: () => void;
  onSaveAndAdd: () => void;
  onCancel: () => void;
}) {
  const on = useMemo(() => {
    const byId = new Map(labels.map((l) => [l.id, l]));
    return draft.labelIds.map((id) => byId.get(id)).filter((l): l is Label => !!l);
  }, [labels, draft.labelIds]);
  const who = draft.players.length === 0 ? "Who" : draft.players.length === 1 ? (draft.players[0].pno ? `#${draft.players[0].pno} ${lastName(draft.players[0].name)}` : draft.players[0].name) : `${draft.players.length} players`;
  return (
    <div data-composer="bar" className="@container/composer flex h-11 shrink-0 items-center gap-2 px-1">
      <Scissors className="size-4 shrink-0 text-foreground" aria-hidden />
      <span className="hidden shrink-0 text-callout font-semibold @min-[480px]/composer:inline">{composerTitle(draft)}</span>
      {/* Where the clip runs is what the edges change: it keeps its room, and the buttons' words give way first. */}
      <span data-composer="range" className="min-w-0 shrink-0 truncate text-callout text-muted-foreground nums" title={range}>
        {range}
      </span>
      <span className="hidden min-w-0 shrink-[4] items-center gap-1 overflow-hidden @min-[860px]/composer:flex">
        {on.slice(0, 2).map((l) => (
          <LabelChip key={l.id} label={l} className="shrink-0 whitespace-nowrap" />
        ))}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {labelButton(
          <Button variant="ghost" size="sm" className="px-2" aria-label={on.length > 0 ? `Labels: ${on.map((l) => l.name).join(", ")}` : "Label this clip"}>
            <Tag />
            <span className="hidden @min-[700px]/composer:inline">{on.length > 0 ? on.length : "Label"}</span>
            <Kbd className="ml-0.5 hidden h-4 min-w-4 text-caption @min-[820px]/composer:inline-flex">G</Kbd>
          </Button>,
        )}
        {whoButton(
          <Button variant="ghost" size="sm" className="max-w-40 px-2" aria-label={draft.players.length > 0 ? `Who: ${draft.players.map((p) => p.name).join(", ")}` : "Who is in this clip"}>
            <Users />
            <span className="hidden truncate @min-[700px]/composer:inline">{who}</span>
          </Button>,
        )}
        <Button variant="ghost" size="sm" onClick={onCancel} aria-label="Cancel">
          Cancel
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" size="sm" disabled={saving} onClick={onSaveAndAdd} aria-label={targetName ? `Save and add to ${targetName}` : "Save and add to a playlist"}>
              <Plus />
              <span className="hidden @min-[760px]/composer:inline">Save and add</span>
              <Kbd className="ml-0.5 hidden h-4 min-w-4 text-caption @min-[820px]/composer:inline-flex">A</Kbd>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{targetName ? `Save, and add to ${targetName}` : "Save, and add to a playlist"}</TooltipContent>
        </Tooltip>
        <Button size="sm" disabled={saving} onClick={onSave}>
          <Check />
          Save
          <Kbd className="ml-0.5 hidden h-4 min-w-4 border-white/25 bg-white/15 text-caption text-primary-foreground @min-[600px]/composer:inline-flex">↩</Kbd>
        </Button>
      </span>
    </div>
  );
}

const lastName = (name: string) => name.split(" ").slice(-1)[0] || name;

/** Someone who can be in a clip, as the Who picker lists them. */
export interface ClipPersonOption {
  person: CustomClipPerson;
  /** "Home" / "Away" team name, the picker's group. */
  team: string;
}

/**
 * Who is in the clip: optional (docs/custom-clips.md). The players in the
 * clip's own plays come first; everyone else after, by team. A click puts
 * someone in or takes them out; the picker stays open for the next.
 */
export function WhoPicker({
  trigger,
  options,
  inClip,
  chosen,
  onToggle,
  open,
  onOpenChange,
}: {
  trigger: ReactElement;
  options: readonly ClipPersonOption[];
  /** The keys (personKeyOf) of the players in the clip's plays. */
  inClip: ReadonlySet<string>;
  chosen: readonly CustomClipPerson[];
  onToggle: (person: CustomClipPerson) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const chosenKeys = new Set(chosen.map(personKeyOf));
  const groups = useMemo(() => {
    const first = options.filter((o) => inClip.has(personKeyOf(o.person)));
    const rest = options.filter((o) => !inClip.has(personKeyOf(o.person)));
    const out: { name: string; list: ClipPersonOption[] }[] = [];
    if (first.length > 0) out.push({ name: "In this clip", list: first });
    for (const team of [...new Set(rest.map((o) => o.team))]) out.push({ name: team, list: rest.filter((o) => o.team === team) });
    return out;
  }, [options, inClip]);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-64 p-1">
        <div role="listbox" aria-label="Who is in this clip" aria-multiselectable className="max-h-80 overflow-y-auto">
          {groups.length === 0 && <p className="px-2 py-3 text-callout text-muted-foreground">The play-by-play names no players.</p>}
          {groups.map((g) => (
            <div key={g.name} role="group" aria-label={g.name}>
              <p className="px-2 pt-2 pb-1 text-footnote font-medium text-muted-foreground">{g.name}</p>
              {g.list.map(({ person }) => {
                const on = chosenKeys.has(personKeyOf(person));
                return (
                  <button
                    key={personKeyOf(person)}
                    type="button"
                    role="option"
                    aria-selected={on}
                    onClick={() => onToggle(person)}
                    className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-callout outline-none transition-colors duration-100 hover:bg-fill-1 focus-visible:bg-fill-1 active:bg-fill-2"
                  >
                    <span className="w-6 shrink-0 text-right text-muted-foreground nums">{person.pno ?? ""}</span>
                    <span className="min-w-0 flex-1 truncate">{person.name}</span>
                    {on && <Check className="size-3.5 shrink-0" aria-hidden />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The timeline's place while a clip is made (docs/custom-clips.md): the clip
 * with half a minute of footage on each side, close enough to land an edge on
 * a moment. Its frames run along the top, its plays as dots under them (what
 * an edge snaps to; Option held lets go of them), and the clip is the bright
 * stretch between two handles. A handle follows the pointer 1:1 from where it
 * was taken, and the footage shows the frame under it as it goes; a press
 * anywhere else takes the playhead there. Each handle is a slider too: the
 * arrows move it a second (Shift: five). Under the track: the edges a second
 * at a time, and the clip's name.
 */
export function ClipComposerStrip({
  video,
  file,
  draft,
  duration,
  plays,
  clockWordsAt,
  onRange,
  onSeek,
  onEdgeDrag,
  autoName,
  onName,
  onSubmit,
  nameRef,
}: {
  video: HTMLVideoElement;
  /** The video on this computer, for the filmstrip; null draws none (a cloud game's video isn't a file here). */
  file: string | null;
  draft: ClipDraft;
  duration: number | null;
  /** The game's plays where the video has them: what an edge snaps to. */
  plays: readonly TimedPlay[];
  /** The game clock at a second, "4:52"; null where the feed keeps none. */
  clockWordsAt: (t: number) => string | null;
  onRange: (range: { start: number; end: number }) => void;
  onSeek: (t: number) => void;
  /** An edge was taken hold of (`edge`), or let go (null, with the edge it was). */
  onEdgeDrag: (edge: ClipEdge | null, released?: ClipEdge) => void;
  /** What it is called without a name: its key play's kind ("3PT made"); null when no play is inside it. */
  autoName?: string | null;
  onName: (name: string) => void;
  /** Return in the name: Save. */
  onSubmit: () => void;
  nameRef?: Ref<HTMLInputElement>;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const t = useVideoClock(video);
  // The stretch shown: set when the composer opens and again whenever an edge is let go, never under a held one.
  const [win, setWin] = useState(() => composerWindow(draft, duration));
  const drag = useRef<{ edge: ClipEdge; grab: number; pointerId: number } | null>(null);
  const scrubbing = useRef(false);
  const [held, setHeld] = useState<ClipEdge | null>(null);
  const frameSeek = useFrameSeek(video, onSeek);

  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A clip that moved past what is shown (I or O far away, a nudge at the edge) brings the window with it.
  useEffect(() => {
    if (drag.current) return;
    if (draft.start < win.from || draft.end > win.to) setWin(composerWindow(draft, duration));
  }, [draft, duration, win]);

  const span = Math.max(1, win.to - win.from);
  const pxPerSecond = Math.max(1, width) / span;
  const xOf = (s: number) => (s - win.from) * pxPerSecond;
  const timeOf = (x: number) => win.from + x / pxPerSecond;

  // One frame per step of seconds, as wide as it can be without crowding.
  const step = Math.max(1, Math.ceil(FRAME_MIN_PX / pxPerSecond));
  const frames = useFilmstrip(file, win.from, win.to);
  const shownFrames = useMemo(() => frames.filter((f) => Math.round(f.t) % step === 0), [frames, step]);

  const near = useMemo(() => plays.filter((p) => p.reach === "in" && p.time >= win.from - 1 && p.time <= win.to + 1), [plays, win]);
  const snapTimes = useMemo(() => [...near.map((p) => p.time), draft.proposed.start, draft.proposed.end], [near, draft.proposed]);

  const pointerX = (clientX: number) => clientX - (trackRef.current?.getBoundingClientRect().left ?? 0);

  function startEdge(edge: ClipEdge, e: ReactPointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const edgeX = xOf(edge === "start" ? draft.start : draft.end);
    drag.current = { edge, grab: pointerX(e.clientX) - edgeX, pointerId: e.pointerId };
    setHeld(edge);
    onEdgeDrag(edge);
    frameSeek.schedule(edge === "start" ? draft.start : draft.end);
  }

  function moveEdgeTo(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const raw = clamp(timeOf(pointerX(e.clientX) - d.grab), win.from, win.to);
    const at = e.altKey ? raw : snapTo(raw, snapTimes, SNAP_PX / pxPerSecond);
    const next = moveEdge(draft, d.edge, at, duration);
    onRange(next);
    frameSeek.schedule(d.edge === "start" ? next.start : next.end);
  }

  function endEdge(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setHeld(null);
    frameSeek.settle();
    setWin(composerWindow(draft, duration));
    onEdgeDrag(null, d.edge);
  }

  function nudge(edge: ClipEdge, by: number) {
    const next = moveEdge(draft, edge, (edge === "start" ? draft.start : draft.end) + by, duration);
    onRange(next);
    onSeek(edge === "start" ? next.start : Math.max(next.start, next.end - 2));
  }

  function onHandleKey(edge: ClipEdge, e: ReactKeyboardEvent<HTMLElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const by = e.shiftKey ? FAR_STEP_SECONDS : STEP_SECONDS;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      nudge(edge, e.key === "ArrowLeft" ? -by : by);
    }
  }

  const x1 = xOf(draft.start);
  const x2 = xOf(draft.end);
  const playheadX = clamp(xOf(t), 0, width);
  const startWords = clockWordsAt(draft.start);
  const endWords = clockWordsAt(draft.end);

  const handle = (edge: ClipEdge) => {
    const at = edge === "start" ? draft.start : draft.end;
    const x = edge === "start" ? x1 - HANDLE_W : x2;
    const words = edge === "start" ? startWords : endWords;
    return (
      <div
        role="slider"
        tabIndex={0}
        aria-label={edge === "start" ? "Clip start" : "Clip end"}
        aria-valuemin={Math.round(win.from)}
        aria-valuemax={Math.round(win.to)}
        aria-valuenow={Math.round(at)}
        aria-valuetext={words ?? `${Math.round(at)} seconds`}
        data-composer={`${edge}-handle`}
        onPointerDown={(e) => startEdge(edge, e)}
        onPointerMove={moveEdgeTo}
        onPointerUp={endEdge}
        onPointerCancel={endEdge}
        onKeyDown={(e) => onHandleKey(edge, e)}
        className={cn(
          "absolute top-0 z-20 flex cursor-ew-resize touch-none items-center justify-center bg-foreground text-background outline-none transition-[box-shadow] duration-100 focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          edge === "start" ? "rounded-l-[6px]" : "rounded-r-[6px]",
          held === edge && "shadow-[0_0_0_3px_var(--selection)]",
        )}
        style={{ transform: `translateX(${x}px)`, width: HANDLE_W, height: FILM_H }}
      >
        <span aria-hidden className="h-4 w-0.5 rounded-full bg-background/70" />
      </div>
    );
  };

  return (
    <section aria-label="Clip edges" className="relative z-10 shrink-0 pb-3 select-none" data-composer="strip">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={-1}
        aria-label="Position near the clip"
        aria-valuemin={Math.round(win.from)}
        aria-valuemax={Math.round(win.to)}
        aria-valuenow={Math.round(t)}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          scrubbing.current = true;
          if (!video.paused) video.pause();
          frameSeek.schedule(clamp(timeOf(pointerX(e.clientX)), win.from, win.to));
        }}
        onPointerMove={(e) => {
          if (scrubbing.current) frameSeek.schedule(clamp(timeOf(pointerX(e.clientX)), win.from, win.to));
        }}
        onPointerUp={() => {
          scrubbing.current = false;
          frameSeek.settle();
        }}
        onPointerCancel={() => {
          scrubbing.current = false;
          frameSeek.settle();
        }}
        className="relative cursor-default touch-none overflow-hidden rounded-md bg-fill-1 outline-none"
        style={{ height: TRACK_H }}
      >
        {width > 0 && (
          <>
            {/* The footage, a frame every few seconds, under everything else. */}
            <div aria-hidden className="absolute inset-x-0 top-0 overflow-hidden bg-fill-2" style={{ height: FILM_H }}>
              {shownFrames.map((f) => (
                <img
                  key={f.t}
                  src={f.url}
                  alt=""
                  draggable={false}
                  className="absolute top-0 h-full object-cover"
                  style={{ transform: `translateX(${xOf(f.t)}px)`, width: step * pxPerSecond + 1 }}
                />
              ))}
            </div>
            {/* Outside the clip, the footage stands back. */}
            <div aria-hidden className="absolute top-0 left-0 bg-background/65" style={{ width: Math.max(0, x1), height: FILM_H }} />
            <div aria-hidden className="absolute top-0 bg-background/65" style={{ left: Math.max(0, x2), right: 0, height: FILM_H }} />
            {/* The clip: a firm frame round the footage it keeps. */}
            <div
              aria-hidden
              data-composer="clip"
              className="absolute top-0 z-10 border-y-[3px] border-foreground"
              style={{ transform: `translateX(${x1}px)`, width: Math.max(0, x2 - x1), height: FILM_H }}
            />
            {handle("start")}
            {handle("end")}

            <svg width={width} height={TRACK_H} className="pointer-events-none absolute inset-0 block text-foreground" aria-hidden>
              <line x1={0} x2={width} y1={LANE_Y} y2={LANE_Y} strokeWidth="1" style={{ stroke: "var(--separator-strong)" }} />
              {near.map((p) => {
                const made = (p.event.type === "2pt" || p.event.type === "3pt") && p.event.isSuccessful === 1;
                const inside = p.time >= draft.start && p.time <= draft.end;
                return <circle key={p.key} cx={xOf(p.time)} cy={LANE_Y} r={made ? 3.5 : 2.5} fill="currentColor" fillOpacity={inside ? (made ? 0.9 : 0.6) : 0.3} />;
              })}
              {/* The playhead, over everything. */}
              <line x1={playheadX} x2={playheadX} y1={0} y2={LANE_Y + 8} strokeWidth="4" strokeLinecap="round" style={{ stroke: "var(--background)" }} strokeOpacity={0.7} />
              <line data-composer="playhead" x1={playheadX} x2={playheadX} y1={0} y2={LANE_Y + 8} strokeWidth="2" strokeLinecap="round" stroke="currentColor" />
            </svg>

            {/* Each edge's game clock, under it. */}
            {startWords && (
              <span className="pointer-events-none absolute text-footnote font-medium nums" style={{ top: READING_Y - 12, left: clamp(x1 - 40, 0, Math.max(0, width - 80)), width: 80, textAlign: "center" }}>
                {startWords}
              </span>
            )}
            {endWords && x2 - x1 > 56 && (
              <span className="pointer-events-none absolute text-footnote font-medium nums" style={{ top: READING_Y - 12, left: clamp(x2 - 40, 0, Math.max(0, width - 80)), width: 80, textAlign: "center" }}>
                {endWords}
              </span>
            )}
          </>
        )}
      </div>
      <div className="mt-1 flex h-7 items-center gap-2">
        <EdgeSteps label="Start" onEarlier={() => nudge("start", -STEP_SECONDS)} onLater={() => nudge("start", STEP_SECONDS)} />
        <EdgeSteps label="End" onEarlier={() => nudge("end", -STEP_SECONDS)} onLater={() => nudge("end", STEP_SECONDS)} />
        <input
          ref={nameRef}
          type="text"
          value={draft.name}
          maxLength={120}
          onChange={(e) => onName(e.target.value)}
          // Return saves, as it does from anywhere in the view; Escape leaves the field first, then the clip.
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSubmit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          // Its name until the coach types one: the play it is about, else just a clip.
          placeholder={autoName ?? "Name (optional)"}
          aria-label="Clip name"
          className="h-6 min-w-0 flex-1 rounded-md bg-fill-1 px-2 text-callout outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-selection"
        />
        <span className="hidden shrink-0 text-subheadline text-muted-foreground @min-[640px]/player:inline">
          I and O set the edges at the playhead · {keyWord("⌥", "Alt")} drags past the plays
        </span>
      </div>
    </section>
  );
}

/** An edge a second earlier or later, for the times a drag is too coarse. */
function EdgeSteps({ label, onEarlier, onLater }: { label: string; onEarlier: () => void; onLater: () => void }) {
  const button =
    "flex h-6 w-7 items-center justify-center text-footnote text-foreground outline-none transition-colors duration-100 hover:bg-fill-2 active:bg-fill-3 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection nums";
  return (
    <span role="group" aria-label={`${label} of the clip`} className="flex shrink-0 items-center overflow-hidden rounded-md bg-fill-1">
      <span className="px-2 text-footnote text-muted-foreground">{label}</span>
      <button type="button" className={button} onClick={onEarlier} aria-label={`${label} a second earlier`}>
        −1
      </button>
      <button type="button" className={cn(button, "border-l border-background")} onClick={onLater} aria-label={`${label} a second later`}>
        +1
      </button>
    </span>
  );
}

/**
 * The Now bar for one of the coach's own clips while it plays, in a play's
 * bar's order: where it runs, then what it is called, its labels, and what to do with it: change it
 * (Edit, E), label it (G), add it (A).
 */
export function CustomClipNowBar({
  title,
  range,
  labels,
  collect,
  targetName,
  labelButton,
  addRef,
  onAdd,
  onEdit,
}: {
  title: string;
  range: string;
  labels: readonly Label[];
  collect: CollectStatus;
  targetName: string | null;
  labelButton: (trigger: ReactElement) => ReactNode;
  addRef: Ref<HTMLButtonElement>;
  onAdd: () => void;
  /** Change it (the game view's composer); absent where it can't be changed (another game's list). */
  onEdit?: () => void;
}) {
  return (
    <div data-now="custom" className="@container/now flex h-11 shrink-0 items-center gap-2 px-1">
      {/* In a play's bar's order: where it is first, then what it is. */}
      <span className="min-w-0 shrink truncate text-callout text-muted-foreground nums" title={range}>
        {range}
      </span>
      <Scissors className="size-3.5 shrink-0 text-muted-foreground" aria-label="Your clip" />
      <span data-now="name" className="max-w-[45%] min-w-0 shrink-0 truncate text-callout font-medium">
        {title}
      </span>
      <span className="flex min-w-0 shrink-[4] items-center gap-1 overflow-hidden">
        {labels.slice(0, 3).map((l) => (
          <LabelChip key={l.id} label={l} className="shrink-0 whitespace-nowrap" />
        ))}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {onEdit && (
          <Button variant="ghost" size="sm" className="px-2" onClick={onEdit} aria-label="Edit clip">
            <Pencil />
            <span className="hidden @min-[600px]/now:inline">Edit</span>
            <Kbd className="ml-0.5 hidden h-4 min-w-4 text-caption @min-[680px]/now:inline-flex">E</Kbd>
          </Button>
        )}
        {labelButton(
          <Button variant="outline" size="sm" aria-label="Label this clip">
            <Tag />
            Label
            <Kbd className="ml-0.5 hidden h-4 min-w-4 text-caption @min-[600px]/now:inline-flex">G</Kbd>
          </Button>,
        )}
        {collect === "none" ? (
          <Button ref={addRef} size="sm" onClick={onAdd} aria-label={targetName ? `Add this clip to ${targetName}` : "Add this clip to a playlist"}>
            <Plus />
            Add
            <Kbd className="ml-0.5 hidden h-4 min-w-4 border-white/25 bg-white/15 text-caption text-primary-foreground @min-[600px]/now:inline-flex">A</Kbd>
          </Button>
        ) : (
          <Button size="sm" variant="secondary" disabled aria-label={`In ${targetName ?? "the playlist"}`}>
            <Check />
            {collect === "added" ? "Added" : "In playlist"}
          </Button>
        )}
      </span>
    </div>
  );
}
