import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { Check, ChevronDown, Pencil, Plus, Scissors, Tag, Users, X } from "lucide-react";
import { composerWindow, composerWindowStale, moveEdge, recordingWindow, snapTo, type ClipDraft, type ClipEdge } from "@scoutable/shared/lib/clip-composer";
import { CUSTOM_CLIP_MAX_SECONDS, personKeyOf, type CustomClipPerson } from "@scoutable/shared/lib/custom-clip";
import type { TimedPlay } from "@scoutable/shared/lib/game-timeline";
import { clamp } from "@scoutable/shared/lib/motion-math";
import type { Label } from "@scoutable/shared/types/labels";
import { LabelChip } from "@/components/labels/LabelChip";
import { useFrameSeek } from "@/components/editor/use-frame-seek";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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

/** Whether the video is playing, as state: it changes on play and pause only, not with each frame. */
function useVideoPlaying(video: HTMLVideoElement): boolean {
  const [playing, setPlaying] = useState(() => !video.paused && !video.ended);
  useEffect(() => {
    const read = () => setPlaying(!video.paused && !video.ended);
    read();
    const events = ["play", "playing", "pause", "ended"] as const;
    for (const ev of events) video.addEventListener(ev, read);
    return () => {
      for (const ev of events) video.removeEventListener(ev, read);
    };
  }, [video]);
  return playing;
}

/** How quickly the strip's window settles on a new stretch: Apple's response for a move, critically damped. */
const WINDOW_RESPONSE_S = 0.35;

/**
 * The stretch the strip shows, carried to `target` by a critically damped
 * spring from wherever it is now, so the strip glides instead of jumping and
 * a new target mid-glide keeps its speed. At once under Reduce Motion.
 */
function useSpringWindow(target: { from: number; to: number }): { from: number; to: number } {
  const [shown, setShown] = useState(target);
  const state = useRef({ from: target.from, to: target.to, vFrom: 0, vTo: 0 });
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const s = state.current;
    if (reduced) {
      state.current = { from: target.from, to: target.to, vFrom: 0, vTo: 0 };
      setShown({ from: target.from, to: target.to });
      return;
    }
    const omega = (2 * Math.PI) / WINDOW_RESPONSE_S;
    let raf = 0;
    let last = performance.now();
    const step = (x: number, v: number, goal: number, dt: number): [number, number] => {
      const a = -omega * omega * (x - goal) - 2 * omega * v;
      const nv = v + a * dt;
      return [x + nv * dt, nv];
    };
    const tick = (now: number) => {
      let dt = Math.min(0.064, (now - last) / 1000);
      last = now;
      // Small steps keep the spring steady on a slow frame.
      while (dt > 0) {
        const h = Math.min(dt, 1 / 240);
        [s.from, s.vFrom] = step(s.from, s.vFrom, target.from, h);
        [s.to, s.vTo] = step(s.to, s.vTo, target.to, h);
        dt -= h;
      }
      const settled = Math.abs(s.from - target.from) < 0.01 && Math.abs(s.to - target.to) < 0.01 && Math.abs(s.vFrom) < 0.05 && Math.abs(s.vTo) < 0.05;
      if (settled) {
        state.current = { from: target.from, to: target.to, vFrom: 0, vTo: 0 };
        setShown({ from: target.from, to: target.to });
        return;
      }
      setShown({ from: s.from, to: s.to });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target.from, target.to]);
  return shown;
}

/** How far past the strip's end (px) a held handle has to be pulled before the strip runs with it, and its top speed (s of video a second). */
const EDGE_SCROLL_PX = 4;
const EDGE_SCROLL_MAX = 24;

/** How the clip being made was proposed, as its line's mode menu names it. */
export function composerTitle(draft: ClipDraft): string {
  if (draft.clipId) return "Edit clip";
  if (draft.prefill === "possession") return "Whole possession";
  if (draft.prefill === "play") return "Around the play";
  return "New clip";
}

/** What the mode menu can do to the stretch: propose it again another way, or take in the possession next to it. */
export type ComposerMode = "possession" | "play" | "before" | "after";

/**
 * The clip being made or changed, in the Now bar's place (docs/custom-clips.md):
 * what it will be called first (its name, typed in place; its key play's kind
 * until then), how it was proposed as a menu that proposes it again another way
 * or takes in the possession before or after, where it runs in the game's
 * clock, its labels and who is in it, and the way out: Save (Return), Save and
 * add (A, to the playlist the game's adds go to), Cancel (Escape). The footage
 * loops over the clip meanwhile.
 */
export function ClipComposerBar({
  draft,
  range,
  labels,
  labelButton,
  whoButton,
  whoSuggested,
  recording = false,
  autoName,
  onName,
  nameRef,
  onMode,
  canAroundPlay,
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
  /** Who is the key play's player, put there until the coach says who: shown quieter, as a suggestion. */
  whoSuggested: boolean;
  /** I started a recording: the end runs on with the footage until O. */
  recording?: boolean;
  /** What it is called without a name: its key play's kind ("3PT made"); null when no play is inside it. */
  autoName: string | null;
  onName: (name: string) => void;
  nameRef?: Ref<HTMLInputElement>;
  onMode: (mode: ComposerMode) => void;
  /** A play is inside the clip to clip around. */
  canAroundPlay: boolean;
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
  const whoNames = draft.players.map((p) => p.name).join(", ");
  return (
    <div data-composer="bar" className="@container/composer flex h-11 shrink-0 items-center gap-2 px-1">
      <Scissors className="size-4 shrink-0 text-foreground" aria-hidden />
      {/* What the clip will be called comes first: its name, typed in place, its key play's kind until then. */}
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
            onSave();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        placeholder={autoName ?? "Name this clip"}
        aria-label="Clip name"
        title={draft.name ? undefined : autoName ? `Called "${autoName}" until you name it` : undefined}
        className="h-7 w-32 min-w-20 shrink-[2] rounded-md bg-transparent px-1.5 text-callout font-semibold outline-none placeholder:font-semibold placeholder:text-foreground/55 hover:bg-fill-1 focus-visible:bg-fill-1 focus-visible:ring-2 focus-visible:ring-selection @min-[900px]/composer:w-48"
      />
      {/* How it was proposed, and the other ways to propose it, in one menu. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className={cn("hidden shrink-0 gap-1 px-1.5 text-muted-foreground", recording ? "@min-[1100px]/composer:inline-flex" : "@min-[820px]/composer:inline-flex")}
            aria-label={`${composerTitle(draft)}: other ways to make the clip`}
          >
            {composerTitle(draft)}
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top">
          <DropdownMenuItem onSelect={() => onMode("possession")}>Whole possession</DropdownMenuItem>
          <DropdownMenuItem disabled={!canAroundPlay} onSelect={() => onMode("play")}>
            Around the play
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onMode("before")}>
            Add the possession before
            <DropdownMenuShortcut>[</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onMode("after")}>
            Add the possession after
            <DropdownMenuShortcut>]</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {recording && (
        // A recording's end runs on with the footage: said in the record red, with the key that ends it.
        <span role="status" aria-label="Recording: O ends it" className="flex shrink-0 items-center gap-1.5 text-callout font-medium text-rose-600 dark:text-rose-400">
          <span aria-hidden className="size-2 rounded-full bg-current motion-safe:animate-pulse" />
          <span className="hidden @min-[700px]/composer:inline">Recording</span>
          <Kbd className="h-4 min-w-4 text-caption">O</Kbd>
        </span>
      )}
      {/* Where the clip runs is what the edges change: it keeps its room, and the buttons' words give way first. */}
      <span data-composer="range" className="min-w-0 shrink truncate text-callout text-muted-foreground nums" title={range}>
        {range}
      </span>
      <span className="hidden min-w-0 shrink-[4] items-center gap-1 overflow-hidden @min-[980px]/composer:flex">
        {on.slice(0, 2).map((l) => (
          <LabelChip key={l.id} label={l} className="shrink-0 whitespace-nowrap" />
        ))}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {labelButton(
          <Button variant="ghost" size="sm" className="px-2" aria-label={on.length > 0 ? `Labels: ${on.map((l) => l.name).join(", ")}` : "Label this clip"}>
            <Tag />
            <span className="hidden @min-[760px]/composer:inline">{on.length > 0 ? on.length : "Label"}</span>
            <Kbd className="ml-0.5 hidden h-4 min-w-4 text-caption @min-[900px]/composer:inline-flex">G</Kbd>
          </Button>,
        )}
        {whoButton(
          <Button
            variant="ghost"
            size="sm"
            className={cn("max-w-40 px-2", whoSuggested && "text-muted-foreground")}
            aria-label={draft.players.length > 0 ? `${whoSuggested ? "Suggested from the play" : "Who"}: ${whoNames}` : "Who is in this clip"}
            title={whoSuggested ? `Suggested from the play: ${whoNames}. Saved with the clip unless you change it.` : undefined}
          >
            <Users />
            <span className="hidden truncate @min-[760px]/composer:inline">{who}</span>
          </Button>,
        )}
        {/* Escape cancels: the word gives way before Save and add's does. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="sm" className="px-2" onClick={onCancel} aria-label="Cancel">
              <X className="@min-[860px]/composer:hidden" />
              <span className="hidden @min-[860px]/composer:inline">Cancel</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Cancel (Esc)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" size="sm" disabled={saving} onClick={onSaveAndAdd} aria-label={targetName ? `Save and add to ${targetName}` : "Save and add to a playlist"}>
              <Plus />
              <span className="hidden @min-[640px]/composer:inline">Save and add</span>
              <Kbd className="ml-0.5 hidden h-4 min-w-4 text-caption @min-[900px]/composer:inline-flex">A</Kbd>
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
 * arrows move it a second (Shift: five). The strip shows the clip with its
 * length again on each side (composerWindow) and glides on a spring when the
 * clip comes near its end, never jumping; a handle pulled past the end runs
 * the strip along with it. Under the track: the edges a second at a time.
 */
export function ClipComposerStrip({
  video,
  file,
  draft,
  duration,
  plays,
  clockWordsAt,
  recording = false,
  onRange,
  onSeek,
  onEdgeDrag,
}: {
  video: HTMLVideoElement;
  /** What the filmstrip's frames are read from: the file on this computer or a cloud game's signed URL; null draws none. */
  file: string | null;
  draft: ClipDraft;
  duration: number | null;
  /** The game's plays where the video has them: what an edge snaps to. */
  plays: readonly TimedPlay[];
  /** The game clock at a second, "4:52"; null where the feed keeps none. */
  clockWordsAt: (t: number) => string | null;
  /** The end runs on with the footage (I): drawn at the playhead every frame, while the clip itself moves by the second. */
  recording?: boolean;
  onRange: (range: { start: number; end: number }) => void;
  onSeek: (t: number) => void;
  /** An edge was taken hold of (`edge`), or let go (null, with the edge it was). */
  onEdgeDrag: (edge: ClipEdge | null, released?: ClipEdge) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const playing = useVideoPlaying(video);
  // An edge under the pointer is drawn from here, at once; the clip it belongs to hears of it once a frame at most
  // (pushRange), so the view around the strip is drawn again at most once a frame, never once a pointer move.
  const [live, setLive] = useState<{ start: number; end: number } | null>(null);
  const range = live ?? draft;
  // The stretch the strip is going to: set when the composer opens, and moved only when an edge leaves it or comes
  // near its end (composerWindowStale), never under a held handle except to run with it. The strip glides there.
  const [target, setTarget] = useState(() => composerWindow(draft, duration));
  const win = useSpringWindow(target);
  const draftRef = useRef(range);
  draftRef.current = range;
  const pendingRange = useRef<{ start: number; end: number } | null>(null);
  const rangeRaf = useRef(0);
  function pushRange(next: { start: number; end: number }) {
    setLive(next);
    pendingRange.current = next;
    if (!rangeRaf.current)
      rangeRaf.current = requestAnimationFrame(() => {
        rangeRaf.current = 0;
        const p = pendingRange.current;
        pendingRange.current = null;
        if (p) onRange(p);
      });
  }
  /** The edge is let go: the clip has its last place now, and the strip draws the clip again. */
  function settleRange() {
    cancelAnimationFrame(rangeRaf.current);
    rangeRaf.current = 0;
    const p = pendingRange.current;
    pendingRange.current = null;
    if (p) onRange(p);
    setLive(null);
  }
  const drag = useRef<{ edge: ClipEdge; grab: number; pointerId: number; x: number; alt: boolean } | null>(null);
  const runRaf = useRef(0);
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

  // A clip that moved past what is shown or near its end (I or O far away, a nudge at the edge, a clip being
  // recorded growing past it, the mode menu) brings the window with it. While recording, the end runs on into room
  // kept ahead of it (recordingWindow), so the strip moves seldom.
  const windowFor = (r: { start: number; end: number }) => (recording ? recordingWindow(r, duration) : composerWindow(r, duration));
  useEffect(() => {
    if (drag.current) return;
    if (composerWindowStale(draft, target, duration)) setTarget(recording ? recordingWindow(draft, duration) : composerWindow(draft, duration));
  }, [draft, duration, target, recording]);
  useEffect(
    () => () => {
      cancelAnimationFrame(runRaf.current);
      cancelAnimationFrame(rangeRaf.current);
    },
    [],
  );

  const span = Math.max(1, win.to - win.from);
  const pxPerSecond = Math.max(1, width) / span;
  const xOf = (s: number) => (s - win.from) * pxPerSecond;
  const timeOf = (x: number) => win.from + x / pxPerSecond;

  // One frame per step of seconds, as wide as it can be without crowding.
  const step = Math.max(1, Math.ceil(FRAME_MIN_PX / pxPerSecond));
  // Frames for the stretch the strip is going to, in ten-second steps, so a gliding or running strip asks for
  // frames only as it reaches new footage.
  // Not while a recording plays: reading frames is ffmpeg decoding the same video beside the player, which then
  // stutters. The new stretch's frames are read when it stops or pauses.
  const filmFrom = Math.floor(target.from / 10) * 10;
  const filmTo = Math.ceil(target.to / 10) * 10;
  const film = useRef({ from: filmFrom, to: filmTo });
  if (!(recording && playing)) film.current = { from: filmFrom, to: filmTo };
  const frames = useFilmstrip(file, film.current.from, film.current.to);
  const shownFrames = useMemo(() => frames.filter((f) => Math.round(f.t) % step === 0), [frames, step]);

  const near = useMemo(() => plays.filter((p) => p.reach === "in" && p.time >= win.from - 1 && p.time <= win.to + 1), [plays, win]);
  const snapTimes = useMemo(() => [...near.map((p) => p.time), draft.proposed.start, draft.proposed.end], [near, draft.proposed]);

  const pointerX = (clientX: number) => clientX - (trackRef.current?.getBoundingClientRect().left ?? 0);

  function startEdge(edge: ClipEdge, e: ReactPointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    // A recording's end is taken where it is drawn, at the footage, which can be up to a second past the clip's.
    const from = { start: range.start, end: range.end };
    if (edge === "end" && recording && !video.paused) from.end = clamp(video.currentTime, range.end, Math.min(range.start + CUSTOM_CLIP_MAX_SECONDS, duration ?? Infinity));
    if (from.end !== range.end) {
      draftRef.current = from;
      setLive(from);
    }
    const at = edge === "start" ? from.start : from.end;
    drag.current = { edge, grab: pointerX(e.clientX) - xOf(at), pointerId: e.pointerId, x: pointerX(e.clientX), alt: e.altKey };
    setHeld(edge);
    onEdgeDrag(edge);
    frameSeek.schedule(at);
  }

  function moveEdgeTo(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    d.x = pointerX(e.clientX);
    d.alt = e.altKey;
    // Pulled past the strip's end: the strip runs with the handle (runWithHandle) instead of stopping it there.
    if (d.x < -EDGE_SCROLL_PX || d.x > width + EDGE_SCROLL_PX) {
      if (!runRaf.current) runWithHandle();
      return;
    }
    const raw = clamp(timeOf(d.x - d.grab), win.from, win.to);
    const at = e.altKey ? raw : snapTo(raw, snapTimes, SNAP_PX / pxPerSecond);
    const next = moveEdge(draftRef.current, d.edge, at, duration);
    draftRef.current = next;
    pushRange(next);
    frameSeek.schedule(d.edge === "start" ? next.start : next.end);
  }

  /**
   * While a held handle is pulled past the strip's end, the edge keeps going the way it is pulled, faster the
   * further out, and the strip runs along to keep it in view; the video's own start and end stop it, softly as the
   * edge comes up to them. Ends when the handle comes back in or is let go.
   */
  function runWithHandle() {
    let last = performance.now();
    const tick = (now: number) => {
      const d = drag.current;
      const dt = Math.min(0.064, (now - last) / 1000);
      last = now;
      if (!d || (d.x >= -EDGE_SCROLL_PX && d.x <= width + EDGE_SCROLL_PX)) {
        runRaf.current = 0;
        return;
      }
      const out = d.x < 0 ? d.x : d.x - width;
      const cur = draftRef.current;
      // Slower as the edge comes up to the video's start or end (the last three seconds), so it eases to a stop.
      const edgeNow = d.edge === "start" ? cur.start : cur.end;
      const room = out < 0 ? edgeNow : duration !== null ? duration - edgeNow : Infinity;
      const ease = Math.min(1, Math.max(0.1, room / 3));
      const speed = Math.sign(out) * Math.min(EDGE_SCROLL_MAX, 3 + Math.abs(out) * 0.25) * ease;
      const at = (d.edge === "start" ? cur.start : cur.end) + speed * dt;
      const next = moveEdge(cur, d.edge, at, duration);
      draftRef.current = next;
      pushRange(next);
      frameSeek.schedule(d.edge === "start" ? next.start : next.end);
      const edgeAt = d.edge === "start" ? next.start : next.end;
      setTarget((w) => {
        const span = w.to - w.from;
        const lead = span * 0.12;
        let from = w.from;
        if (edgeAt < w.from + lead) from = edgeAt - lead;
        else if (edgeAt > w.to - lead) from = edgeAt + lead - span;
        from = Math.max(0, duration !== null ? Math.min(from, duration - span) : from);
        return from === w.from ? w : { from, to: from + span };
      });
      runRaf.current = requestAnimationFrame(tick);
    };
    runRaf.current = requestAnimationFrame(tick);
  }

  function endEdge(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(runRaf.current);
    runRaf.current = 0;
    setHeld(null);
    const last = draftRef.current;
    settleRange();
    frameSeek.settle();
    // The strip stays put unless the clip has come near its end: then it glides to the clip.
    if (composerWindowStale(last, target, duration)) setTarget(windowFor(last));
    onEdgeDrag(null, d.edge);
  }

  function nudge(edge: ClipEdge, by: number) {
    const next = moveEdge(range, edge, (edge === "start" ? range.start : range.end) + by, duration);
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

  const x1 = xOf(range.start);
  const x2 = xOf(range.end);
  const startWords = clockWordsAt(range.start);
  const endWords = clockWordsAt(range.end);

  // ---- Drawn every frame, outside React --------------------------------------------------------------------------
  // The playhead (and, while recording, the clip's end at it) is set on the elements straight from the video's clock:
  // as state it drew the strip again sixty times a second, and the footage stuttered beside it.
  const headRefs = useRef<(SVGLineElement | null)[]>([]);
  const clipRef = useRef<HTMLDivElement | null>(null);
  const endHandleRef = useRef<HTMLDivElement | null>(null);
  const afterRef = useRef<HTMLDivElement | null>(null);
  const paintRef = useRef<() => void>(() => {});
  paintRef.current = () => {
    const now = video.currentTime;
    const x = clamp(xOf(now), 0, width);
    for (const line of headRefs.current) {
      line?.setAttribute("x1", String(x));
      line?.setAttribute("x2", String(x));
    }
    trackRef.current?.setAttribute("aria-valuenow", String(Math.round(now)));
    if (!recording || drag.current || video.paused) return;
    // The end where the footage is, between the clip's own moves (a second at a time).
    const end = clamp(now, range.end, Math.min(range.start + CUSTOM_CLIP_MAX_SECONDS, duration ?? Infinity));
    const ex = xOf(end);
    if (clipRef.current) clipRef.current.style.width = `${Math.max(0, ex - x1)}px`;
    if (endHandleRef.current) endHandleRef.current.style.transform = `translateX(${ex}px)`;
    if (afterRef.current) afterRef.current.style.left = `${Math.max(0, ex)}px`;
  };
  // After every render (the strip moved or the clip changed): the playhead where the video is.
  useLayoutEffect(() => paintRef.current());
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      paintRef.current();
      raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      paintRef.current();
      if (!video.paused && !video.ended) {
        if (!raf) raf = requestAnimationFrame(tick);
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    sync();
    const events = ["play", "playing", "pause", "ended", "seeking", "seeked", "timeupdate"] as const;
    for (const ev of events) video.addEventListener(ev, sync);
    return () => {
      for (const ev of events) video.removeEventListener(ev, sync);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [video]);

  const handle = (edge: ClipEdge) => {
    const at = edge === "start" ? range.start : range.end;
    const x = edge === "start" ? x1 - HANDLE_W : x2;
    const words = edge === "start" ? startWords : endWords;
    return (
      <div
        ref={edge === "end" ? endHandleRef : undefined}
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
            <div ref={afterRef} aria-hidden className="absolute top-0 bg-background/65" style={{ left: Math.max(0, x2), right: 0, height: FILM_H }} />
            {/* The clip: a firm frame round the footage it keeps. */}
            <div
              ref={clipRef}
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
                const inside = p.time >= range.start && p.time <= range.end;
                return <circle key={p.key} cx={xOf(p.time)} cy={LANE_Y} r={made ? 3.5 : 2.5} fill="currentColor" fillOpacity={inside ? (made ? 0.9 : 0.6) : 0.3} />;
              })}
              {/* The playhead, over everything. */}
              <line ref={(el) => void (headRefs.current[0] = el)} y1={0} y2={LANE_Y + 8} strokeWidth="4" strokeLinecap="round" style={{ stroke: "var(--background)" }} strokeOpacity={0.7} />
              <line ref={(el) => void (headRefs.current[1] = el)} data-composer="playhead" y1={0} y2={LANE_Y + 8} strokeWidth="2" strokeLinecap="round" stroke="currentColor" />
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
        <span className="flex-1" />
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
