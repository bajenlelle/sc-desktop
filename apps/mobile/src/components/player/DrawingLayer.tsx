/**
 * The coach's drawing on the footage while its frame is held, as the web
 * and the desktop draw it and the export burns it in: the spotlights'
 * dimming with soft holes (each its own mask, nested, so overlapping holes
 * stay holes), the filled outlines of drawingParts, the labels as pills. Fitted to
 * the 16:9 frame inside the stage like ClipCaption; the geometry is shared
 * (clip-drawing.ts). Fades in as a whole, or one shape at a time (`step`).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import Animated, { FadeIn, ReduceMotion, useReducedMotion } from "react-native-reanimated";
import Svg, { Defs, Ellipse, G, LinearGradient, Mask, Path, RadialGradient, Rect, Stop } from "react-native-svg";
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
  steppedIn,
  type DrawingClock,
  type DrawingShape,
} from "@scoutable/shared/lib/clip-drawing";
import { Text } from "@/components/ui/Text";

const fadeIn = FadeIn.duration(200).reduceMotion(ReduceMotion.Never);
const RATIO = 16 / 9;
type Frame = { width: number; height: number };
type Spotlight = Extract<DrawingShape, { kind: "spotlight" }>;

/** The largest 16:9 box that fits the stage: where the contained footage sits. */
function frameBox(stage: Frame): Frame {
  const width = Math.min(stage.width, stage.height * RATIO);
  return { width, height: width / RATIO };
}

/** A lamp's light over the footage: the beam, its pool on the floor and the pool's near edge. The dimming around it is the mask's. */
function LampLight({ s, frame, id }: { s: Spotlight; frame: Frame; id: string }) {
  const { pool, layers, rim } = lampGeometry(s, frame);
  return (
    <G>
      <Defs>
        <LinearGradient id={`${id}-beam`} gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={0} y2={pool.cy}>
          <Stop offset={0} stopColor="#fff" stopOpacity={LAMP_LIGHT.top} />
          <Stop offset={1} stopColor="#fff" stopOpacity={LAMP_LIGHT.floor} />
        </LinearGradient>
        <RadialGradient id={`${id}-pool`} cx="50%" cy="50%" r="50%">
          {LAMP_POOL_STOPS.map(([offset, opacity]) => (
            <Stop key={offset} offset={offset} stopColor="#fff" stopOpacity={opacity} />
          ))}
        </RadialGradient>
        <Mask id={`${id}-shape`} maskUnits="userSpaceOnUse" x={0} y={0} width={frame.width} height={frame.height}>
          {layers.map((l, k) => (
            <Path key={k} d={closedPath(l.points)} fill="#fff" fillOpacity={l.cover} />
          ))}
        </Mask>
      </Defs>
      <Rect x={0} y={0} width={frame.width} height={frame.height} fill={`url(#${id}-beam)`} mask={`url(#${id}-shape)`} />
      <Ellipse cx={pool.cx} cy={pool.cy} rx={pool.rx} ry={pool.ry} fill={`url(#${id}-pool)`} />
      <Path d={rim.map(closedPath).join(" ")} fill={LAMP_RIM} fillRule="evenodd" />
    </G>
  );
}

/**
 * The zones, rings, walls and arrows: drawn out when the layer appears, the
 * rings turning for as long as it shows, at about 30 frames a second (the
 * phone redraws its paths each time). Nothing runs once nothing moves.
 */
function Parts({ shapes, frame, step }: { shapes: DrawingShape[]; frame: Frame; step?: number }) {
  const reduced = useReducedMotion();
  const [clock, setClock] = useState<DrawingClock>(reduced && step === undefined ? DRAWING_AT_REST : { turn: 0, since: 0 });
  const intro = drawingIntro(shapes, step);
  const turns = !reduced && drawingTurns(shapes);
  // Reduced motion keeps the order of a stepped drawing, and nothing else that moves.
  const rests = reduced && step === undefined;
  const startRef = useRef<number | null>(null);
  useEffect(() => {
    if (rests || (!turns && intro === 0)) return;
    let last = 0;
    let raf = requestAnimationFrame(function tick(now) {
      startRef.current ??= now;
      const since = (now - startRef.current) / 1000;
      const done = !turns && since >= intro;
      if (done || now - last >= 30) {
        last = now;
        setClock({ turn: turns ? now / 1000 : 0, since });
      }
      if (!done) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [rests, intro, turns]);
  return (
    <G>
      {drawingParts(shapes, frame, rests ? DRAWING_AT_REST : { ...clock, step, still: reduced }).map((part, k) => (
        <Path key={k} d={partPath(part)} fill={part.fill} fillOpacity={part.opacity ?? 1} />
      ))}
    </G>
  );
}

/**
 * How far each spotlight and label of a stepped drawing has come, in tenths
 * and 20 times a second: the phone redraws its masks for each change, and
 * for none once all have come.
 */
function useStepped(shapes: DrawingShape[], step: number | undefined): (i: number) => number {
  const reduced = useReducedMotion();
  const [since, setSince] = useState(0);
  const order = useMemo(() => drawingOrder(shapes), [shapes]);
  useEffect(() => {
    if (step === undefined) return;
    const start = Date.now();
    const end = drawingIntro(shapes, step);
    let shown = "";
    const timer = setInterval(() => {
      const now = (Date.now() - start) / 1000;
      const next = order.map((i) => Math.round(10 * steppedIn(i, { turn: 0, since: now, step, still: reduced }))).join();
      if (next !== shown) setSince(now);
      shown = next;
      if (now >= end) clearInterval(timer);
    }, 50);
    return () => clearInterval(timer);
  }, [shapes, order, step, reduced]);
  return (i) => Math.round(10 * steppedIn(order[i], { turn: 0, since, step, still: reduced })) / 10;
}

function Shapes({ shapes, frame, step, come }: { shapes: DrawingShape[]; frame: Frame; step?: number; come: (i: number) => number }) {
  const spots = shapes.filter((s): s is Spotlight => s.kind === "spotlight" && s.look !== "ring");
  const spotCome = (s: Spotlight) => come(shapes.indexOf(s));
  let dim: ReactNode = <Rect x={0} y={0} width={frame.width} height={frame.height} fill={SPOTLIGHT_DIM} />;
  spots.forEach((_, k) => {
    dim = <G mask={`url(#m${k})`}>{dim}</G>;
  });
  return (
    <Svg width={frame.width} height={frame.height} style={StyleSheet.absoluteFill}>
      {spots.length > 0 && (
        <Defs>
          <RadialGradient id="soft" cx="50%" cy="50%" r="50%">
            <Stop offset={SPOTLIGHT_SOFT_FROM} stopColor="#000" />
            <Stop offset={1} stopColor="#fff" />
          </RadialGradient>
          {spots.map((s, k) => {
            const e = spotlightEllipse(s, frame);
            return (
              <Mask key={s.id} id={`m${k}`} maskUnits="userSpaceOnUse" x={0} y={0} width={frame.width} height={frame.height}>
                <Rect x={0} y={0} width={frame.width} height={frame.height} fill="#fff" />
                {/* The first comes with the dimming; a later one opens in it when its turn comes. */}
                <G opacity={k === 0 ? 1 : spotCome(s)}>
                  {s.look === "lamp" ? (
                    lampGeometry(s, frame).layers.map((l, j) => <Path key={j} d={closedPath(l.points)} fill="#000" fillOpacity={l.cover} />)
                  ) : (
                    <Ellipse cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} fill="url(#soft)" />
                  )}
                </G>
              </Mask>
            );
          })}
        </Defs>
      )}
      {spots.length > 0 && <G opacity={spotCome(spots[0])}>{dim}</G>}
      {spots.map((s, k) => (s.look === "lamp" ? (
        <G key={s.id} opacity={spotCome(s)}>
          <LampLight s={s} frame={frame} id={`l${k}`} />
        </G>
      ) : null))}
      <Parts shapes={shapes} frame={frame} step={step} />
    </Svg>
  );
}

/** What a label says; on a name plate the number stands on its colour, then the name. */
function LabelText({ s, font }: { s: Extract<DrawingShape, { kind: "text" }>; font: number }) {
  const plate = plateParts(s);
  const color = s.color ?? DEFAULT_DRAWING_COLOR;
  const padding = { paddingHorizontal: LABEL_EM.padX * font, paddingVertical: LABEL_EM.padY * font };
  const line = { fontSize: font, lineHeight: LABEL_EM.lineHeight * font };
  return (
    <>
      {plate && (
        <View style={{ ...padding, backgroundColor: DRAWING_COLORS[color] }}>
          <Text className="font-bold" numberOfLines={1} style={{ ...line, color: DRAWING_INK[color] }}>
            {plate.number}
          </Text>
        </View>
      )}
      <View style={padding}>
        <Text className="font-bold" numberOfLines={1} style={{ ...line, color: LABEL_COLOR }}>
          {plate ? plate.name : s.text}
        </Text>
      </View>
    </>
  );
}

/** Each label centred on its point: a frame-sized box around the point centres the pill without measuring it. */
function Labels({ shapes, frame, come }: { shapes: DrawingShape[]; frame: Frame; come: (i: number) => number }) {
  const m = drawingMetrics(frame);
  return (
    <>
      {shapes.map((s, i) =>
        s.kind === "text" ? (
          <View
            key={s.id}
            pointerEvents="none"
            style={{
              position: "absolute",
              opacity: come(i),
              left: s.at.x * frame.width - frame.width / 2,
              top: s.at.y * frame.height - frame.height / 2,
              width: frame.width,
              height: frame.height,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                overflow: "hidden",
                backgroundColor: LABEL_BACKGROUND,
                borderRadius: LABEL_EM.radius * labelFont(s, m),
                borderWidth: Math.max(1, m.stroke / 2),
                borderColor: DRAWING_COLORS[s.color ?? DEFAULT_DRAWING_COLOR],
              }}
            >
              <LabelText s={s} font={labelFont(s, m)} />
            </View>
          </View>
        ) : null,
      )}
    </>
  );
}

function Drawing({ shapes, frame, step }: { shapes: DrawingShape[]; frame: Frame; step?: number }) {
  const come = useStepped(shapes, step);
  return (
    <>
      <Shapes shapes={shapes} frame={frame} step={step} come={come} />
      <Labels shapes={shapes} frame={frame} come={come} />
    </>
  );
}

/** `step`: seconds between the shapes when they come one by one (drawingStep). */
export function DrawingLayer({ shapes, step }: { shapes: DrawingShape[]; step?: number }) {
  const [stage, setStage] = useState<Frame | null>(null);
  const frame = stage ? frameBox(stage) : null;
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(e: LayoutChangeEvent) => setStage({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
    >
      {stage && frame && shapes.length > 0 && (
        <Animated.View
          entering={fadeIn}
          style={{
            position: "absolute",
            width: frame.width,
            height: frame.height,
            left: (stage.width - frame.width) / 2,
            top: (stage.height - frame.height) / 2,
          }}
        >
          <Drawing shapes={shapes} frame={frame} step={step} />
        </Animated.View>
      )}
    </View>
  );
}
