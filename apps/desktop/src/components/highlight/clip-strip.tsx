/**
 * The video's clips in order, under the preview: a 9:16 still of each where its window is, the one selected and
 * the one playing marked. Drag a clip to move it (a step of the history when it's let go), click to select it.
 * The timeline replaces this row (the editor's step 5).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Reorder } from "framer-motion";
import { AlertTriangle, X } from "lucide-react";
import { cropWidthFrac, cxAt } from "@scoutable/shared/lib/crop-path";
import { playClock } from "@scoutable/shared/lib/events";
import type { SubjectPlay } from "@scoutable/shared/lib/highlight-games";
import { clipKeyframes, type HighlightClipItem } from "@scoutable/shared/lib/highlight-project";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { subjectPlayName } from "@/components/highlight/plays-panel";
import { formatLength } from "@/components/highlight/highlight-parts";
import { useHighlightStill } from "@/lib/highlight-stills";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";

const CROP_W = cropWidthFrac(1920, 1080);

/** Where a clip's still is taken: just before its play, inside the clip. */
export const stillAt = (c: HighlightClipItem) => Math.min(c.out - 0.05, Math.max(c.in, (c.source.anchorAt ?? (c.in + c.out) / 2) - 0.8));

export function ClipStrip({ clips, playOf, matchById, missingVideo, framing, selected, playing, vertical, onReorder, onSelect, onRemove }: {
  clips: HighlightClipItem[];
  playOf: (playKey: string | null) => SubjectPlay | undefined;
  matchById: ReadonlyMap<string, StoredMatch>;
  missingVideo: ReadonlySet<string>;
  framing: ReadonlySet<string>;
  selected: string | null;
  playing: string | null;
  vertical: boolean;
  onReorder: (ids: string[]) => void;
  onSelect: (id: string) => void;
  onRemove: (clip: HighlightClipItem) => void;
}) {
  const reduced = useReducedMotionSafe();
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const dragOrderRef = useRef<string[] | null>(null);
  const byId = useMemo(() => new Map(clips.map((c) => [c.id, c])), [clips]);
  const ids = dragOrder ?? clips.map((c) => c.id);
  // A drop ends with a click on the clip under the pointer: ignore the click that comes right after a drag.
  const dragging = useRef(false);
  useEffect(() => {
    setDragOrder(null);
    dragOrderRef.current = null;
  }, [clips]);
  return (
    <Reorder.Group
      axis="x"
      values={ids}
      onReorder={(next) => {
        dragOrderRef.current = next;
        setDragOrder(next);
      }}
      className="flex gap-2 overflow-x-auto px-3 py-2"
      aria-label="Clips"
    >
      {ids.flatMap((id, i) => {
        const clip = byId.get(id);
        if (!clip) return [];
        return [
          <Reorder.Item
            key={id}
            value={id}
            transition={reduced ? { duration: 0 } : springs.standard}
            whileDrag={{ scale: 1.04 }}
            onDragStart={() => { dragging.current = true; }}
            onDragEnd={() => {
              window.setTimeout(() => { dragging.current = false; }, 100);
              const next = dragOrderRef.current;
              if (next && next.some((x, k) => x !== clips[k]?.id)) onReorder(next);
              else setDragOrder(null);
            }}
            className="shrink-0 cursor-grab active:cursor-grabbing"
          >
            <ClipTile
              clip={clip}
              index={i}
              play={playOf(clip.source.playKey)}
              match={matchById.get(clip.source.matchId)}
              missing={missingVideo.has(clip.source.matchId)}
              framing={!!clip.source.playKey && framing.has(clip.source.playKey)}
              selected={selected === id}
              playing={playing === id}
              vertical={vertical}
              onSelect={() => { if (!dragging.current) onSelect(id); }}
              onRemove={() => onRemove(clip)}
            />
          </Reorder.Item>,
        ];
      })}
    </Reorder.Group>
  );
}

function ClipTile({ clip, index, play, match, missing, framing, selected, playing, vertical, onSelect, onRemove }: {
  clip: HighlightClipItem;
  index: number;
  play: SubjectPlay | undefined;
  match: StoredMatch | undefined;
  missing: boolean;
  framing: boolean;
  selected: boolean;
  playing: boolean;
  vertical: boolean;
  onSelect: () => void;
  onRemove: () => void;
}) {
  const at = stillAt(clip);
  const path = match?.videoUrl && !missing ? match.videoUrl : null;
  const still = useHighlightStill(path ? { path, at, crop: vertical ? { cx: cxAt(clipKeyframes(clip), at), w: CROP_W } : null } : null);
  const auto = clip.crop.mode === "auto" ? clip.crop : null;
  const name = play ? subjectPlayName(play) : "Clip";
  return (
    <div className="group relative flex w-[84px] flex-col gap-1" data-clip-id={clip.id} data-crop={clip.crop.mode} data-selected={selected || undefined}>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        aria-label={play ? `${name}, ${playClock(play.anchor)}` : name}
        className={cn(
          "relative w-full overflow-hidden rounded-lg bg-fill-1 outline-none transition-[transform,box-shadow] duration-100 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-selection",
          vertical ? "aspect-[9/16]" : "aspect-video",
          selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        )}
      >
        {still ? <img src={still} alt="" draggable={false} className="absolute inset-0 size-full object-cover" /> : <div className={cn("absolute inset-0", path && "animate-pulse bg-fill-2")} />}
        <span className="absolute top-1 left-1 flex size-4 items-center justify-center rounded-full bg-black/55 text-[10px] font-semibold text-white nums">{index + 1}</span>
        {playing && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
        {framing && <span className="absolute inset-x-1 bottom-1.5 rounded bg-black/55 py-px text-center text-[10px] font-medium text-white">Framing…</span>}
        {(auto?.check || auto?.shotMissing) && !framing && (
          <span className="absolute right-1 bottom-1 flex size-4 items-center justify-center rounded-full bg-black/55 text-warning" title={auto?.shotMissing ? "The shot may be outside this clip" : "Check the framing"}>
            <AlertTriangle className="size-2.5" />
          </span>
        )}
        {missing && <span className="absolute inset-0 flex items-center justify-center px-1 text-center text-[10px] text-muted-foreground">Video not here</span>}
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove from the video"
        className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity duration-100 group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X className="size-3" />
      </button>
      <p className="truncate px-0.5 text-[11px] leading-tight">
        <span className="font-medium text-foreground">{name}</span>
        <span className="text-muted-foreground nums"> · {formatLength(clip.out - clip.in)}</span>
      </p>
    </div>
  );
}
