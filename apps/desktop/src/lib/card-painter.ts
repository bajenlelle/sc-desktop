/**
 * Draws playlist cards (text and stats) on a canvas. The editor's stage and
 * the export use the same pixels: the layout is shared (card-layout.ts) and
 * the font is the bundled Roboto, so a card looks the same on every machine
 * and in every exported video.
 */
import robotoRegularUrl from "@/assets/fonts/Roboto-Regular.ttf?url";
import robotoBoldUrl from "@/assets/fonts/Roboto-Bold.ttf?url";
import {
  CARD_BACKGROUND,
  CARD_SIZE,
  layoutStatsCard,
  layoutTextCard,
  type CardAspect,
  type CardFontWeight,
  type MeasureText,
} from "@scoutable/shared/lib/card-layout";
import {
  DEFAULT_DRAWING_COLOR,
  DRAWING_COLORS,
  DRAWING_AT_REST,
  drawingIntro,
  drawingMetrics,
  drawingOrder,
  drawingParts,
  drawingTurnCount,
  drawingTurns,
  labelFont,
  LAMP_LIGHT,
  LAMP_POOL_STOPS,
  LAMP_RIM,
  lampGeometry,
  mapPoints,
  plateParts,
  RING_LOOP,
  DRAWING_INK,
  LABEL_BACKGROUND,
  LABEL_COLOR,
  LABEL_EM,
  SPOTLIGHT_DIM,
  SPOTLIGHT_SOFT_FROM,
  spotlightEllipse,
  stepDraw,
  steppedIn,
  toCropFrame,
  type DrawingClock,
  type DrawingMetrics,
  type DrawingPart,
  type DrawingPoint,
  type DrawingShape,
} from "@scoutable/shared/lib/clip-drawing";
import {
  CAPTION_BACKGROUND,
  CAPTION_COLOR,
  CAPTION_WEIGHT,
  captionBaseline,
  captionLayout,
  wrapCaption,
} from "@scoutable/shared/lib/clip-caption";
import { cardContent } from "@scoutable/shared/lib/stats-card";
import type { PlaylistTextCard } from "@/types/match";

/** What a card is drawn from: its text, or its stats spec when it has one. */
export type CardSource = Pick<PlaylistTextCard, "text" | "card">;

/** The bundled Roboto, as every painter draws it (loadCardFonts). */
export const FAMILY = "Scoutable Card";

let fontsLoading: Promise<void> | null = null;

/** Loads the card font once; every paint waits for it. */
export function loadCardFonts(): Promise<void> {
  fontsLoading ??= Promise.all(
    [
      new FontFace(FAMILY, `url(${robotoRegularUrl})`, { weight: "400" }),
      new FontFace(FAMILY, `url(${robotoBoldUrl})`, { weight: "700" }),
    ].map(async (face) => {
      await face.load();
      document.fonts.add(face);
    }),
  )
    .then(() => undefined)
    .catch((e: unknown) => {
      fontsLoading = null; // let the next paint try again
      throw e;
    });
  return fontsLoading;
}

function font(px: number, weight: CardFontWeight): string {
  return `${weight === "bold" ? 700 : 400} ${px}px "${FAMILY}"`;
}

/** Paints a card at its export size. Call after loadCardFonts resolves. */
export function paintCard(source: CardSource, aspect: CardAspect, canvas = document.createElement("canvas")): HTMLCanvasElement {
  const { width, height } = CARD_SIZE[aspect];
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't draw the card");
  ctx.fillStyle = CARD_BACKGROUND;
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  const measure: MeasureText = (text, px, weight) => {
    ctx.font = font(px, weight);
    return ctx.measureText(text).width;
  };
  const runs = source.card
    ? layoutStatsCard(cardContent(source.card), aspect, measure)
    : layoutTextCard(source.text, aspect, measure);
  for (const run of runs) {
    ctx.font = font(run.px, run.weight);
    ctx.fillStyle = run.color;
    ctx.fillText(run.text, run.x, run.y);
  }
  return canvas;
}

/** A rounded rectangle path drawn with arcs: WebKit 15.4 (macOS 12.3) has no roundRect. */
function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Paints a clip's note pill on a transparent frame at the export size, as
 * the players draw it over the footage (clip-caption.ts holds the geometry).
 * Call after loadCardFonts resolves.
 */
export function paintClipCaption(text: string, aspect: CardAspect, canvas = document.createElement("canvas")): HTMLCanvasElement {
  const { width, height } = CARD_SIZE[aspect];
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't draw the note");
  ctx.clearRect(0, 0, width, height);
  const l = captionLayout(aspect);
  // The font before measuring, or the lines wrap in the fallback font and draw in Roboto.
  ctx.font = font(l.fontSize, CAPTION_WEIGHT);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const lines = wrapCaption(text, (s) => ctx.measureText(s).width, l.textWidth, l.maxLines);
  if (lines.length === 0) return canvas;
  const textWidth = Math.ceil(Math.max(...lines.map((s) => ctx.measureText(s).width)));
  roundedRect(ctx, l.left, l.top, textWidth + 2 * l.padX, lines.length * l.lineHeight + 2 * l.padY, l.radius);
  ctx.fillStyle = CAPTION_BACKGROUND;
  ctx.fill();
  ctx.fillStyle = CAPTION_COLOR;
  lines.forEach((line, i) => ctx.fillText(line, l.left + l.padX, l.top + l.padY + captionBaseline(i, l)));
  return canvas;
}

function tracePath(ctx: CanvasRenderingContext2D, pts: DrawingPoint[]): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
}

/** A drawing's filled outlines (drawingParts), as the players' SVG fills them. */
function paintParts(ctx: CanvasRenderingContext2D, parts: DrawingPart[]): void {
  ctx.save();
  for (const part of parts) {
    ctx.globalAlpha = part.opacity ?? 1;
    ctx.fillStyle = part.fill;
    ctx.beginPath();
    for (const outline of part.outlines) {
      outline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
    }
    ctx.fill();
  }
  ctx.restore();
}

/** A lamp's light as the players' SVG draws it (LampLight in drawing-svg.tsx). */
function paintLampLight(
  ctx: CanvasRenderingContext2D,
  s: Extract<DrawingShape, { kind: "spotlight" }>,
  frame: { width: number; height: number },
): void {
  const { pool, layers, rim } = lampGeometry(s, frame);
  // The beam's shape first, then its light within the shape: light this faint, laid on in layers, would band.
  const shape = document.createElement("canvas");
  shape.width = frame.width;
  shape.height = frame.height;
  const sctx = shape.getContext("2d");
  if (!sctx) throw new Error("Couldn't draw the lamp");
  for (const l of layers) {
    sctx.fillStyle = `rgba(255,255,255,${l.cover})`;
    tracePath(sctx, l.points);
    sctx.fill();
  }
  const beam = sctx.createLinearGradient(0, 0, 0, pool.cy);
  beam.addColorStop(0, `rgba(255,255,255,${LAMP_LIGHT.top})`);
  beam.addColorStop(1, `rgba(255,255,255,${LAMP_LIGHT.floor})`);
  sctx.globalCompositeOperation = "source-in";
  sctx.fillStyle = beam;
  sctx.fillRect(0, 0, frame.width, frame.height);
  ctx.drawImage(shape, 0, 0);
  ctx.save();
  ctx.translate(pool.cx, pool.cy);
  ctx.scale(1, pool.ry / pool.rx);
  const floor = ctx.createRadialGradient(0, 0, 0, 0, 0, pool.rx);
  for (const [offset, opacity] of LAMP_POOL_STOPS) floor.addColorStop(offset, `rgba(255,255,255,${opacity})`);
  ctx.fillStyle = floor;
  ctx.beginPath();
  ctx.arc(0, 0, pool.rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  for (const outline of rim) {
    outline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
  }
  ctx.fillStyle = LAMP_RIM;
  ctx.fill("evenodd");
}

/** A label as the players draw it: the note's pill, small, with an edge in its colour; a name plate's number stands on that colour. */
function paintLabel(
  ctx: CanvasRenderingContext2D,
  s: Extract<DrawingShape, { kind: "text" }>,
  frame: { width: number; height: number },
  m: DrawingMetrics,
): void {
  const px = labelFont(s, m);
  ctx.font = font(px, "bold");
  const padX = LABEL_EM.padX * px;
  const padY = LABEL_EM.padY * px;
  const lineHeight = LABEL_EM.lineHeight * px;
  const plate = plateParts(s);
  const color = s.color ?? DEFAULT_DRAWING_COLOR;
  const numberW = plate ? ctx.measureText(plate.number).width + 2 * padX : 0;
  const nameW = ctx.measureText(plate ? plate.name : s.text).width + 2 * padX;
  const w = numberW + nameW;
  const h = lineHeight + 2 * padY;
  const cx = s.at.x * frame.width;
  const cy = s.at.y * frame.height;
  const radius = LABEL_EM.radius * px;
  roundedRect(ctx, cx - w / 2, cy - h / 2, w, h, radius);
  ctx.fillStyle = LABEL_BACKGROUND;
  ctx.fill();
  const edge = Math.max(1, m.stroke / 2);
  roundedRect(ctx, cx - w / 2 + edge / 2, cy - h / 2 + edge / 2, w - edge, h - edge, radius - edge / 2);
  ctx.lineWidth = edge;
  ctx.strokeStyle = DRAWING_COLORS[color];
  ctx.setLineDash([]);
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  // Caps centred in the line, as card-layout places text (cap height 0.72 em).
  const baseline = cy + 0.36 * px;
  if (plate) {
    ctx.save();
    roundedRect(ctx, cx - w / 2, cy - h / 2, w, h, radius);
    ctx.clip();
    ctx.fillStyle = DRAWING_COLORS[color];
    ctx.fillRect(cx - w / 2, cy - h / 2, numberW, h);
    ctx.restore();
    ctx.fillStyle = DRAWING_INK[color];
    ctx.fillText(plate.number, cx - w / 2 + numberW / 2, baseline);
  }
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText(plate ? plate.name : s.text, cx + numberW / 2, baseline);
}

/**
 * Paints a drawing's shapes on a transparent frame at the export size, as
 * the players draw them over the footage (clip-drawing.ts holds the
 * geometry). For 9:16 the 16:9 points go into the crop window centred at
 * `cropCx`. Call after loadCardFonts resolves.
 */
export function paintClipDrawing(
  shapes: DrawingShape[],
  aspect: CardAspect,
  cropCx?: number,
  canvas = document.createElement("canvas"),
  clock: DrawingClock = DRAWING_AT_REST,
  zoom?: DrawingZoom,
): HTMLCanvasElement {
  const frame = CARD_SIZE[aspect];
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't draw the drawing");
  ctx.clearRect(0, 0, frame.width, frame.height);
  const place = (p: DrawingPoint) => (cropCx === undefined ? p : toCropFrame(p, cropCx));
  const placed = shapes.map((s) => mapPoints(s, place));
  const m = drawingMetrics(frame);
  // A highlight zoomed in where the frame is held: the drawing enlarged around the same point as the picture
  // (highlight-zoom.ts), as the preview's transform enlarges both together. The dimming still covers the whole frame.
  const zoomed = () => {
    if (zoom && zoom.z !== 1) ctx.setTransform(zoom.z, 0, 0, zoom.z, -zoom.ox * frame.width, -zoom.oy * frame.height);
  };

  // The dimming, then each spotlight's soft hole cut out of it: overlapping holes stay holes.
  const spots = placed.filter((s): s is Extract<DrawingShape, { kind: "spotlight" }> => s.kind === "spotlight" && s.look !== "ring");
  // In a stepped drawing each shape has come this far.
  const order = drawingOrder(placed);
  const come = (s: DrawingShape) => steppedIn(order[placed.indexOf(s)], clock);
  if (spots.length > 0) {
    ctx.globalAlpha = come(spots[0]);
    ctx.fillStyle = SPOTLIGHT_DIM;
    ctx.fillRect(0, 0, frame.width, frame.height);
    ctx.globalCompositeOperation = "destination-out";
    zoomed();
    for (const s of spots) {
      // The first comes with the dimming; a later one opens in it.
      ctx.globalAlpha = s === spots[0] ? 1 : come(s);
      if (s.look === "lamp") {
        for (const l of lampGeometry(s, frame).layers) {
          ctx.fillStyle = `rgba(0,0,0,${l.cover})`;
          tracePath(ctx, l.points);
          ctx.fill();
        }
        continue;
      }
      const e = spotlightEllipse(s, frame);
      ctx.save();
      ctx.translate(e.cx, e.cy);
      ctx.scale(e.rx / e.ry, 1);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, e.ry);
      g.addColorStop(0, "rgba(0,0,0,1)");
      g.addColorStop(SPOTLIGHT_SOFT_FROM, "rgba(0,0,0,1)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, e.ry, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalCompositeOperation = "source-over";
    for (const s of spots) {
      ctx.globalAlpha = come(s);
      if (s.look === "lamp") paintLampLight(ctx, s, frame);
    }
    ctx.globalAlpha = 1;
  }
  zoomed();
  paintParts(ctx, drawingParts(placed, frame, clock));
  for (const s of placed) {
    if (s.kind !== "text") continue;
    ctx.globalAlpha = come(s);
    paintLabel(ctx, s, frame, m);
  }
  ctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't draw the image"))), "image/png"),
  );
}

async function paintToBlob(source: CardSource, aspect: CardAspect): Promise<Blob> {
  await loadCardFonts();
  return canvasToBlob(paintCard(source, aspect));
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The card as a PNG for the exporter (base64, the export's own size). */
export async function cardPngBase64(source: CardSource, aspect: CardAspect): Promise<string> {
  return blobToBase64(await paintToBlob(source, aspect));
}

/** The note pill as a PNG for the exporter (base64, the export's own size, transparent elsewhere). */
export async function clipCaptionPngBase64(text: string, aspect: CardAspect): Promise<string> {
  await loadCardFonts();
  return blobToBase64(await canvasToBlob(paintClipCaption(text, aspect)));
}

/** A zoom where a drawing's frame is held: how much larger, and the visible part's top-left as a fraction of the frame. */
export interface DrawingZoom {
  z: number;
  ox: number;
  oy: number;
}

/** A drawing as a PNG for the exporter (base64, the export's own size, transparent elsewhere). */
export async function clipDrawingPngBase64(shapes: DrawingShape[], aspect: CardAspect, cropCx?: number, zoom?: DrawingZoom): Promise<string> {
  await loadCardFonts();
  return blobToBase64(await canvasToBlob(paintClipDrawing(shapes, aspect, cropCx, undefined, undefined, zoom)));
}

/** Frames a second of a turning drawing in the export; the exporter's input rate (lib.rs OVERLAY_LOOP_FPS) is the same. */
const DRAWING_LOOP_FPS = 25;

/** One stretch of a drawing's time on screen, from `from` seconds in until the next: a still, or frames that repeat. */
export interface DrawingPhase {
  from: number;
  png: string;
  frames?: string[];
}

/**
 * A drawing over its hold for the exporter, as PNGs like
 * clipDrawingPngBase64's: each movement (everything drawn out at once, or
 * with `step` each shape at its time), then what it goes on with until the
 * next: its rings' loop, or a still.
 */
export async function clipDrawingPhases(
  shapes: DrawingShape[],
  aspect: CardAspect,
  cropCx: number | undefined,
  hold: number,
  step?: number,
  zoom?: DrawingZoom,
): Promise<DrawingPhase[]> {
  await loadCardFonts();
  const canvas = document.createElement("canvas");
  const turns = drawingTurns(shapes);
  const order = drawingOrder(shapes);
  // toDataURL, not toBlob: Chromium (the Windows app) puts toBlob off until the page is idle, up to a second a frame.
  const paint = async (at: number, since = at) => {
    const url = paintClipDrawing(shapes, aspect, cropCx, canvas, { turn: turns ? at : 0, since, step }, zoom).toDataURL("image/png");
    await new Promise((resolve) => setTimeout(resolve, 0));
    return url.slice(url.indexOf(",") + 1);
  };
  const frame = (n: number) => n / DRAWING_LOOP_FPS;
  const phases: DrawingPhase[] = [];
  const moves = step === undefined ? (drawingIntro(shapes) > 0 ? 1 : 0) : drawingTurnCount(shapes);
  if (moves === 0) return [{ from: 0, png: await paint(0, Infinity) }];
  for (let k = 0; k < moves; k++) {
    const from = k * (step ?? 0);
    const next = k + 1 < moves ? from + step! : hold;
    const count = Math.ceil((step === undefined ? drawingIntro(shapes) : stepDraw(step)) * DRAWING_LOOP_FPS);
    const moving: string[] = [];
    // One frame more than it shows, for a rate that doesn't divide evenly.
    for (let i = 0; i <= count; i++) moving.push(await paint(from + frame(i)));
    phases.push({ from, png: moving[moving.length - 1], frames: moving });
    const rest = from + frame(count);
    if (rest >= next) continue;
    if (!drawingTurns(step === undefined ? shapes : shapes.filter((_, i) => order[i] <= k))) {
      phases.push({ from: rest, png: moving[moving.length - 1] });
      continue;
    }
    // What is there stands; its rings turn on from where they were.
    const loop: string[] = [];
    const loopFrames = Math.min(Math.round(RING_LOOP * DRAWING_LOOP_FPS), Math.ceil((next - rest) * DRAWING_LOOP_FPS) + 1);
    const settled = k + 1 < moves ? next - 0.001 : Infinity;
    for (let i = 0; i < loopFrames; i++) loop.push(await paint(rest + frame(i), settled));
    phases.push({ from: rest, png: loop[0], frames: loop });
  }
  return phases;
}

/** The card as an object URL for an <img>; revoke it when it's replaced. */
export async function cardObjectUrl(source: CardSource, aspect: CardAspect): Promise<string> {
  return URL.createObjectURL(await paintToBlob(source, aspect));
}
