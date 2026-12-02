/**
 * The inspector's Effects and Text for the selected clip: slow motion, frames held with a drawing (spotlight,
 * arrow, text: the playlist editor's own tools), a slowed replay of the key moment, the kind's hook or label in the
 * user's own words (or off), and lines of text of their own with where and when they show.
 *
 * Text fields keep what is typed and save it when they lose focus or on Return, so typing is one step of the
 * history, not one per letter.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Pencil, Plus, X, ZoomIn } from "lucide-react";
import type { ClipDrawing } from "@scoutable/shared/lib/clip-drawing";
import { clampSlowLength, slowAtPlayhead, SLOW_STEP, type SlowRate, type SlowSection } from "@scoutable/shared/lib/clip-timeline";
import type { ClipGraphic, ClipText, HighlightClipItem } from "@scoutable/shared/lib/highlight-project";
import type { HighlightOverlay } from "@scoutable/shared/lib/highlight-render";
import { ZOOM_SCALES, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PopUpButton, type PopUpOption } from "@/components/ui/pop-up-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";

const newId = () => crypto.randomUUID();
const RATES: { value: string; label: string }[] = [
  { value: "0.5", label: "½×" },
  { value: "0.25", label: "¼×" },
];
const seconds = (s: number) => `${(Math.round(s * 10) / 10).toFixed(1)} s`;

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-separator px-3 py-3 first:border-t-0">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** A field that saves when it's left or on Return, not on every key. */
export function CommitInput({ value, placeholder, label, maxLength = 60, onCommit }: { value: string; placeholder?: string; label: string; maxLength?: number; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <Input
      value={draft}
      placeholder={placeholder}
      aria-label={label}
      maxLength={maxLength}
      className="h-7 text-sm"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function EffectsSection({
  clip,
  playheadAt,
  onSlows,
  onReplay,
  onDraw,
  onRemoveDrawing,
  selectedZoom = null,
  onAddZoom,
  onZoom,
  onSelectZoom,
}: {
  clip: HighlightClipItem;
  /** The source second under the playhead, when it's inside this clip. */
  playheadAt: () => number | null;
  onSlows: (slows: SlowSection[]) => void;
  onReplay: (replay: HighlightClipItem["replay"] | null) => void;
  /** Freeze a frame and draw on it: an existing drawing to change, or a new one at the playhead. */
  onDraw: (drawing: ClipDrawing | null) => void;
  onRemoveDrawing: (id: string) => void;
  /** The zoom being changed (its point shows over the picture). */
  selectedZoom?: string | null;
  /** A zoom at the playhead. */
  onAddZoom?: () => void;
  /** A zoom changed, or taken out with null. */
  onZoom?: (id: string, zoom: ZoomSection | null) => void;
  onSelectZoom?: (id: string | null) => void;
}) {
  const slows = clip.slows ?? [];
  const drawings = clip.drawings ?? [];
  const addSlow = () => {
    const at = playheadAt() ?? Math.max(clip.in, (clip.source.anchorAt ?? clip.in) - 1.5);
    const hit = slowAtPlayhead(slows, at, clip.in, clip.out, newId);
    if (hit?.created) onSlows([...slows, hit.open]);
  };
  const change = (s: SlowSection, patch: Partial<SlowSection>) => onSlows(slows.map((x) => (x.id === s.id ? { ...x, ...patch } : x)));
  const zooms = clip.zooms ?? [];
  return (
    <Section title="Effects">
      {zooms.map((z) => (
        <div
          key={z.id}
          className={cn("flex flex-col gap-1.5 rounded-md bg-fill-1 p-2 text-sm", selectedZoom === z.id && "ring-2 ring-primary/60")}
          aria-label="Zoom"
          data-inspector-zoom={z.id}
          onClick={() => onSelectZoom?.(z.id)}
        >
          <div className="flex items-center gap-1">
            <span className="min-w-0 flex-1 truncate">Zoom at {seconds(z.from - clip.in)} for {seconds(z.to - z.from)}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Remove zoom" onClick={(e) => { e.stopPropagation(); onZoom?.(z.id, null); }}><X /></Button>
          </div>
          <SegmentedControl
            aria-label="How close"
            value={String(z.scale)}
            onValueChange={(v) => onZoom?.(z.id, { ...z, scale: Number(v) })}
            options={ZOOM_SCALES.map((k) => ({ value: String(k), label: `${k}×` }))}
          />
          {selectedZoom === z.id && <p className="text-xs text-muted-foreground">Press and drag on the picture to aim it at the player.</p>}
        </div>
      ))}
      {slows.map((s) => (
        <div key={s.id} className="flex flex-col gap-1.5 rounded-md bg-fill-1 p-2 text-sm" aria-label="Slow motion" data-inspector-slow={s.id}>
          <div className="flex items-center gap-1">
            <span className="min-w-0 flex-1 truncate">Slow motion from {seconds(s.t - clip.in)}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Remove slow motion" onClick={() => onSlows(slows.filter((x) => x.id !== s.id))}><X /></Button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <SegmentedControl aria-label="Speed" value={String(s.rate)} onValueChange={(v) => change(s, { rate: Number(v) as SlowRate })} options={RATES} />
            <Stepper label="length" value={s.length} step={SLOW_STEP} min={0.5} format={seconds} onChange={(n) => change(s, { length: clampSlowLength(slows, s, n, clip.in, clip.out) })} />
          </div>
        </div>
      ))}
      {drawings.map((d: ClipDrawing) => (
        <div key={d.id} className="flex items-center gap-2 text-sm" aria-label="Freeze frame">
          <span className="min-w-0 flex-1 truncate">Freeze at {seconds(d.t - clip.in)} for {seconds(d.hold)}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Edit drawing" onClick={() => onDraw(d)}><Pencil /></Button>
          <Button variant="ghost" size="icon-xs" aria-label="Remove freeze frame" onClick={() => onRemoveDrawing(d.id)}><X /></Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-1.5">
        <Button variant="outline" size="xs" onClick={addSlow}><Plus />Slow motion</Button>
        <Button variant="outline" size="xs" onClick={() => onDraw(null)}><Plus />Freeze and draw</Button>
        {onAddZoom && <Button variant="outline" size="xs" onClick={onAddZoom}><ZoomIn />Zoom <Kbd>Z</Kbd></Button>}
      </div>
      <label className="flex items-center justify-between gap-2 text-sm" data-inspector-replay>
        Slow-mo replay
        <Switch checked={!!clip.replay} onCheckedChange={(on) => onReplay(on ? { from: 0, to: 0, rate: 0.5 } : null)} aria-label="Slow-mo replay" />
      </label>
      {clip.replay && <p className="-mt-1 text-xs text-muted-foreground">The play again, slowed, right after the clip. Drag it on the timeline to pick the moment.</p>}
      {clip.replay && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <SegmentedControl aria-label="Replay speed" value={String(clip.replay.rate)} onValueChange={(v) => onReplay({ ...clip.replay!, rate: Number(v) as SlowRate })} options={RATES} />
          <Stepper
            label="replay length"
            value={Math.round((clip.replay.to - clip.replay.from) * 10) / 10}
            step={0.5}
            min={0.5}
            max={Math.min(5, clip.out - clip.in)}
            format={seconds}
            onChange={(n) => onReplay({ ...clip.replay!, from: Math.max(clip.in, clip.replay!.to - n) })}
          />
        </div>
      )}
    </Section>
  );
}

const POSITIONS: { value: ClipText["pos"]; label: string }[] = [
  { value: "top", label: "Top" },
  { value: "middle", label: "Middle" },
  { value: "lower", label: "Lower" },
];


export function TextSection({
  clip,
  graphics,
  playheadAt,
  onGraphic,
  onTexts,
}: {
  clip: HighlightClipItem;
  /** The clip's graphic now, and how the label and the name and stats would read; the label is null without a play. */
  graphics: {
    graphic: ClipGraphic;
    hook: Extract<HighlightOverlay, { kind: "hook" }> | null;
    label: Extract<HighlightOverlay, { kind: "label" }> | null;
  } | null;
  playheadAt: () => number | null;
  onGraphic: (graphic: ClipGraphic) => void;
  onTexts: (texts: ClipText[]) => void;
}) {
  const texts = clip.texts ?? [];
  const own = (role: "hook" | "label") => texts.find((x) => x.role === role);
  const setOwn = (role: "hook" | "label", patch: Partial<ClipText>) => {
    const was = own(role);
    const next = { id: was?.id ?? newId(), role, text: "", pos: "top" as const, ...was, ...patch };
    onTexts([...texts.filter((x) => x.role !== role), next]);
  };
  const free = texts.filter((x) => x.role === "text");
  const change = (t: ClipText, patch: Partial<ClipText>) => onTexts(texts.map((x) => (x.id === t.id ? { ...x, ...patch } : x)));
  const choices: PopUpOption<ClipGraphic>[] = [
    { value: "none", label: "None", description: "Only your own text" },
    {
      value: "label",
      label: "Play label",
      description: graphics?.label ? [graphics.label.clock, graphics.label.play, graphics.label.score].filter(Boolean).join(" · ") : "This clip has no play",
      disabled: !graphics?.label,
    },
    { value: "hook", label: "Name and stats", description: graphics?.hook?.line || "The player and the game" },
  ];
  return (
    <Section title="Text">
      {graphics && (
        <>
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>On the clip</span>
            <PopUpButton aria-label="Graphic on the clip" value={graphics.graphic} onValueChange={onGraphic} options={choices} variant="field" size="sm" align="end" />
          </div>
          {graphics.graphic === "hook" && graphics.hook && (
            <>
              <CommitInput label="Big line" value={own("hook")?.text ?? ""} placeholder={graphics.hook.line} onCommit={(v) => setOwn("hook", { text: v })} />
              <CommitInput label="Small line" value={own("hook")?.sub ?? ""} placeholder={graphics.hook.who} onCommit={(v) => setOwn("hook", { sub: v })} />
            </>
          )}
          {graphics.graphic === "label" && graphics.label && (
            <CommitInput label="Play" value={own("label")?.text ?? ""} placeholder={graphics.label.play} onCommit={(v) => setOwn("label", { text: v })} />
          )}
        </>
      )}
      {free.map((t) => (
        <div key={t.id} className="flex flex-col gap-1.5 rounded-md bg-fill-1 p-2" aria-label="Your text">
          <div className="flex items-center gap-1">
            <CommitInput label="Text" value={t.text} placeholder="Your text" onCommit={(v) => change(t, { text: v })} />
            <Button variant="ghost" size="icon-xs" aria-label="Remove text" onClick={() => onTexts(texts.filter((x) => x.id !== t.id))}><X /></Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <SegmentedControl aria-label="Where" value={t.pos} onValueChange={(pos) => change(t, { pos })} options={POSITIONS} />
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                const at = playheadAt();
                if (at !== null) change(t, { from: at, to: t.to !== undefined && t.to <= at ? undefined : t.to });
              }}
            >
              Start here
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                const at = playheadAt();
                if (at !== null) change(t, { to: at, from: t.from !== undefined && t.from >= at ? undefined : t.from });
              }}
            >
              End here
            </Button>
            {(t.from !== undefined || t.to !== undefined) && (
              <Button variant="ghost" size="xs" onClick={() => change(t, { from: undefined, to: undefined })}>Whole clip</Button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground nums">
            {t.from === undefined && t.to === undefined ? "Shows for the whole clip" : `Shows from ${seconds((t.from ?? clip.in) - clip.in)} to ${seconds((t.to ?? clip.out) - clip.in)}`}
          </p>
        </div>
      ))}
      <Button variant="outline" size="xs" className="self-start" onClick={() => onTexts([...texts, { id: newId(), role: "text", text: "", pos: "lower" }])}>
        <Plus />Add text
      </Button>
    </Section>
  );
}
