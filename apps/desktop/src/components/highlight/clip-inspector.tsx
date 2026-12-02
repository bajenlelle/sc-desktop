/**
 * The inspector beside the preview: what can be changed on the selected clip (its ends, its framing, a copy,
 * taking it out), or, with nothing selected, on the whole video (its length against the kind's aim).
 */
import type { ReactNode } from "react";
import { AlertTriangle, Copy, Maximize2, Minus, Plus, RotateCcw, Trash2 } from "lucide-react";
import type { HighlightClipItem, HighlightProjectDoc } from "@scoutable/shared/lib/highlight-project";
import { formatLength } from "@/components/highlight/highlight-parts";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";

const NUDGE = 0.5;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-separator px-3 py-3 first:border-t-0">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Nudge({ label, onEarlier, onLater }: { label: string; onEarlier: () => void; onLater: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span>{label}</span>
      <span className="flex gap-1">
        <Button variant="ghost" size="icon-xs" aria-label={`${label} earlier`} onClick={onEarlier}><Minus /></Button>
        <Button variant="ghost" size="icon-xs" aria-label={`${label} later`} onClick={onLater}><Plus /></Button>
      </span>
    </div>
  );
}

/** What the clip's framing is, in words. */
function framingText(clip: HighlightClipItem, framing: boolean): string {
  if (framing) return "Following you…";
  switch (clip.crop.mode) {
    case "auto":
      return clip.crop.check ? "Follows you. Check it" : "Follows you";
    case "manual":
      return "Set by you";
    case "pending":
      return "Waiting to follow you";
    case "centre":
      return clip.crop.reason === "failed" ? "Centred. Couldn't follow you" : "Centred";
  }
}

export function ClipInspector({
  clip,
  title,
  subtitle,
  framing,
  canFrame,
  vertical,
  onTrim,
  onFullFrame,
  onCentre,
  onFrameAgain,
  onDuplicate,
  onRemove,
  children,
}: {
  clip: HighlightClipItem;
  title: string;
  subtitle: string | null;
  /** Its framing is running now. */
  framing: boolean;
  /** It's a suggestion and framing is on: it can be framed again. */
  canFrame: boolean;
  vertical: boolean;
  onTrim: (ends: { in?: number; out?: number }) => void;
  onFullFrame: () => void;
  onCentre: () => void;
  onFrameAgain: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** Effects and text, between framing and the clip's own actions. */
  children?: ReactNode;
}) {
  const auto = clip.crop.mode === "auto" ? clip.crop : null;
  return (
    <div className="flex flex-col" aria-label="Clip">
      <div className="px-3 pt-3 pb-2">
        <p className="truncate text-sm font-medium">{title}</p>
        {subtitle && <p className="truncate text-xs text-muted-foreground nums">{subtitle}</p>}
      </div>
      <Section title={`Length · ${formatLength(clip.out - clip.in)}`}>
        <Nudge label="Start" onEarlier={() => onTrim({ in: clip.in - NUDGE })} onLater={() => onTrim({ in: clip.in + NUDGE })} />
        <Nudge label="End" onEarlier={() => onTrim({ out: clip.out - NUDGE })} onLater={() => onTrim({ out: clip.out + NUDGE })} />
      </Section>
      {vertical && (
        <Section title="Framing">
          <p className="text-sm">{framingText(clip, framing)}</p>
          {auto?.shotMissing && (
            <p className="flex items-start gap-1 text-xs font-medium text-warning">
              <AlertTriangle className="mt-px size-3 shrink-0" />
              The shot may be outside this clip. Check the game's sync.
            </p>
          )}
          <p className="text-xs text-muted-foreground">Drag the picture to move the window at that moment.</p>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="xs" onClick={onFullFrame}><Maximize2 />Full frame</Button>
            {clip.crop.mode !== "centre" && clip.crop.mode !== "pending" && <Button variant="outline" size="xs" onClick={onCentre}>Centre</Button>}
            {canFrame && !framing && clip.crop.mode !== "auto" && clip.crop.mode !== "pending" && (
              <Button variant="outline" size="xs" onClick={onFrameAgain}><RotateCcw />Follow me</Button>
            )}
          </div>
        </Section>
      )}
      {children}
      <Section title="Clip">
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="xs" onClick={onDuplicate}><Copy />Duplicate <Kbd>⌘D</Kbd></Button>
          <Button variant="outline" size="xs" onClick={onRemove} className="text-destructive hover:text-destructive"><Trash2 />Remove</Button>
        </div>
      </Section>
    </div>
  );
}

export function VideoInspector({ doc, seconds, clips, onFill, canFill, children }: {
  doc: HighlightProjectDoc;
  seconds: number;
  clips: number;
  onFill: () => void;
  /** There are suggestions left to add. */
  canFill: boolean;
  /** Sound and music, before the tips. */
  children?: ReactNode;
}) {
  const short = seconds < doc.targetSeconds - 2;
  return (
    <div className="flex flex-col" aria-label="Video">
      <div className="px-3 pt-3 pb-2">
        <p className="text-sm font-medium">Your video</p>
        <p className="text-xs text-muted-foreground nums">{clips === 1 ? "1 clip" : `${clips} clips`} · {doc.format}</p>
      </div>
      <Section title="Length">
        <p className="text-sm nums">{formatLength(seconds)} <span className="text-muted-foreground">of about {formatLength(doc.targetSeconds)}</span></p>
        <div className="h-1 overflow-hidden rounded-full bg-fill-3">
          <div className="h-full origin-left bg-primary" style={{ transform: `scaleX(${Math.min(1, seconds / Math.max(1, doc.targetSeconds))})` }} />
        </div>
        {short && canFill && (
          <Button variant="outline" size="xs" className="self-start" onClick={onFill}>
            <Plus />Add your next best plays
          </Button>
        )}
      </Section>
      {children}
      <Section title="Tips">
        <p className="text-xs text-muted-foreground">Select a clip to change it. <Kbd>Space</Kbd> plays, <Kbd>⌘Z</Kbd> undoes.</p>
      </Section>
    </div>
  );
}
