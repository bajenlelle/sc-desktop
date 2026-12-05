/**
 * The highlight timeline's zoom (2026-12-05): one place that decides the scale and the scroll together.
 *
 * - A pinch or ⌘-scroll (Ctrl on Windows) zooms around the pointer: the second under it holds still.
 * - The buttons, the slider and the keys zoom around the playhead: in view it keeps its place, out of view it comes
 *   to the middle (Premiere's and Resolve's keys do the same).
 * - Fit shows the whole video, and is as far out as the zoom goes.
 * - A double-click on a clip fills the view with it.
 *
 * Every step reads the view as it is on screen and writes the new scale and scroll in the same frame (flushSync, then
 * scrollLeft), so steps never stack on stale numbers. Pointer input is gathered and applied once a frame. Animated
 * zooms run one spring at a time, and any new zoom or scroll takes over from wherever it is.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { animate } from "framer-motion";
import { clampPps, fitScale, MAX_PPS, viewAt, zoomAround, zoomAtTime, zoomBetween, type ZoomView } from "@scoutable/shared/lib/highlight-timeline";
import { springs } from "@/lib/motion";

/** One press of zoom in or out (buttons, keys). */
export const ZOOM_STEP = 1.5;
const SLIDER_MAX = 1000;

export interface TimelineZoom {
  /** Pixels per second now. */
  pps: number;
  /** Where the slider sits, 0 (fit) to 1000 (closest), in proportion. */
  slider: number;
  zoomIn: () => void;
  zoomOut: () => void;
  setSlider: (value: number) => void;
  fit: () => void;
  /** Seconds a to b filling the view, `a` a little in from the left (a double-clicked clip). */
  show: (a: number, b: number) => void;
}

export function useTimelineZoom({
  scrollRef,
  duration,
  pad,
  tail,
  reduced,
  playhead,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The video's length, seconds. */
  duration: number;
  /** Px before second 0 on the track. */
  pad: number;
  /** Px after the last second. */
  tail: number;
  reduced: boolean;
  /** The playhead, seconds into the video. */
  playhead: () => number;
}): TimelineZoom {
  const [pps, setPps] = useState(20);
  const live = useRef({ pps: 20, duration, reduced, playhead, zoomed: false });
  live.current.duration = duration;
  live.current.reduced = reduced;
  live.current.playhead = playhead;

  const api = useMemo(() => {
    let glide: { stop: () => void } | null = null;
    /** Where the running animated zoom will land, so a second press builds on it rather than on a frame of it. */
    let landing: ZoomView | null = null;
    let pending: { pps: number; x: number } | null = null;
    let frame = 0;

    const el = () => scrollRef.current;
    const fitPps = () => {
      const e = el();
      return e ? fitScale(live.current.duration, e.clientWidth, pad * 2 + tail) : live.current.pps;
    };
    const bounds = () => ({ pad, minPps: fitPps() });
    // WebKit rounds scrollLeft to whole pixels. The exact value written last is kept while the view still reads what
    // it read back then (nothing has scrolled since), so a pinch's many steps don't add up their roundings.
    let written: { exact: number; read: number } | null = null;
    const now = (): ZoomView => {
      const read = el()?.scrollLeft ?? 0;
      return { pps: live.current.pps, scrollLeft: written && written.read === read ? written.exact : read };
    };

    /** Scale and scroll together, drawn before the next step reads them. */
    const apply = (view: ZoomView) => {
      const e = el();
      if (!e) return;
      live.current.pps = view.pps;
      live.current.zoomed = view.pps > fitPps() * 1.001;
      flushSync(() => setPps(view.pps));
      e.scrollLeft = view.scrollLeft;
      // Clamped at an end (more than rounding apart): what's on screen is the truth.
      written = Math.abs(e.scrollLeft - view.scrollLeft) < 1 ? { exact: view.scrollLeft, read: e.scrollLeft } : null;
    };
    const stop = () => {
      glide?.stop();
      glide = null;
      landing = null;
    };

    /** An animated zoom that lands second `t` at `toX` px with `toPps`; at once with reduced motion. */
    const glideTo = (toPps: number, t: number, toX: number) => {
      const e = el();
      if (!e) return;
      const from = { pps: live.current.pps, x: pad + t * live.current.pps - e.scrollLeft };
      const to = { pps: toPps, x: toX };
      stop();
      if (live.current.reduced) {
        apply(viewAt(t, to.x, to.pps, pad));
        return;
      }
      landing = viewAt(t, to.x, to.pps, pad);
      const controls = animate(0, 1, {
        ...springs.standard,
        onUpdate: (k) => {
          const step = zoomBetween(from, to, k);
          apply(viewAt(t, step.x, step.pps, pad));
        },
        onComplete: () => {
          if (glide === controls) {
            glide = null;
            landing = null;
          }
        },
      });
      glide = controls;
    };

    /** A key or button press: around the playhead, built on where a running zoom will land. */
    const zoomBy = (factor: number) => {
      const e = el();
      if (!e) return;
      const base = landing ?? now();
      const t = live.current.playhead();
      const next = zoomAtTime(base, base.pps * factor, t, { width: e.clientWidth, ...bounds() });
      glideTo(next.pps, t, pad + t * next.pps - next.scrollLeft);
    };

    /** Pointer zoom toward `target` around `x` px: gathered and applied once a frame. */
    const pointer = (target: number, x: number) => {
      stop();
      pending = { pps: clampPps(target, fitPps()), x };
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const p = pending;
        pending = null;
        if (p) apply(zoomAround(now(), p.pps, p.x, bounds()));
      });
    };

    return {
      zoomIn: () => zoomBy(ZOOM_STEP),
      zoomOut: () => zoomBy(1 / ZOOM_STEP),
      fit: () => glideTo(fitPps(), 0, pad),
      show: (a: number, b: number) => {
        const e = el();
        if (!e) return;
        glideTo(clampPps((e.clientWidth - 160) / Math.max(1, b - a), fitPps()), a, 80);
      },
      setSlider: (value: number) => {
        const e = el();
        if (!e) return;
        stop();
        const min = fitPps();
        const target = min * Math.pow(MAX_PPS / min, value / SLIDER_MAX);
        apply(zoomAtTime(now(), target, live.current.playhead(), { width: e.clientWidth, ...bounds() }));
      },
      sliderOf: (value: number) => {
        const min = fitPps();
        if (min >= MAX_PPS) return 0;
        return Math.round(Math.min(1, Math.max(0, Math.log(value / min) / Math.log(MAX_PPS / min))) * SLIDER_MAX);
      },
      /** The pointer's input, attached once. */
      listen: () => {
        const e = el();
        if (!e) return () => {};
        let pinching = false;
        let pinchFrom = live.current.pps;
        const xIn = (clientX: number) => clientX - e.getBoundingClientRect().left;
        const onWheel = (ev: WheelEvent) => {
          if (!ev.ctrlKey && !ev.metaKey) {
            stop();
            // A mouse wheel (Windows, or a mouse on a Mac) scrolls the timeline sideways, as scroll-row.tsx does.
            if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) e.scrollLeft += ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
            return;
          }
          ev.preventDefault();
          // WebKit tells a pinch by gesture events; a wheel beside one would zoom twice.
          if (pinching) return;
          // A pinch sends small steps; a mouse wheel's notch is about 100 (or 3 lines): kept to about 1.3× a notch.
          const d = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
          const from = pending?.pps ?? live.current.pps;
          pointer(from * Math.exp(-Math.sign(d) * Math.min(Math.abs(d), 25) * 0.01), xIn(ev.clientX));
        };
        // WKWebView's pinch: its scale counts from the pinch's start, so the zoom it multiplies is the one at the start.
        const onStart = (ev: Event) => {
          ev.preventDefault();
          stop();
          pinching = true;
          pinchFrom = live.current.pps;
        };
        const onChange = (ev: Event) => {
          ev.preventDefault();
          const g = ev as Event & { scale: number; clientX?: number };
          pointer(pinchFrom * g.scale, g.clientX !== undefined ? xIn(g.clientX) : e.clientWidth / 2);
        };
        const onEnd = (ev: Event) => {
          ev.preventDefault();
          pinching = false;
        };
        e.addEventListener("wheel", onWheel, { passive: false });
        e.addEventListener("gesturestart", onStart);
        e.addEventListener("gesturechange", onChange);
        e.addEventListener("gestureend", onEnd);
        return () => {
          e.removeEventListener("wheel", onWheel);
          e.removeEventListener("gesturestart", onStart);
          e.removeEventListener("gesturechange", onChange);
          e.removeEventListener("gestureend", onEnd);
          stop();
          cancelAnimationFrame(frame);
          frame = 0;
        };
      },
      /** Fit again while the user hasn't zoomed, or when the video got shorter than the zoom allows. */
      refit: () => {
        const min = fitPps();
        if (live.current.zoomed && live.current.pps >= min) return;
        live.current.pps = min;
        live.current.zoomed = false;
        setPps(min);
      },
    };
  }, [scrollRef, pad, tail]);

  useEffect(() => api.listen(), [api]);

  useLayoutEffect(() => {
    const e = scrollRef.current;
    if (!e) return;
    api.refit();
    const observer = new ResizeObserver(() => api.refit());
    observer.observe(e);
    return () => observer.disconnect();
  }, [api, duration, scrollRef]);

  return {
    pps,
    slider: api.sliderOf(pps),
    zoomIn: api.zoomIn,
    zoomOut: api.zoomOut,
    setSlider: api.setSlider,
    fit: api.fit,
    show: api.show,
  };
}
