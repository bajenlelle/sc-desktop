/**
 * The inspector for one effect selected on its own (a zoom, a slow motion, a frame held with a drawing), under a way
 * back to its clip: what it does, how long, and copying it or taking it out. The clip itself isn't selected meanwhile;
 * ⌘D and Delete act on the effect alone.
 */
import { Copy, Pause, Pencil, Snail, Trash2, ZoomIn } from "lucide-react";
import { HOLD_MAX, HOLD_MIN, type ClipDrawing } from "@scoutable/shared/lib/clip-drawing";
import { clampSlowLength, SLOW_STEP, type SlowRate, type SlowSection } from "@scoutable/shared/lib/clip-timeline";
import type { EffectKind, HighlightClipItem } from "@scoutable/shared/lib/highlight-project";
import { ZOOM_SCALES, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import { Section, SlowSound, withMuted } from "@/components/highlight/clip-effects";
import { ItemHeader } from "@/components/highlight/clip-inspector";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Stepper } from "@/components/ui/stepper";
import { modKey } from "@/lib/platform";

const seconds = (s: number) => `${(Math.round(s * 10) / 10).toFixed(1)} s`;
const RATES: { value: string; label: string }[] = [
  { value: "0.5", label: "½×" },
  { value: "0.25", label: "¼×" },
];

export const EFFECT_NAMES: Record<EffectKind, string> = { zoom: "Zoom", slow: "Slow motion", freeze: "Freeze frame" };
export const EFFECT_ICONS: Record<EffectKind, typeof ZoomIn> = { zoom: ZoomIn, slow: Snail, freeze: Pause };

/** Where an effect is in its clip and how long it lasts, in words. */
export function effectWhen(clip: HighlightClipItem, kind: EffectKind, id: string): string {
  if (kind === "zoom") {
    const z = clip.zooms?.find((x) => x.id === id);
    return z ? `${seconds(z.to - z.from)} from ${seconds(z.from - clip.in)}` : "";
  }
  if (kind === "slow") {
    const s = clip.slows?.find((x) => x.id === id);
    return s ? `${seconds(s.length)} from ${seconds(s.t - clip.in)}` : "";
  }
  const d = clip.drawings?.find((x) => x.id === id);
  return d ? `${seconds(d.hold)} at ${seconds(d.t - clip.in)}` : "";
}

export function EffectInspector({
  clip,
  clipTitle,
  kind,
  id,
  onBack,
  onZoom,
  onSlows,
  onDrawing,
  onEditDrawing,
  onDuplicate,
  onRemove,
}: {
  clip: HighlightClipItem;
  /** The clip's name: where the back link goes. */
  clipTitle: string;
  kind: EffectKind;
  id: string;
  onBack: () => void;
  onZoom: (zoom: ZoomSection) => void;
  onSlows: (slows: SlowSection[]) => void;
  onDrawing: (drawing: ClipDrawing) => void;
  onEditDrawing: (drawing: ClipDrawing) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const zoom = kind === "zoom" ? clip.zooms?.find((x) => x.id === id) : undefined;
  const slow = kind === "slow" ? clip.slows?.find((x) => x.id === id) : undefined;
  const drawing = kind === "freeze" ? clip.drawings?.find((x) => x.id === id) : undefined;
  const Icon = EFFECT_ICONS[kind];
  return (
    <div className="flex flex-col" aria-label={EFFECT_NAMES[kind]} data-effect-inspector={kind}>
      <ItemHeader
        backLabel={clipTitle}
        title={
          <span className="flex items-center gap-1.5">
            <Icon className="size-3.5 text-muted-foreground" />
            {EFFECT_NAMES[kind]}
          </span>
        }
        subtitle={effectWhen(clip, kind, id)}
        onBack={onBack}
      />
      {zoom && (
        <Section title="How close">
          <SegmentedControl
            aria-label="How close"
            value={String(zoom.scale)}
            onValueChange={(v) => onZoom({ ...zoom, scale: Number(v) })}
            options={ZOOM_SCALES.map((k) => ({ value: String(k), label: `${k}×` }))}
          />
          <p className="text-xs text-muted-foreground">Press and drag on the picture to aim it at the player. Drag its ends on the timeline to make it longer or shorter.</p>
        </Section>
      )}
      {slow && (
        <Section title="Speed">
          <div className="flex items-center justify-between gap-2 text-sm">
            <SegmentedControl
              aria-label="Speed"
              value={String(slow.rate)}
              onValueChange={(v) => onSlows((clip.slows ?? []).map((x) => (x.id === slow.id ? { ...x, rate: Number(v) as SlowRate } : x)))}
              options={RATES}
            />
            <Stepper
              label="length"
              value={slow.length}
              step={SLOW_STEP}
              min={0.5}
              format={seconds}
              onChange={(n) => onSlows((clip.slows ?? []).map((x) => (x.id === slow.id ? { ...x, length: clampSlowLength(clip.slows ?? [], slow, n, clip.in, clip.out) } : x)))}
            />
          </div>
          <SlowSound muted={!!slow.muted} label="Game sound in slow motion" onChange={(muted) => onSlows((clip.slows ?? []).map((x) => (x.id === slow.id ? withMuted(x, muted) : x)))} />
        </Section>
      )}
      {drawing && (
        <Section title="Hold">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>Stays on screen for</span>
            <Stepper label="hold" value={drawing.hold} step={0.5} min={HOLD_MIN} max={HOLD_MAX} format={seconds} onChange={(hold) => onDrawing({ ...drawing, hold })} />
          </div>
          <Button variant="outline" size="xs" className="self-start" onClick={() => onEditDrawing(drawing)}>
            <Pencil />
            Edit drawing
          </Button>
        </Section>
      )}
      <Section title={EFFECT_NAMES[kind]}>
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="xs" onClick={onDuplicate}><Copy />Duplicate <Kbd>{modKey("D")}</Kbd></Button>
          <Button variant="outline" size="xs" onClick={onRemove} className="text-destructive hover:text-destructive"><Trash2 />Remove</Button>
        </div>
      </Section>
    </div>
  );
}
