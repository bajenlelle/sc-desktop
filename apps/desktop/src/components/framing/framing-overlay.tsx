/**
 * The 9:16 window over the whole frame (use-framing-editor.ts).
 *
 * A press anywhere on the picture puts the window's centre there: it glides there (a short spring, none with reduced
 * motion) and keeps following the pointer until it's let go, which saves it at the playhead. A press on the window
 * itself drags it from where it was grabbed. Recording works the same way while the button is held: a press on the
 * window drags it from where it was grabbed (no jump), a press beside it glides it there and drags on from there; let
 * go and it stays where it was dropped (crop-path.ts recordPass, a latch).
 *
 * Positions are written outside React every display frame (timeupdate is ~4 Hz in WKWebView); everything is plain
 * divs, nothing canvas-backed over the video.
 */
import { useEffect, useRef } from "react";
import { animate, type AnimationPlaybackControls } from "framer-motion";
import { cxAt } from "@scoutable/shared/lib/crop-path";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { FramingEditor } from "./use-framing-editor";

export function FramingOverlay({ editor, dimmed = false }: { editor: FramingEditor; dimmed?: boolean }) {
  const reduced = useReducedMotionSafe();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);
  const leftRef = useRef<HTMLDivElement | null>(null);
  const rightRef = useRef<HTMLDivElement | null>(null);
  const shown = useRef(0.5);
  const glide = useRef<AnimationPlaybackControls | null>(null);
  const grab = useRef<{ pointerId: number; x: number; cx: number; moved: boolean } | null>(null);
  /** While recording: the window's centre the drag starts from (gliding when pressed beside it), and the pointer's move since. */
  const recBase = useRef(0.5);
  const recX = useRef(0);
  const recDx = useRef(0);
  const editorRef = useRef(editor);
  editorRef.current = editor;

  // Every display frame: the window where it is now.
  useEffect(() => {
    let raf = 0;
    let last = "";
    const tick = () => {
      const ed = editorRef.current;
      const c = containerRef.current;
      const win = windowRef.current;
      if (c && win && leftRef.current && rightRef.current) {
        const t = ed.clock.time();
        const frac = ed.windowFrac();
        // Recording: the hand while it holds the window, and the pass as it stands once it's let go (it stays where it
        // was dropped), not the path from before.
        const pass = ed.recording ? ed.livePass.current : null;
        const cx = ed.recording && ed.pointer.current.held
          ? ed.clamp(ed.pointer.current.cx)
          : ed.clamp(ed.live.current ?? (pass && pass.version > 0 ? cxAt(pass.keyframes, t) : ed.path.at(t)));
        shown.current = cx;
        const w = c.clientWidth;
        const winW = frac * w;
        const left = cx * w - winW / 2;
        const onPoint = !ed.recording && ed.keyframes.some((k) => Math.abs(k.t - t) < 0.03);
        const key = `${left.toFixed(1)}|${winW.toFixed(1)}|${w}|${onPoint}`;
        if (key !== last) {
          last = key;
          win.style.left = `${left}px`;
          win.style.width = `${winW}px`;
          leftRef.current.style.width = `${Math.max(0, left)}px`;
          rightRef.current.style.width = `${Math.max(0, w - left - winW)}px`;
          win.dataset.onPoint = onPoint ? "true" : "false";
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const fracOf = (clientX: number) => {
    const c = containerRef.current!;
    const r = c.getBoundingClientRect();
    return (clientX - r.left) / Math.max(1, r.width);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const ed = editorRef.current;
    glide.current?.stop();
    const w = containerRef.current!.clientWidth;
    const winW = ed.windowFrac() * w;
    const at = fracOf(e.clientX);
    const inside = Math.abs(at - shown.current) * w <= winW / 2;
    if (ed.recording) {
      // Grabbed: the window moves from where it is. Beside it: it glides there, and the drag goes on from there.
      recX.current = e.clientX;
      recDx.current = 0;
      recBase.current = shown.current;
      ed.pointer.current = { held: true, cx: shown.current };
      if (!inside) {
        const target = ed.clamp(at);
        if (reduced) {
          recBase.current = target;
          ed.pointer.current.cx = target;
        } else {
          glide.current = animate(shown.current, target, {
            ...springs.snappy,
            onUpdate: (v) => {
              recBase.current = v;
              if (ed.pointer.current.held) ed.pointer.current.cx = v + recDx.current;
            },
          });
        }
      }
      return;
    }
    if (ed.clock.playing()) ed.clock.pause();
    if (inside) {
      grab.current = { pointerId: e.pointerId, x: e.clientX, cx: shown.current, moved: false };
      ed.live.current = shown.current;
      return;
    }
    // Pressed beside the window: it goes there, and follows from there.
    const target = ed.clamp(at);
    grab.current = { pointerId: e.pointerId, x: e.clientX, cx: target, moved: true };
    if (reduced) ed.live.current = target;
    else {
      const from = shown.current;
      ed.live.current = from;
      glide.current = animate(from, target, {
        ...springs.snappy,
        onUpdate: (v) => {
          if (grab.current && !grab.current.moved) return;
          ed.live.current = v;
        },
      });
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ed = editorRef.current;
    if (ed.recording) {
      if (!ed.pointer.current.held) return;
      recDx.current = (e.clientX - recX.current) / Math.max(1, containerRef.current!.clientWidth);
      ed.pointer.current.cx = recBase.current + recDx.current;
      return;
    }
    const g = grab.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = (e.clientX - g.x) / Math.max(1, containerRef.current!.clientWidth);
    if (Math.abs(dx) < 0.002 && !g.moved) return;
    g.moved = true;
    glide.current?.stop();
    ed.live.current = ed.clamp(g.cx + dx);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const ed = editorRef.current;
    if (ed.recording) {
      ed.pointer.current.held = false;
      glide.current?.stop();
      return;
    }
    const g = grab.current;
    grab.current = null;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = (e.clientX - g.x) / Math.max(1, containerRef.current!.clientWidth);
    const cx = ed.clamp(g.cx + dx);
    // A press on the window that didn't move is nothing to save.
    if (!g.moved) {
      ed.live.current = null;
      return;
    }
    ed.place(cx);
    // The glide may still be on its way: it ends on the saved value, then the path takes over.
    const running = glide.current;
    if (!reduced && running && ed.live.current !== null && Math.abs(ed.live.current - cx) > 0.001) {
      running.stop();
      glide.current = animate(ed.live.current, cx, { ...springs.snappy, onUpdate: (v) => (ed.live.current = v), onComplete: () => (ed.live.current = null) });
    } else ed.live.current = null;
  };

  const mask = dimmed ? "bg-black/90" : "bg-black/55";
  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-[5] cursor-crosshair touch-none overflow-hidden select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      data-framing-overlay
      data-recording={editor.recording || undefined}
    >
      <div ref={leftRef} className={cn("pointer-events-none absolute inset-y-0 left-0", mask)} />
      <div ref={rightRef} className={cn("pointer-events-none absolute inset-y-0 right-0", mask)} />
      <div
        ref={windowRef}
        className="group/window absolute inset-y-0 cursor-grab active:cursor-grabbing"
        data-framing-window
      >
        {!dimmed && (
          <>
            <div
              className={cn(
                "pointer-events-none absolute inset-0 rounded-sm border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.5)] transition-colors duration-100",
                editor.recording ? "border-red-500" : "border-white/90 group-data-[on-point=true]/window:border-primary",
              )}
            />
            {/* Platform-UI safe band: Reels/TikTok cover ~top 14% and bottom 35%. */}
            <div className="pointer-events-none absolute inset-x-1 top-[14%] border-t border-dashed border-white/35" />
            <div className="pointer-events-none absolute inset-x-1 bottom-[35%] border-t border-dashed border-white/35" />
          </>
        )}
      </div>
      {editor.recording && (
        <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">
          <span className="size-2 animate-pulse rounded-full bg-red-500 motion-reduce:animate-none" />
          Recording at {editor.rate === 1 ? "full speed" : editor.rate === 0.5 ? "½ speed" : "¼ speed"}
        </div>
      )}
    </div>
  );
}
