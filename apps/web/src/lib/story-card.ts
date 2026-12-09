/**
 * The players' Story cards: 1080×1920 PNGs drawn on a canvas in the browser,
 * for the phone's share sheet (Instagram → Story) or to save. A season card
 * (the profile) and a game card (one game). Both carry the same player card as
 * the page: the league photo multiplied onto a white card, the big shirt
 * number behind, the name on a plate in the jersey's colour.
 *
 * Instagram covers the top ~220 px and bottom ~260 px with its own controls,
 * so nothing that matters is drawn there.
 *
 * Browser only: call from handlers and effects, never while rendering.
 */
import type { JerseyColour } from "@scoutable/shared/lib/jersey-colour";
import type { FormBar } from "@scoutable/shared/lib/player-games";

export const STORY_W = 1080;
export const STORY_H = 1920;
const SIDE = 72;
const SAFE_TOP = 220;
const SAFE_BOTTOM = 260;

export interface StoryPlayer {
  name: string;
  number: string | null;
  photoUrl: string | null;
  colour: JerseyColour;
  /** "Eskilstuna Basket · Superettan Herr". */
  meta: string;
  crestUrl: string | null;
}

export interface SeasonStory {
  player: StoryPlayer;
  numbers: { value: string; label: string; rank: string | null }[];
  bars: FormBar[];
  footer: string;
}

export interface GameStory {
  player: StoryPlayer;
  points: number;
  pointsLabel: string;
  line: string;
  meta: string;
  badge: string | null;
  footer: string;
}

type Width = "ultra" | "semi" | "normal";

/**
 * Static cuts of Archivo for the canvas (public/fonts, OFL): Safari ignores a
 * font's width axis in canvas (checked 2026-12-08, iOS 26 Safari: ultra-
 * condensed measured the same as normal), so the condensed and semi widths
 * are faces of their own. The normal width uses the page's variable Archivo.
 */
const FACES: { family: string; url: string; weight: string }[] = [
  { family: "Scoutable Card Condensed", url: "/fonts/Archivo-Card-Condensed-800.woff2", weight: "800" },
  { family: "Scoutable Card Condensed", url: "/fonts/Archivo-Card-Condensed-900.woff2", weight: "900" },
  { family: "Scoutable Card Semi", url: "/fonts/Archivo-Card-Semi-500.woff2", weight: "500" },
];
const FAMILY_OF: Record<Exclude<Width, "normal">, string> = { ultra: "Scoutable Card Condensed", semi: "Scoutable Card Semi" };
/** The share of a normal width the fallback squeezes to, when the static faces didn't load. */
const SQUEEZE: Record<Width, number> = { ultra: 0.66, semi: 0.86, normal: 1 };

let facesLoading: Promise<boolean> | null = null;

/** Loads the card's static faces once; false when they couldn't be loaded. */
function loadFaces(): Promise<boolean> {
  facesLoading ??= Promise.all(
    FACES.map(async (f) => {
      const face = new FontFace(f.family, `url(${f.url})`, { weight: f.weight });
      await face.load();
      document.fonts.add(face);
    }),
  ).then(
    () => true,
    () => {
      facesLoading = null;
      return false;
    },
  );
  return facesLoading;
}

interface Paint {
  ctx: CanvasRenderingContext2D;
  family: string;
  /** False when the static faces didn't load (then condensed text is squeezed by scaling). */
  facesLoaded: boolean;
}

function fontOf(p: Paint, weight: number, size: number, width: Width): string {
  if (width === "normal" || !p.facesLoaded) return `${weight} ${size}px ${p.family}`;
  // The condensed face has 800 and 900; the semi face only 500.
  const w = width === "ultra" ? (weight >= 900 ? 900 : 800) : 500;
  return `${w} ${size}px "${FAMILY_OF[width]}", ${p.family}`;
}

/** Draws one line of text, shrinking it to fit `maxWidth`; returns the width drawn. */
function text(
  p: Paint,
  value: string,
  x: number,
  y: number,
  o: { weight: number; size: number; width?: Width; colour: string; align?: CanvasTextAlign; maxWidth?: number; baseline?: CanvasTextBaseline },
): number {
  const { ctx } = p;
  const width = o.width ?? "normal";
  const squeeze = p.facesLoaded ? 1 : SQUEEZE[width];
  let size = o.size;
  ctx.font = fontOf(p, o.weight, size, width);
  let measured = ctx.measureText(value).width * squeeze;
  if (o.maxWidth && measured > o.maxWidth) {
    size = Math.max(12, Math.floor((size * o.maxWidth) / measured));
    ctx.font = fontOf(p, o.weight, size, width);
    measured = ctx.measureText(value).width * squeeze;
  }
  ctx.save();
  ctx.fillStyle = o.colour;
  ctx.textAlign = o.align ?? "left";
  ctx.textBaseline = o.baseline ?? "alphabetic";
  ctx.translate(x, y);
  ctx.scale(squeeze, 1);
  ctx.fillText(value, 0, 0);
  ctx.restore();
  return measured;
}

function loadImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** A crest through our pass-through (the feed's CDN sends no CORS headers). */
function crestSource(url: string | null): string | null {
  return url ? `/api/crest?u=${encodeURIComponent(url)}` : null;
}

/** The brand wordmark without its tile: the letters and the cyan dot, cropped to their own box. */
async function loadWordmark(): Promise<HTMLImageElement | null> {
  try {
    const svg = await (await fetch("/wordmark.svg")).text();
    const letters = svg
      .replace(/<rect[^>]*fill="#(?:ffffff|161b24)"[^>]*\/>/g, "")
      .replace(/viewBox="[^"]*"/, 'viewBox="215 690 1125 140"')
      .replace(/width="2000"/, 'width="1125"')
      .replace(/height="2000"/, 'height="140"');
    const url = URL.createObjectURL(new Blob([letters], { type: "image/svg+xml" }));
    const img = await loadImage(url);
    URL.revokeObjectURL(url);
    return img;
  } catch {
    return null;
  }
}

/** `hex` mixed toward white, as CSS color-mix(in srgb, hex p%, white). */
function tint(hex: string, p: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c * p + 255 * (1 - p));
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

function splitName(name: string): [string, string] {
  const words = name.trim().split(/\s+/);
  return words.length < 2 ? ["", words[0] ?? ""] : [words[0], words.slice(1).join(" ")];
}

async function prepare(canvas: HTMLCanvasElement, family: string, size: { w: number; h: number } = { w: STORY_W, h: STORY_H }): Promise<Paint> {
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no_canvas");
  const [facesLoaded] = await Promise.all([
    loadFaces(),
    document.fonts.load(`500 40px ${family.split(",")[0]}`).catch(() => undefined),
  ]);
  return { ctx, family, facesLoaded };
}

/** The player card: white, rounded, photo in multiply, number behind, the name on the jersey-coloured plate. */
async function drawPlayerCard(p: Paint, player: StoryPlayer, x: number, y: number, w: number, h: number) {
  const { ctx } = p;
  const [photo, crest] = await Promise.all([loadImage(player.photoUrl), loadImage(crestSource(player.crestUrl))]);
  const plateH = Math.round(h * (photo ? 0.3 : 0.42));
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 56);
  ctx.clip();
  // White only above the plate: under the plate's rounded corners the clip's soft edge would let it show through as a light hairline.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, y, w, h - plateH);

  if (player.number) {
    const size = photo ? Math.round(h * 0.78) : Math.round((h - plateH) * 0.95);
    text(p, player.number, photo ? x + w + 20 : x + w / 2, photo ? y + size * 0.8 : y + (h - plateH) * 0.9, {
      weight: 900,
      size,
      width: "ultra",
      colour: tint(player.colour.hex, photo ? 0.16 : 0.22),
      align: photo ? "right" : "center",
    });
  }

  if (photo) {
    // Sized to the space above the plate (a little more, the shoulders run under it), never wider than the card.
    const room = h - plateH;
    const ph = Math.min(room * 1.08, (w * 0.96 * photo.naturalHeight) / photo.naturalWidth);
    const pw = ph * (photo.naturalWidth / photo.naturalHeight);
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(photo, x + (w - pw) / 2, y + room - ph + ph * 0.08, pw, ph);
    ctx.globalCompositeOperation = "source-over";
    const fade = ctx.createLinearGradient(0, y + h - plateH - 140, 0, y + h - plateH);
    fade.addColorStop(0, `${player.colour.hex}00`);
    fade.addColorStop(1, player.colour.hex);
    ctx.fillStyle = fade;
    ctx.fillRect(x, y + h - plateH - 140, w, 140);
  }

  ctx.fillStyle = player.colour.hex;
  ctx.fillRect(x, y + h - plateH, w, plateH);
  const [first, family] = splitName(player.name);
  const ink = player.colour.ink;
  const pad = 48;
  let cursor = y + h - pad;
  // Meta line with the crest.
  const crestSize = 44;
  if (crest) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + pad + crestSize / 2, cursor - crestSize / 2 + 6, crestSize / 2, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.clip();
    ctx.drawImage(crest, x + pad + 3, cursor - crestSize + 9, crestSize - 6, crestSize - 6);
    ctx.restore();
  }
  text(p, player.meta, x + pad + (crest ? crestSize + 16 : 0), cursor, {
    weight: 500,
    size: 32,
    colour: ink,
    maxWidth: w - pad * 2 - (crest ? crestSize + 16 : 0),
  });
  cursor -= 64;
  text(p, family.toUpperCase(), x + pad, cursor, { weight: 800, size: 118, width: "ultra", colour: ink, maxWidth: w - pad * 2 });
  cursor -= 108;
  if (first) text(p, first.toUpperCase(), x + pad, cursor, { weight: 500, size: 52, width: "semi", colour: ink, maxWidth: w - pad * 2 });
  ctx.restore();
}

async function drawFooter(p: Paint, footer: string, ink: string) {
  const wordmark = await loadWordmark();
  const baseline = STORY_H - SAFE_BOTTOM - 10;
  if (wordmark) {
    const h = 40;
    const w = h * (wordmark.naturalWidth / wordmark.naturalHeight);
    p.ctx.drawImage(wordmark, SIDE, baseline - h, w, h);
  } else {
    text(p, "scoutable.", SIDE, baseline, { weight: 800, size: 60, colour: ink });
  }
  text(p, footer, STORY_W - SIDE, baseline - 6, { weight: 500, size: 28, colour: ink, align: "right", maxWidth: 500 });
}

function ground(p: Paint, colour: JerseyColour) {
  const { ctx } = p;
  ctx.fillStyle = colour.hex;
  ctx.fillRect(0, 0, STORY_W, STORY_H);
  // A slight darkening toward the bottom, so the white numbers sit on depth, not a flat sheet.
  const g = ctx.createLinearGradient(0, STORY_H * 0.45, 0, STORY_H);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.28)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, STORY_W, STORY_H);
}

/** The season card: the player card, three numbers with their league ranks, the form, the footer. */
export async function paintSeasonCard(canvas: HTMLCanvasElement, family: string, s: SeasonStory): Promise<void> {
  const p = await prepare(canvas, family);
  const ink = s.player.colour.ink;
  ground(p, s.player.colour);
  const cardH = 900;
  await drawPlayerCard(p, s.player, SIDE, SAFE_TOP, STORY_W - SIDE * 2, cardH);

  const colW = (STORY_W - SIDE * 2) / 3;
  const top = SAFE_TOP + cardH + 150;
  s.numbers.forEach((n, i) => {
    const x = SIDE + colW * i;
    text(p, n.value, x, top, { weight: 800, size: 150, width: "ultra", colour: ink, maxWidth: colW - 16 });
    text(p, n.label, x, top + 52, { weight: 500, size: 32, colour: ink });
    if (n.rank) text(p, n.rank, x, top + 94, { weight: 700, size: 32, colour: ink });
  });

  // The form: one bar per game, oldest first.
  const barsTop = top + 150;
  const barsH = 140;
  const n = s.bars.length;
  if (n > 0) {
    const gap = 8;
    const bw = Math.min(56, (STORY_W - SIDE * 2 - gap * (n - 1)) / n);
    const max = Math.max(1, ...s.bars.map((b) => b.pts ?? 0));
    s.bars.forEach((b, i) => {
      const bh = b.pts === null ? 6 : Math.max(10, (b.pts / max) * barsH);
      p.ctx.fillStyle = b.pts === null ? "rgba(255,255,255,0.25)" : b.result === "W" ? ink : `${ink === "#ffffff" ? "rgba(255,255,255,0.35)" : "rgba(17,17,17,0.35)"}`;
      p.ctx.beginPath();
      p.ctx.roundRect(SIDE + i * (bw + gap), barsTop + barsH - bh, bw, bh, [6, 6, 0, 0]);
      p.ctx.fill();
    });
  }
  await drawFooter(p, s.footer, ink);
}

/** The game card: a shorter player card, the points huge, the rest of the line, the result. */
export async function paintGameCard(canvas: HTMLCanvasElement, family: string, g: GameStory): Promise<void> {
  const p = await prepare(canvas, family);
  const ink = g.player.colour.ink;
  ground(p, g.player.colour);
  const cardH = 760;
  await drawPlayerCard(p, g.player, SIDE, SAFE_TOP, STORY_W - SIDE * 2, cardH);

  let y = SAFE_TOP + cardH + 300;
  const w = text(p, String(g.points), SIDE - 6, y, { weight: 900, size: 300, width: "ultra", colour: ink });
  text(p, g.pointsLabel, SIDE + w + 24, y - 30, { weight: 600, size: 44, colour: ink, maxWidth: STORY_W - SIDE * 2 - w - 24 });
  y += 80;
  text(p, g.line, SIDE, y, { weight: 600, size: 44, colour: ink, maxWidth: STORY_W - SIDE * 2 });
  y += 62;
  text(p, g.meta, SIDE, y, { weight: 500, size: 34, colour: ink, maxWidth: STORY_W - SIDE * 2 });
  if (g.badge) {
    y += 70;
    p.ctx.font = fontOf(p, 700, 30, "normal");
    const bw = p.ctx.measureText(g.badge).width + 44;
    p.ctx.fillStyle = ink;
    p.ctx.beginPath();
    p.ctx.roundRect(SIDE, y - 40, bw, 56, 28);
    p.ctx.fill();
    text(p, g.badge, SIDE + 22, y - 2, { weight: 700, size: 30, colour: g.player.colour.hex });
  }
  await drawFooter(p, g.footer, ink);
}

export interface StickerStory {
  name: string;
  /** Season: three averages; game: the points first, then the rest. */
  numbers: { value: string; label: string }[];
  /** "Eskilstuna Basket · 22 nov" or the season and league. */
  meta: string;
}

export const STICKER_W = 1080;
export const STICKER_H = 760;

/**
 * The sticker (Strava's Sticker Stats): the name and the numbers in white on
 * a transparent PNG, to lay over a photo of one's own in Instagram. A soft
 * shadow keeps it legible on a bright picture.
 */
export async function paintSticker(canvas: HTMLCanvasElement, family: string, s: StickerStory): Promise<void> {
  const p = await prepare(canvas, family, { w: STICKER_W, h: STICKER_H });
  const { ctx } = p;
  ctx.clearRect(0, 0, STICKER_W, STICKER_H);
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 4;
  const white = "#ffffff";
  const x = 40;
  const inner = STICKER_W - x * 2;
  const [first, familyName] = splitName(s.name);
  let y = 110;
  if (first) {
    text(p, first.toUpperCase(), x, y, { weight: 500, size: 56, width: "semi", colour: white, maxWidth: inner });
    y += 112;
  }
  text(p, familyName.toUpperCase(), x, y, { weight: 800, size: 128, width: "ultra", colour: white, maxWidth: inner });

  // The numbers in a row, each with its label under it.
  const top = y + 220;
  const colW = inner / Math.max(1, s.numbers.length);
  s.numbers.forEach((n, i) => {
    const cx = x + colW * i;
    text(p, n.value, cx, top, { weight: 900, size: 190, width: "ultra", colour: white, maxWidth: colW - 24 });
    text(p, n.label.toUpperCase(), cx + 4, top + 56, { weight: 700, size: 34, colour: white, maxWidth: colW - 24 });
  });

  const wordmark = await loadWordmark();
  const baseline = STICKER_H - 40;
  if (wordmark) {
    const h = 34;
    const w = h * (wordmark.naturalWidth / wordmark.naturalHeight);
    ctx.drawImage(wordmark, x, baseline - h, w, h);
    text(p, s.meta, x + w + 28, baseline - 4, { weight: 500, size: 30, colour: white, maxWidth: inner - w - 28 });
  } else {
    text(p, s.meta, x, baseline - 4, { weight: 500, size: 30, colour: white, maxWidth: inner });
  }
}

/** The canvas as a PNG file, named for the share sheet. */
export function canvasToFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(new File([blob], name, { type: "image/png" })) : reject(new Error("no_blob"))), "image/png");
  });
}
