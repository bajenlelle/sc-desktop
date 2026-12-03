/**
 * The framing editor's bar (use-framing-editor.ts): a lane over the clip with its points, and the controls.
 *
 * The lane spans the clip from its Start to its End (each a button that puts the playhead on that frame). Each point
 * is a diamond: press to select it (the playhead goes there), drag it sideways to change when, right-click or Delete
 * to remove it. A press on the lane elsewhere moves the playhead there.
 */
import { useEffect, useRef, useState } from "react";
import { Circle, RectangleVertical, RotateCcw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Kbd } from "@/components/ui/kbd";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cn } from "@/lib/utils";
import type { FramingEditor, LivePass, RecordRate } from "./use-framing-editor";
import { ENTER_KEY } from "@/lib/platform";

const RATES: { value: string; label: string; title: string }[] = [
  { value: "0.25", label: "¼×", title: "Record at quarter speed" },
  { value: "0.5", label: "½×", title: "Record at half speed" },
  { value: "1", label: "1×", title: "Record at full speed" },
];

/** What the bar says, from where things are. */
function hint(editor: FramingEditor): string {
  if (editor.recording) return "Drag the window to follow the player. Let go and it stays where you drop it.";
  const n = editor.keyframes.length;
  if (n === 0) return "Click the player in the picture. The window stays there for the whole clip.";
  if (n === 1) return "The window stays here for the whole clip. To pan, go to another moment and click again.";
  return `The window pans between ${n} points. Drag a point to change when it happens. Delete removes it.`;
}

export function FramingLane({ editor }: { editor: FramingEditor }) {
  const { clip, clock } = editor;
  const span = Math.max(0.001, clip.end - clip.start);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ from: number; t: number; x: number; moved: boolean } | null>(null);
  const draggedRef = useRef(false);
  // While recording: the pass so far (use-framing-editor's livePass), drawn when it changes; only this lane renders.
  const [pass, setPass] = useState<LivePass | null>(null);
  useEffect(() => {
    if (!editor.recording) {
      setPass(null);
      return;
    }
    let raf = 0;
    let seen = -1;
    const tick = () => {
      const p = editor.livePass.current;
      if (p && p.version !== seen) {
        seen = p.version;
        setPass(p.stretches.length ? p : null);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [editor.recording, editor.livePass]);
  const writtenAt = (t: number) => !!pass?.stretches.some(([a, b]) => t >= a - 0.16 && t <= b + 0.16);
  const points = pass ? pass.keyframes : editor.keyframes;

  // The playhead, every display frame.
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      const frac = Math.min(1, Math.max(0, (clock.time() - clip.start) / span));
      if (frac !== last && headRef.current) {
        headRef.current.style.left = `${frac * 100}%`;
        last = frac;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clock, clip.start, span]);

  const timeAt = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    return clip.start + Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width))) * span;
  };

  return (
    <div className="flex items-center gap-1.5" aria-label="Framing points" role="group">
      <Button variant="ghost" size="xs" className="shrink-0" onClick={() => editor.goEdge("start")} title="Go to the clip's first frame (Home)">
        Start
      </Button>
      <div className="relative h-7 flex-1 rounded-md bg-fill-2 px-2">
      <div
        ref={trackRef}
        className="relative h-full w-full cursor-pointer touch-none select-none"
        data-framing-lane
        onPointerDown={(e) => {
          if (e.button !== 0 || e.target !== e.currentTarget || editor.recording) return;
          editor.select(null);
          clock.pause();
          clock.seek(timeAt(e.clientX));
        }}
      >
        {/* The stretches the pass is writing, as they grow. */}
        {pass?.stretches.map(([a, b]) => (
          <span
            key={a}
            aria-hidden
            data-framing-written
            className="pointer-events-none absolute inset-y-1 rounded-sm bg-red-500/30"
            style={{ left: `${((a - clip.start) / span) * 100}%`, width: `${(Math.max(0.02, b - a) / span) * 100}%` }}
          />
        ))}
        {points.map((k) => {
          const dragging = drag?.from === k.t;
          const t = dragging ? drag.t : k.t;
          const selected = editor.selected !== null && Math.abs(editor.selected - k.t) < 0.0005;
          return (
            <ContextMenu key={k.t}>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Point at ${(k.t - clip.start).toFixed(1)} s`}
                  aria-pressed={selected}
                  data-framing-point={k.t}
                  className={cn(
                    "absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] shadow ring-1 ring-black/30 transition-transform duration-100 hover:scale-125 motion-reduce:transition-none",
                    pass && writtenAt(k.t) ? "bg-red-500" : selected ? "scale-125 bg-primary" : "bg-foreground/75",
                    dragging && "scale-125 cursor-grabbing",
                  )}
                  style={{ left: `${((t - clip.start) / span) * 100}%` }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || editor.recording) return;
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    editor.select(k.t);
                    setDrag({ from: k.t, t: k.t, x: e.clientX, moved: false });
                  }}
                  onPointerMove={(e) => {
                    if (!drag || drag.from !== k.t) return;
                    if (!drag.moved && Math.abs(e.clientX - drag.x) < 3) return;
                    const at = timeAt(e.clientX);
                    setDrag({ ...drag, t: at, moved: true });
                    clock.seek(at);
                  }}
                  onPointerUp={() => {
                    const d = drag;
                    setDrag(null);
                    if (d?.moved) draggedRef.current = true;
                    if (d?.moved && Math.abs(d.t - d.from) > 0.01) editor.move(d.from, d.t);
                    else if (d) clock.seek(d.from);
                  }}
                  onPointerCancel={() => setDrag(null)}
                  // Keyboard and assistive activation (no pointer) select it too; a click that ended a drag doesn't.
                  onClick={() => {
                    if (draggedRef.current) {
                      draggedRef.current = false;
                      return;
                    }
                    if (!editor.recording) editor.select(k.t);
                  }}
                />
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem onSelect={() => editor.select(k.t)}>Go to point</ContextMenuItem>
                <ContextMenuItem className="text-destructive focus:text-destructive" onSelect={() => editor.remove(k.t)}>
                  Remove point
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
        <div ref={headRef} className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-destructive" aria-hidden />
      </div>
      </div>
      <Button variant="ghost" size="xs" className="shrink-0" onClick={() => editor.goEdge("end")} title="Go to the clip's last frame (End)">
        End
      </Button>
    </div>
  );
}

export function FramingBar({
  editor,
  preview,
  onDone,
}: {
  editor: FramingEditor;
  /** See only what the export shows (the window, the rest dark). */
  preview?: { on: boolean; toggle: () => void };
  onDone?: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 px-1 py-1" aria-label="Framing" data-framing-bar>
      <FramingLane editor={editor} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant={editor.recording ? "destructive" : "outline"}
          onClick={editor.toggleRecord}
          title={editor.recording ? "Stop and keep this pass (R)" : "Play the clip slowed and follow the player by hand (R)"}
        >
          {editor.recording ? <Square className="fill-current" /> : <Circle className="fill-red-500 text-red-500" />}
          {editor.recording ? "Stop" : "Record"}
          <Kbd>R</Kbd>
        </Button>
        <SegmentedControl
          aria-label="Recording speed"
          value={String(editor.rate)}
          onValueChange={(v) => editor.setRate(Number(v) as RecordRate)}
          options={RATES}
        />
        <span className="mx-1 h-4 w-px bg-separator" aria-hidden />
        {preview && (
          <Button size="xs" variant={preview.on ? "secondary" : "ghost"} onClick={preview.toggle} aria-pressed={preview.on} title="See only what the vertical video shows">
            Preview
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={editor.reset} disabled={editor.keyframes.length === 0 || editor.recording}>
          <RotateCcw />
          Centre
        </Button>
        <span className="flex-1" />
        {onDone && (
          <Button size="xs" onClick={onDone} disabled={editor.recording}>
            Done
            <Kbd>{ENTER_KEY}</Kbd>
          </Button>
        )}
      </div>
      <p className={cn("px-1 text-xs", editor.recording ? "font-medium text-foreground" : "text-muted-foreground")} aria-live="polite">{hint(editor)}</p>
    </div>
  );
}

/** The button that opens framing for vertical exports (Playlists). */
export function VerticalCropButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return (
    <Button size="sm" variant={active ? "default" : "outline"} className="h-7 gap-1.5 text-xs" onClick={onToggle} title="Set where the 9:16 window sits in vertical exports">
      <RectangleVertical className="h-3.5 w-3.5" />
      Vertical crop
    </Button>
  );
}
