import { memo, type ReactNode } from "react";
import { Check, Play, Scissors } from "lucide-react";
import type { TimedCustomClip } from "@scoutable/shared/lib/clip-composer";
import type { Label } from "@scoutable/shared/types/labels";
import { LabelChip } from "@/components/labels/LabelChip";
import { ActiveRowPill, playRowClass, RowLabelButton, RowPlaylistSlot, RowTip, sized } from "@/components/plays/play-row";
import { pressable } from "@/lib/pressable";
import { cn } from "@/lib/utils";
import type { CollectStatus } from "./game-play-row";

const cell = "relative z-10";

/**
 * One of the coach's own clips in the game's list (docs/custom-clips.md),
 * where it starts among the plays: the clock it starts at, scissors and its
 * name (or its labels, or "Clip"), its labels, how long it runs, and the two
 * things to do with it, label it and add it. The row plays it; ⌘ and Shift
 * pick it into the selection, as a play's row does. Its menu (right-click)
 * changes or deletes it.
 */
export const GameCustomRow = memo(function GameCustomRow({
  clip,
  clock,
  title,
  titleIsLabels,
  length,
  people,
  teamCodes,
  active,
  selected,
  playing,
  labels,
  collect,
  targetName,
  menuOpen,
  labelPicker,
  onPress,
  onAdd,
  onRemove,
  onLabel,
}: {
  clip: TimedCustomClip;
  /** The game clock it starts at ("4:52"), or the period where the feed keeps none. */
  clock: string;
  title: string;
  /** The title is the clip's labels (it has no name): the chips would say it twice. */
  titleIsLabels: boolean;
  /** "31 s" */
  length: string;
  /** Who is in it, as a play's row names its player: "Ali Kılıç, Sam Berg"; empty when it names nobody. */
  people: string;
  /** The list's team column (both teams listed): kept empty here, so the clip's name lines up with the plays'. */
  teamCodes: readonly string[] | null;
  active: boolean;
  selected: boolean;
  playing: boolean;
  labels: readonly Label[];
  collect: CollectStatus;
  targetName: string | null;
  menuOpen: boolean;
  labelPicker: ReactNode | null;
  onPress: (clip: TimedCustomClip, mods: { shift: boolean; toggle: boolean }) => void;
  onAdd: (clip: TimedCustomClip, anchor: HTMLElement) => void;
  onRemove: (clip: TimedCustomClip) => void;
  onLabel: (clip: TimedCustomClip) => void;
}) {
  const chips = titleIsLabels ? [] : labels.slice(0, 2);
  return (
    <div
      {...pressable(() => onPress(clip, { shift: false, toggle: false }), { space: false })}
      onClick={(ev) => onPress(clip, { shift: ev.shiftKey, toggle: ev.metaKey || ev.ctrlKey })}
      onContextMenu={(ev) => {
        if (!ev.currentTarget.contains(ev.target as Node)) ev.stopPropagation();
      }}
      data-row-key={clip.key}
      data-row-kind="custom"
      data-selected={selected || undefined}
      aria-current={active || undefined}
      className={`${playRowClass({ selected, menuOpen })} scroll-my-16`}
    >
      {active && !selected && <ActiveRowPill />}
      <span className={cn(cell, "flex w-4 shrink-0 items-center justify-center")}>
        {selected ? (
          <span aria-hidden className="flex size-3.5 items-center justify-center rounded-[4px] border border-foreground bg-foreground text-background">
            <Check className="size-2.5" strokeWidth={3.5} />
          </span>
        ) : active && playing ? (
          <Play aria-label="Playing" className="size-2.5 fill-current text-foreground" />
        ) : null}
      </span>
      <span className={cn(cell, "w-10 shrink-0 whitespace-nowrap text-muted-foreground nums")}>{clock}</span>
      {teamCodes && <span aria-hidden className={cn(cell, sized, "max-w-16 shrink-0 @max-[300px]/row:hidden")} data-sizer={teamCodes.join("\n")} />}
      <span className={cn(cell, "flex min-w-0 flex-1 items-center gap-1.5")} title={[title, people].filter(Boolean).join(" · ")}>
        <Scissors aria-label="Your clip" className="size-3 shrink-0 text-muted-foreground" />
        <span className={cn("min-w-0 shrink-0 truncate", people && "max-w-[60%]", active && "font-medium")}>{title}</span>
        {people && <span className="min-w-0 truncate text-muted-foreground">{people}</span>}
        {chips.map((l) => (
          <LabelChip key={l.id} label={l} variant="quiet" />
        ))}
      </span>
      <span className={cn(cell, "w-9 shrink-0 text-right text-muted-foreground nums @max-[370px]/row:hidden")}>{length}</span>
      <span className={cn(cell, "flex shrink-0 items-center gap-0.5")} onClick={(ev) => ev.stopPropagation()}>
        {labelPicker ?? (
          <RowTip label="Label" keyHint="G">
            <RowLabelButton visible={active || labels.length > 0} aria-label="Label this clip" onClick={() => onLabel(clip)} />
          </RowTip>
        )}
        <RowPlaylistSlot status={collect} targetName={targetName} visible={active} onAdd={(anchor) => onAdd(clip, anchor)} onRemove={() => onRemove(clip)} />
      </span>
    </div>
  );
});
