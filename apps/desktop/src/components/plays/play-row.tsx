import { forwardRef, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from "react";
import { motion } from "framer-motion";
import { ArrowRightLeft, Check, Play, Plus, Scissors, Tag } from "lucide-react";
import { eventHue, eventLabel, formatGameClock, periodLabel, playClock, playerName, type EventHue } from "@scoutable/shared/lib/events";
import { teamCode } from "@scoutable/shared/lib/play-row";
import type { Label } from "@scoutable/shared/types/labels";
import type { PlayByPlayEvent } from "@/types/match";
import { LabelChip } from "@/components/labels/LabelChip";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { springs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * One play row for every list of plays (Teams Plays, the game view, Add clips,
 * the playlist editor; docs/superpowers/specs/2026-11-21-play-row-design.md):
 * one line, read left to right as when · what · who · the coach's labels, with
 * the score and the two things to do with a play at the right. Each list keeps
 * its own row element (what a click, a drag or a menu does differs) and draws
 * its cells with `PlayRowCells`.
 */

/**
 * On the element that holds a list's rows: `{...listSelecting(n > 0)}` while anything is selected, so every
 * row's check shows (PlayRowCells' `check`) without the rows drawing again.
 */
export const LIST_GROUP = "group/list";
export function listSelecting(on: boolean): { "data-selecting"?: "" } {
  return on ? { "data-selecting": "" } : {};
}

/** Every play row is this tall, whatever it holds: Teams and Add clips window their lists by it. */
export const PLAY_ROW_HEIGHT = 32;

/** Hover-only row buttons also show for the focused row, keyboard focus, and the row whose picker is open. */
export const REVEAL = "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-data-[focused]:opacity-100";

/**
 * The one highlight that follows the playing item: a single element that
 * springs from row to row rather than a class that appears and vanishes.
 */
export function ActiveRowPill() {
  return (
    <motion.div
      layoutId="active-row"
      transition={springs.standard}
      aria-hidden
      className="pointer-events-none absolute inset-y-0.5 inset-x-1 rounded-md bg-fill-2"
    />
  );
}

/**
 * A long list's row (a game's hundreds of plays) skips its layout and paint while it is out of the list's view: the
 * browser keeps a 32-px box in its place. Not on the current row, whose pill (ActiveRowPill) springs in from the row
 * before: the paint containment this brings would cut the spring off at the row's edge.
 */
export function offscreenRowClass(current: boolean): string {
  return current ? "" : "[content-visibility:auto] [contain-intrinsic-size:auto_32px]";
}

/**
 * The row element's classes: one line, a container its cells measure (a narrow
 * row gives way in a set order), and the neutral hover, pressed and selected
 * fills. `selected` is the list's selection, what the pill's Add acts on: a
 * step darker than the playing row's fill (ActiveRowPill), so the two never
 * read alike, with the row's check (PlayRowCells' `check`) saying it outright.
 * `menuOpen` outlines the row a menu is about, as Finder does.
 */
export function playRowClass({ selected, menuOpen = false, inClip = false }: { selected: boolean; menuOpen?: boolean; inClip?: boolean }): string {
  return cn(
    "group @container/row relative flex h-8 w-full shrink-0 cursor-default select-none items-center gap-1.5 pr-1.5 pl-1 text-left text-sm outline-none transition-colors duration-100",
    "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
    // In the clip being made: the list is the map of what it holds, in the same neutral fill as hover.
    selected ? "bg-row-checked text-foreground" : inClip ? "bg-fill-1 hover:bg-fill-2 active:bg-fill-2" : "hover:bg-fill-1 active:bg-fill-2",
    menuOpen && "ring-2 ring-inset ring-selection",
  );
}

/** One colour family per kind of play; shot value doesn't deepen it (a dot is too small to carry it). */
const HUE_DOT: Record<EventHue, string> = {
  make: "bg-emerald-500",
  miss: "bg-rose-500",
  rebound: "bg-blue-500",
  assist: "bg-cyan-500",
  steal: "bg-violet-500",
  block: "bg-violet-600",
  turnover: "bg-amber-500",
  foul: "bg-orange-500",
  neutral: "bg-slate-400",
};

/** The play's kind as a dot, as the event filter chips mark theirs. */
export function EventDot({ event, className }: { event: PlayByPlayEvent; className?: string }) {
  return <span aria-hidden className={cn("size-[7px] shrink-0 rounded-full", HUE_DOT[eventHue(event)], className)} />;
}

/**
 * What marks a coach's own clip where a play has its dot: scissors, never the key play's colour (a renamed clip
 * would wear a kind of play it isn't called; docs/custom-clips.md). It keeps the dot's width, so what follows lines
 * up with the plays' rows.
 */
export function OwnClipMark({ className }: { className?: string }) {
  return (
    <span className={cn("flex w-[7px] shrink-0 justify-center text-muted-foreground", className)}>
      <Scissors aria-label="Your clip" className="size-2.5 shrink-0" />
    </span>
  );
}

/** A row action's tooltip: what it does, and the key that does the same. */
export function RowTip({ label, keyHint, children }: { label: string; keyHint?: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="flex items-center gap-1.5">
        {label}
        {keyHint && <Kbd>{keyHint}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

const iconButton =
  "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-[background-color,transform,opacity,color] duration-100 hover:bg-fill-2 hover:text-foreground active:scale-90 active:bg-fill-3 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-selection data-[state=open]:opacity-100 [&_svg]:size-3.5";

/**
 * The tag button. A plain button that forwards its ref and props, so a list can
 * make it a picker's trigger; `visible` keeps it shown (the play on screen).
 */
export const RowLabelButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { visible?: boolean }>(
  function RowLabelButton({ visible = false, className, ...rest }, ref) {
    return (
      <button ref={ref} type="button" aria-label="Label this play" {...rest} className={cn(iconButton, !visible && REVEAL, className)}>
        <Tag />
      </button>
    );
  },
);

export type PlaylistSlotStatus = "none" | "in" | "added" | "elsewhere" | "empty";

/**
 * Where a row says whether its play is in the target playlist: + to add it,
 * a ✓ that arrives in the accent and settles to grey after an add from this
 * view (a click takes it out again), a still ✓ for a play that was in before,
 * ⇄ for a play in another part of the target (a report's other section: a
 * click moves it here), or nothing (the slot's room is kept, so nothing moves).
 */
export function RowPlaylistSlot({
  status,
  targetName,
  onAdd,
  onRemove,
  visible = false,
  where,
}: {
  status: PlaylistSlotStatus;
  targetName: string | null;
  onAdd?: (anchor: HTMLElement) => void;
  onRemove?: () => void;
  visible?: boolean;
  /** "elsewhere": the part of the target the play sits in now ("Keys"); a click moves it to `targetName`. */
  where?: string;
}) {
  const target = targetName ?? "the playlist";
  if (status === "none") {
    const label = targetName ? `Add to ${targetName}` : "Add to a playlist";
    return (
      <RowTip label={label} keyHint="A">
        <button type="button" aria-label={label} className={cn(iconButton, !visible && REVEAL)} onClick={(e) => onAdd?.(e.currentTarget)}>
          <Plus />
        </button>
      </RowTip>
    );
  }
  if (status === "added") {
    return (
      <RowTip label={`Remove from ${target}`}>
        <button type="button" aria-label={`In ${target}. Remove`} className={cn(iconButton, "added-settle")} onClick={() => onRemove?.()}>
          <motion.span initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={springs.snappy} className="flex">
            <Check className="stroke-[2.5]" />
          </motion.span>
        </button>
      </RowTip>
    );
  }
  if (status === "elsewhere") {
    const label = `In ${where ?? "another section"}. Move to ${target}`;
    return (
      <RowTip label={label} keyHint="A">
        <button type="button" aria-label={label} className={iconButton} onClick={(e) => onAdd?.(e.currentTarget)}>
          <ArrowRightLeft />
        </button>
      </RowTip>
    );
  }
  if (status === "in") {
    return (
      <RowTip label={`Already in ${target}`}>
        <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground" aria-label={`Already in ${target}`}>
          <Check className="size-3.5" />
        </span>
      </RowTip>
    );
  }
  return <span aria-hidden className="size-6 shrink-0" />;
}

export interface PlayRowCellsProps {
  /** The play; a coach's own clip has none and gives `ownClip` instead. */
  event?: PlayByPlayEvent;
  /**
   * A coach's own clip in the row instead of a play (docs/custom-clips.md): the clock it starts at, what it is
   * called (its name, its labels, or "Clip") after scissors where a play has its dot, and how long it runs.
   */
  ownClip?: {
    clock: string;
    title: string;
    length: string;
    titleIsLabels?: boolean;
    people?: string;
    /** The play it is about: its team in the team column, and when the title is that play's kind, the row takes a play's columns. */
    keyPlay?: PlayByPlayEvent | null;
  };
  /** "Q1 09:47" where the list has no quarter headers; "09:47" under them. */
  clock: "with-period" | "clock-only";
  /** The play on screen: ▶ in the Now slot. */
  now: boolean;
  /** The play on screen: its name in medium weight. */
  strong: boolean;
  /** Every team code the list shows (the game view with both teams listed): the column is as wide as the widest. Null draws no column. */
  team: readonly string[] | null;
  labels: readonly Label[];
  /** The game ("vs Zeta") in a list of several games, as text or a link to it; undefined draws no column. */
  context?: ReactNode;
  /** The score after a scoring play; undefined draws no column, null an empty one. */
  score?: { home: number; away: number; scored: 1 | 2 } | null;
  /** The play can't play here: its words dim, its actions don't. */
  dim?: boolean;
  /** Before the Now slot: a checkbox, a group rail. */
  lead?: ReactNode;
  /**
   * The row's place in the list's selection, drawn in the Now slot: a filled check on a selected row, an empty
   * box on the others while anything is selected (and under the pointer otherwise, so a press selects without
   * ⌘), ▶ on the playing row when nothing is. A press on it adds the row to the selection or takes it out
   * (`shift`: the range from the last one). "Anything is selected" is the list's `LIST_SELECTING` flag, read
   * by CSS, so a selection's start draws only the row pressed again. The editor draws its own checkbox in `lead`.
   */
  check?: { on: boolean; onToggle: (shift: boolean) => void };
  /** Before the event: the editor's group pill. */
  pill?: ReactNode;
  /** Before the actions: the editor's trim and note marks. */
  marks?: ReactNode;
  /** The row's two actions (label, and the playlist slot or Remove). */
  actions: ReactNode;
  /** What happened, in the list's own words (a highlight's "Steal and score"); the event's own name otherwise. */
  what?: string;
  /** Whose play: false leaves the name out (a player's own highlights, every play theirs) and gives "what" the room. */
  showWho?: boolean;
}

const cell = "relative z-10";

/**
 * A cell as wide as the widest text in its `data-sizer` (lines split by "\n"), so the column lines up on every row
 * and nothing in it is cut: a hidden, flat pseudo-element holds that text, and the page's text is only the cell's.
 */
export const sized = "flex flex-col before:invisible before:block before:h-0 before:overflow-hidden before:whitespace-pre before:content-[attr(data-sizer)]";

/** The widest a clock with its period gets. */
const WIDEST_CLOCK = "OT1 00:00";

/** The row's cells, in the column order every list shares. */
/** A row's check: the selection's mark, as Linear and Mail draw theirs. Pointer only: the row says its state. */
function RowCheck({ on, onToggle, className }: { on: boolean; onToggle: (shift: boolean) => void; className?: string }) {
  return (
    <span
      aria-hidden
      data-row-check={on ? "on" : "off"}
      onClick={(ev) => {
        ev.stopPropagation();
        onToggle(ev.shiftKey);
      }}
      className={cn(
        "flex size-3.5 items-center justify-center rounded-[4px] border transition-[background-color,border-color,opacity] duration-100",
        on ? "border-foreground bg-foreground text-background" : "border-muted-foreground/50 hover:border-foreground/70",
        className,
      )}
    >
      {on && <Check className="size-2.5" strokeWidth={3.5} />}
    </span>
  );
}

export function PlayRowCells(props: PlayRowCellsProps) {
  if (props.ownClip || !props.event) return <OwnClipCells {...props} />;
  return <PlayCells {...props} event={props.event} />;
}

/** A coach's own clip's cells, in the same columns as a play's. */
function OwnClipCells({ ownClip, now, strong, team, labels, context, dim = false, lead, pill, marks, check, actions }: PlayRowCellsProps) {
  const clip = ownClip ?? { clock: "", title: "Clip", length: "" };
  const shown = clip.titleIsLabels ? [] : labels.slice(0, 2);
  // Faded as a play's row is where its game can't play here (Teams Plays).
  const faded = dim && "opacity-55";
  return (
    <>
      {lead}
      <span className={cn(cell, "flex shrink-0 items-center justify-center", check ? "w-4" : "w-3")}>
        {check?.on ? (
          <RowCheck on onToggle={check.onToggle} />
        ) : now ? (
          <Play aria-label="Playing" className="size-2.5 fill-current text-foreground" />
        ) : check ? (
          <RowCheck on={false} onToggle={check.onToggle} className="opacity-0 group-hover:opacity-100 group-data-[selecting]/list:opacity-100" />
        ) : null}
      </span>
      <span className={cn(cell, sized, "shrink-0 whitespace-nowrap text-muted-foreground nums", faded)} data-sizer={WIDEST_CLOCK}>
        {clip.clock}
      </span>
      {/* The team column, as a play's: its key play's team, so the column the eye scans stays whole. */}
      {team && (
        <span className={cn(cell, sized, "max-w-16 shrink-0 text-muted-foreground @max-[300px]/row:hidden", faded)} data-sizer={team.join("\n")}>
          <span className="truncate">{clip.keyPlay ? (teamCode(clip.keyPlay) ?? "") : ""}</span>
        </span>
      )}
      {pill && <span className={cn(cell, "shrink-0")}>{pill}</span>}
      {clip.keyPlay && clip.title === eventLabel(clip.keyPlay) ? (
        // Named by its key play: in a play's columns, its kind beside scissors (never the play's colour), then who is in it.
        <>
          <span className={cn(cell, "flex w-24 shrink-0 items-center gap-1.5 @max-[370px]/row:w-20", faded)} title={clip.title}>
            <OwnClipMark />
            <span className="truncate text-muted-foreground">{clip.title}</span>
          </span>
          <span className={cn(cell, "flex min-w-0 flex-1 items-center gap-1.5", faded)}>
            <span className={cn("min-w-0 truncate", strong && "font-medium")}>{clip.people ?? ""}</span>
            {shown.map((l) => (
              <LabelChip key={l.id} label={l} variant="quiet" />
            ))}
          </span>
        </>
      ) : (
        // A name or labels of the coach's own: the name keeps room of its own, who is in it follows, quieter.
        <span className={cn(cell, "flex min-w-24 flex-1 items-center gap-1.5 overflow-hidden", faded)} title={[clip.title, clip.people].filter(Boolean).join(" · ")}>
          <OwnClipMark />
          <span className={cn("min-w-0 shrink-0 truncate", clip.people && "max-w-[60%]", strong && "font-medium")}>{clip.title}</span>
          {clip.people && <span className="min-w-0 truncate text-muted-foreground">{clip.people}</span>}
          {shown.map((l) => (
            <LabelChip key={l.id} label={l} variant="quiet" />
          ))}
        </span>
      )}
      {context !== undefined && <span className={cn(cell, "min-w-0 max-w-40 shrink-[3] truncate text-muted-foreground")}>{context ?? ""}</span>}
      {/* How long it runs, where a play's row has nothing. */}
      <span className={cn(cell, "shrink-0 text-muted-foreground nums @max-[370px]/row:hidden", faded)}>{clip.length}</span>
      {marks && <span className={cn(cell, "flex shrink-0 items-center gap-1")}>{marks}</span>}
      <span className={cn(cell, "flex shrink-0 items-center gap-0.5")} onClick={(ev) => ev.stopPropagation()}>
        {actions}
      </span>
    </>
  );
}

function PlayCells({ event: e, clock, now, strong, team, labels, context, score, dim = false, lead, pill, marks, check, actions, what: whatText, showWho = true }: PlayRowCellsProps & { event: PlayByPlayEvent }) {
  const faded = dim && "opacity-55";
  const clockText = clock === "with-period" ? playClock(e) : e.gameClockTime ? formatGameClock(e.gameClockTime) : periodLabel(e.period);
  const who = e.player ? `${e.player.pno ? `#${e.player.pno} ` : ""}${playerName(e)}` : (e.eventTeam?.teamName ?? "");
  const shown = labels.slice(0, 2);
  const more = labels.slice(2);
  const what = whatText ?? eventLabel(e);
  return (
    <>
      {lead}
      <span className={cn(cell, "flex shrink-0 items-center justify-center", check ? "w-4" : "w-3")}>
        {check?.on ? (
          <RowCheck on onToggle={check.onToggle} />
        ) : now ? (
          <>
            <Play aria-label="Playing" className={cn("size-2.5 fill-current text-foreground", check && "group-data-[selecting]/list:hidden")} />
            {check && <RowCheck on={false} onToggle={check.onToggle} className="hidden group-data-[selecting]/list:flex" />}
          </>
        ) : check ? (
          <RowCheck on={false} onToggle={check.onToggle} className="opacity-0 group-hover:opacity-100 group-data-[selecting]/list:opacity-100" />
        ) : null}
      </span>
      <span
        className={cn(cell, "shrink-0 whitespace-nowrap text-muted-foreground nums", clock === "with-period" ? sized : "w-10", faded)}
        data-sizer={clock === "with-period" ? WIDEST_CLOCK : undefined}
      >
        {clockText}
      </span>
      {team && (
        <span className={cn(cell, sized, "max-w-16 shrink-0 text-muted-foreground @max-[300px]/row:hidden", faded)} data-sizer={team.join("\n")}>
          <span className="truncate">{teamCode(e) ?? ""}</span>
        </span>
      )}
      {pill && <span className={cn(cell, "shrink-0")}>{pill}</span>}
      {/* What happened is the one thing a row must keep: in a narrow list the score goes first, then the team. */}
      <span className={cn(cell, "flex items-center gap-1.5", showWho ? "w-24 shrink-0 @max-[370px]/row:w-20" : "min-w-0 flex-1", faded)} title={what}>
        <EventDot event={e} />
        <span className={cn("truncate", showWho ? "text-muted-foreground" : strong && "font-medium")}>{what}</span>
      </span>
      <span className={cn(cell, "flex min-w-0 items-center gap-1.5", showWho ? "flex-1" : "shrink-0", faded)}>
        {showWho && <span className={cn("min-w-0 truncate", strong && "font-medium")}>{who}</span>}
        {shown.map((l) => (
          <LabelChip key={l.id} label={l} variant="quiet" />
        ))}
        {more.length > 0 && (
          <span className="shrink-0 text-subheadline text-muted-foreground" title={more.map((l) => l.name).join(", ")}>
            +{more.length}
          </span>
        )}
      </span>
      {context !== undefined && (
        <span className={cn(cell, "min-w-0 max-w-40 shrink truncate text-muted-foreground", faded)}>{context ?? ""}</span>
      )}
      {score !== undefined && (
        <span
          className={cn(cell, "flex w-9 shrink-0 justify-end text-muted-foreground nums @max-[370px]/row:hidden", faded)}
          aria-label={score ? `${score.home} to ${score.away}` : undefined}
        >
          {score && (
            <>
              <span className={cn(score.scored === 1 && "font-semibold text-foreground")}>{score.home}</span>
              <span aria-hidden>–</span>
              <span className={cn(score.scored === 2 && "font-semibold text-foreground")}>{score.away}</span>
            </>
          )}
        </span>
      )}
      {marks && <span className={cn(cell, "flex shrink-0 items-center gap-1")}>{marks}</span>}
      <span className={cn(cell, "flex shrink-0 items-center gap-0.5")} onClick={(ev) => ev.stopPropagation()}>
        {actions}
      </span>
    </>
  );
}
