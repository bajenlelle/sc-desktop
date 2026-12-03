/**
 * A drawing as SVG and HTML, in the frame's pixels: the spotlight's dimming
 * with soft holes, the filled outlines of drawingParts, and the labels as
 * pills. The geometry is shared (clip-drawing.ts), so the export's
 * canvas paints the same thing. Inline SVG only: nothing canvas-backed may
 * sit over the editor's video.
 */
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  closedPath,
  DEFAULT_DRAWING_COLOR,
  DRAWING_COLORS,
  DRAWING_AT_REST,
  DRAWING_INK,
  drawingIntro,
  drawingMetrics,
  drawingOrder,
  drawingParts,
  drawingTurns,
  LABEL_BACKGROUND,
  LABEL_COLOR,
  LABEL_EM,
  labelFont,
  LAMP_LIGHT,
  LAMP_POOL_STOPS,
  LAMP_RIM,
  lampGeometry,
  partPath,
  plateParts,
  SPOTLIGHT_DIM,
  SPOTLIGHT_SOFT_FROM,
  spotlightEllipse,
  stepDraw,
  type DrawingClock,
  type DrawingShape,
} from "@scoutable/shared/lib/clip-drawing";

export type Frame = { width: number; height: number };
type Spotlight = Extract<DrawingShape, { kind: "spotlight" }>;

/** A drawing whose shapes come one by one: the seconds between them, and whether each is there at once (reduced motion). */
export type Steps = { step: number; still: boolean };

/** The shape whose turn is `i` (drawingOrder) in a stepped drawing, coming at its time. */
function stepIn(i: number, { step, still }: Steps) {
  return {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    transition: { duration: still ? 0.01 : stepDraw(step), delay: i * step, ease: "easeOut" as const },
  };
}

/** Each shape fades in after the one before it, in the order it was drawn. */
function fadeIn(i: number, animate: boolean, steps: Steps | null = null) {
  if (steps) return stepIn(i, steps);
  return animate
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.2, delay: i * 0.08 } }
    : { initial: false as const, animate: { opacity: 1 } };
}

/**
 * The zones, rings, walls and arrows: drawn out when the layer appears
 * (`animate`), the rings turning for as long as it shows (`turning`). All
 * rings share one clock, so they turn together. Nothing runs once nothing moves.
 */
function Parts({
  shapes,
  frame,
  animate,
  turning,
  steps,
}: {
  shapes: DrawingShape[];
  frame: Frame;
  animate: boolean;
  turning: boolean;
  steps: Steps | null;
}) {
  const runs = animate || !!steps;
  const [clock, setClock] = useState<DrawingClock>(runs ? { turn: 0, since: 0 } : DRAWING_AT_REST);
  const intro = runs ? drawingIntro(shapes, steps?.step) : 0;
  const turns = turning && drawingTurns(shapes);
  const startRef = useRef<number | null>(null);
  useEffect(() => {
    if (!turns && intro === 0) return;
    let raf = requestAnimationFrame(function tick(now) {
      startRef.current ??= now;
      const since = runs ? (now - startRef.current) / 1000 : Infinity;
      setClock({ turn: turns ? now / 1000 : 0, since });
      if (turns || since < intro) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [runs, intro, turns]);
  return (
    <>
      {drawingParts(shapes, frame, runs ? { ...clock, ...steps } : { ...clock, since: Infinity }).map((part, k) => (
        <path key={k} d={partPath(part)} fill={part.fill} fillOpacity={part.opacity} />
      ))}
    </>
  );
}

/** A lamp comes on just after the frame has dimmed. */
function lightUp(i: number, animate: boolean, steps: Steps | null) {
  if (steps) return stepIn(i, steps);
  return animate
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.35, delay: 0.15 + i * 0.08 } }
    : { initial: false as const, animate: { opacity: 1 } };
}

/** A lamp's light over the footage: the beam, its pool on the floor and the pool's near edge. The dimming around it is the mask's. */
function LampLight({ s, frame, id }: { s: Spotlight; frame: Frame; id: string }) {
  const { pool, layers, rim } = lampGeometry(s, frame);
  return (
    <>
      <defs>
        <linearGradient id={`${id}-beam`} gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={0} y2={pool.cy}>
          <stop offset="0" stopColor="#fff" stopOpacity={LAMP_LIGHT.top} />
          <stop offset="1" stopColor="#fff" stopOpacity={LAMP_LIGHT.floor} />
        </linearGradient>
        <radialGradient id={`${id}-pool`} cx="50%" cy="50%" r="50%">
          {LAMP_POOL_STOPS.map(([offset, opacity]) => (
            <stop key={offset} offset={offset} stopColor="#fff" stopOpacity={opacity} />
          ))}
        </radialGradient>
        <mask id={`${id}-shape`} maskUnits="userSpaceOnUse" x={0} y={0} width={frame.width} height={frame.height}>
          {layers.map((l, k) => (
            <path key={k} d={closedPath(l.points)} fill="#fff" fillOpacity={l.cover} />
          ))}
        </mask>
      </defs>
      <rect width={frame.width} height={frame.height} fill={`url(#${id}-beam)`} mask={`url(#${id}-shape)`} />
      <ellipse cx={pool.cx} cy={pool.cy} rx={pool.rx} ry={pool.ry} fill={`url(#${id}-pool)`} />
      <path d={rim.map(closedPath).join(" ")} fill={LAMP_RIM} fillRule="evenodd" />
    </>
  );
}

/**
 * The spotlights' dimming, the lamps' light, and everything drawn over them but the labels. Each spotlight is its own mask,
 * nested, so overlapping holes stay holes.
 */
export function DrawingShapes({
  shapes,
  frame,
  animate,
  turning,
  steps = null,
  idPrefix,
}: {
  shapes: DrawingShape[];
  frame: Frame;
  animate: boolean;
  /** Rings turn (not under reduced motion). */
  turning: boolean;
  steps?: Steps | null;
  /** Unique per layer on the page: mask ids are document-wide. */
  idPrefix: string;
}) {
  const order = drawingOrder(shapes);
  const spots = shapes.flatMap((s, i) => (s.kind === "spotlight" && s.look !== "ring" ? [{ s, i: order[i] }] : []));
  const prefix = idPrefix.replace(/[^a-zA-Z0-9_-]/g, "");
  let dim: React.ReactNode = <rect width={frame.width} height={frame.height} fill={SPOTLIGHT_DIM} />;
  spots.forEach((_, k) => {
    dim = <g mask={`url(#${prefix}-m${k})`}>{dim}</g>;
  });
  return (
    <svg
      width={frame.width}
      height={frame.height}
      viewBox={`0 0 ${frame.width} ${frame.height}`}
      className="absolute inset-0 overflow-visible"
      aria-hidden
    >
      {spots.length > 0 && (
        <>
          <defs>
            <radialGradient id={`${prefix}-soft`} cx="50%" cy="50%" r="50%">
              <stop offset={SPOTLIGHT_SOFT_FROM} stopColor="#000" />
              <stop offset="1" stopColor="#fff" />
            </radialGradient>
            {spots.map(({ s, i }, k) => {
              const e = spotlightEllipse(s, frame);
              return (
                <mask key={s.id} id={`${prefix}-m${k}`} maskUnits="userSpaceOnUse" x={0} y={0} width={frame.width} height={frame.height}>
                  <rect width={frame.width} height={frame.height} fill="#fff" />
                  {/* The first comes with the dimming; a later one opens in it when its turn comes. */}
                  <motion.g {...fadeIn(i, false, k > 0 ? steps : null)}>
                    {s.look === "lamp" ? (
                      lampGeometry(s, frame).layers.map((l, j) => <path key={j} d={closedPath(l.points)} fill="#000" fillOpacity={l.cover} />)
                    ) : (
                      <ellipse cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} fill={`url(#${prefix}-soft)`} />
                    )}
                  </motion.g>
                </mask>
              );
            })}
          </defs>
          <motion.g {...fadeIn(spots[0].i, animate, steps)}>{dim}</motion.g>
          {/* Inside the frame only: a lamp at its edge doesn't light the stage around it. */}
          <svg width={frame.width} height={frame.height} overflow="hidden">
            {spots.map(({ s, i }, k) =>
              s.look === "lamp" ? (
                <motion.g key={s.id} {...lightUp(i, animate, steps)}>
                  <LampLight s={s} frame={frame} id={`${prefix}-l${k}`} />
                </motion.g>
              ) : null,
            )}
          </svg>
        </>
      )}
      <Parts shapes={shapes} frame={frame} animate={animate} turning={turning} steps={steps} />
    </svg>
  );
}

/** What a label says; on a name plate the number stands on its colour, then the name. The pill around it has no padding of its own. */
function LabelText({ s }: { s: Extract<DrawingShape, { kind: "text" }> }) {
  const plate = plateParts(s);
  const color = s.color ?? DEFAULT_DRAWING_COLOR;
  const padding = `${LABEL_EM.padY}em ${LABEL_EM.padX}em`;
  return (
    <>
      {plate && <span style={{ padding, background: DRAWING_COLORS[color], color: DRAWING_INK[color] }}>{plate.number}</span>}
      <span style={{ padding }}>{plate ? plate.name : s.text}</span>
    </>
  );
}

/** The labels: pills like the note's, centred on their points. The editor outlines the selected one. */
export function DrawingLabels({
  shapes,
  frame,
  animate,
  steps = null,
  selectedId = null,
  handle,
}: {
  shapes: DrawingShape[];
  frame: Frame;
  animate: boolean;
  steps?: Steps | null;
  selectedId?: string | null;
  /** The editor's resize handle, on the selected label's corner. */
  handle?: React.ReactNode;
}) {
  const m = drawingMetrics(frame);
  const order = drawingOrder(shapes);
  return (
    <>
      {shapes.map((s, i) =>
        s.kind === "text" ? (
          <div
            key={s.id}
            className="absolute"
            style={{ left: s.at.x * frame.width, top: s.at.y * frame.height, transform: "translate(-50%, -50%)" }}
          >
            <motion.div
              {...fadeIn(order[i], animate, steps)}
              className="flex overflow-hidden font-bold whitespace-pre"
              style={{
                fontSize: labelFont(s, m),
                lineHeight: LABEL_EM.lineHeight,
                borderRadius: `${LABEL_EM.radius}em`,
                background: LABEL_BACKGROUND,
                color: LABEL_COLOR,
                boxShadow: `inset 0 0 0 ${Math.max(1, m.stroke / 2)}px ${DRAWING_COLORS[s.color ?? DEFAULT_DRAWING_COLOR]}`,
                fontFamily: '"Scoutable Card", system-ui, sans-serif',
                ...(s.id === selectedId ? { outline: "1.5px dashed #fff", outlineOffset: 3 } : {}),
              }}
            >
              <LabelText s={s} />
            </motion.div>
            {s.id === selectedId && handle}
          </div>
        ) : null,
      )}
    </>
  );
}
