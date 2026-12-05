/**
 * Paints a highlight's graphics for the export (PNGs, base64, the export's own size: 1080×1920 for 9:16, the
 * app's 1280×720 for 16:9), from the plan in @scoutable/shared/lib/highlight-export-plan:
 *   - the hook: a dark fade at the top with the player's line ("22 pts · 6 reb") and who and which game, on the
 *     first play from frame 0;
 *   - a label on every other play, like its row in the app ("Q1 05:43 ● 2PT made 13–15");
 *   - the user's own lines of text over a clip;
 *   - cards: the intro card (name, number, position, height, year, team, contact: a recruiting tape's first
 *     frame), a card of the user's own text, and the end card (a line, the wordmark, scoutable.se).
 * Same font as the playlist cards (the bundled Roboto). The 9:16 layout follows the hand-made template
 * (player-highlights/, 2026-11-27): the hook in the top band the platforms leave clear (y about 270–450), a play's
 * label just under that band's top edge (y 285–365). The 16:9
 * layout is the same design at the landscape frame's own proportions.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import type { HighlightKind } from "@scoutable/shared/lib/highlight-picks";
import type { HighlightCard, HighlightFormat } from "@scoutable/shared/lib/highlight-project";
import type { HighlightOverlay } from "@scoutable/shared/lib/highlight-render";
import { Wordmark } from "@/components/logo";
import { FAMILY, blobToBase64, canvasToBlob, loadCardFonts } from "@/lib/card-painter";

const INK = "#e6ebef";
const MUTED = "#9aa5af";
const CARD_BG = "#161b24";
/** The app's event colours (index.css --ev-*), for the label's dot. */
const DOT: Record<HighlightKind, string> = { dunk: "#34d399", two: "#34d399", three: "#059669", steal: "#a78bfa", block: "#7c3aed" };

/** The frame painted on: its size, whether it's upright, and `k`, sizes relative to the 9:16 design. */
interface Frame {
  W: number;
  H: number;
  tall: boolean;
  k: number;
}

const frameOf = (format: HighlightFormat): Frame =>
  format === "16:9" ? { W: 1280, H: 720, tall: false, k: 0.62 } : { W: 1080, H: 1920, tall: true, k: 1 };

function canvas(f: Frame): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = f.W;
  c.height = f.H;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Couldn't draw the highlight");
  return [c, ctx];
}

function font(ctx: CanvasRenderingContext2D, weight: 400 | 700, px: number) {
  ctx.font = `${weight === 700 ? "bold " : ""}${px}px "${FAMILY}"`;
}

/** Shrinks the font until the text fits `max` px. */
function fit(ctx: CanvasRenderingContext2D, text: string, weight: 400 | 700, px: number, max: number): number {
  let size = px;
  font(ctx, weight, size);
  while (size > 14 && ctx.measureText(text).width > max) {
    size -= 2;
    font(ctx, weight, size);
  }
  return size;
}

function paintHook(ctx: CanvasRenderingContext2D, f: Frame, o: Extract<HighlightOverlay, { kind: "hook" }>) {
  const band = f.tall ? 700 : f.H * 0.42;
  const fade = ctx.createLinearGradient(0, 0, 0, band);
  fade.addColorStop(0, "rgba(5,8,11,0.78)");
  fade.addColorStop(0.55, "rgba(5,8,11,0.5)");
  fade.addColorStop(1, "rgba(5,8,11,0)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, f.W, band);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 12 * f.k;
  ctx.fillStyle = INK;
  fit(ctx, o.line, 700, 88 * f.k, f.W * 0.78);
  ctx.fillText(o.line, f.W / 2, f.tall ? 350 : f.H * 0.2);
  ctx.fillStyle = "#d7dee4";
  fit(ctx, o.who, 400, 34 * f.k, f.W * 0.78);
  ctx.fillText(o.who, f.W / 2, f.tall ? 412 : f.H * 0.2 + 52 * f.k);
}

function paintLabel(ctx: CanvasRenderingContext2D, f: Frame, o: Extract<HighlightOverlay, { kind: "label" }>) {
  const px = 36 * f.k;
  const gap = 26 * f.k;
  const dot = 18 * f.k;
  font(ctx, 400, px);
  const clockW = ctx.measureText(o.clock).width;
  font(ctx, 700, px);
  const playW = ctx.measureText(o.play).width;
  font(ctx, 400, px);
  const scoreW = o.score ? ctx.measureText(o.score).width : 0;
  const inner = clockW + gap + dot + 14 * f.k + playW + (o.score ? gap + scoreW : 0);
  const pad = 34 * f.k;
  const h = 80 * f.k;
  const w = Math.min(f.W - 80 * f.k, inner + pad * 2);
  const x = (f.W - w) / 2;
  // 9:16: just under the band the platforms' own top bar covers (the preview's guide at 14%, y 269), with a
  // little margin, so it's as high as it can be and still seen (2026-12-05).
  const y = f.tall ? 285 : f.H * 0.045;
  ctx.fillStyle = "rgba(14,20,26,0.84)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 2 * f.k;
  ctx.stroke();
  const mid = y + h / 2;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  let cx = x + pad;
  font(ctx, 400, px);
  ctx.fillStyle = MUTED;
  ctx.fillText(o.clock, cx, mid + 1);
  cx += clockW + gap;
  ctx.fillStyle = DOT[o.kindOf];
  ctx.beginPath();
  ctx.arc(cx + dot / 2, mid, dot / 2, 0, Math.PI * 2);
  ctx.fill();
  cx += dot + 14 * f.k;
  font(ctx, 700, px);
  ctx.fillStyle = INK;
  ctx.fillText(o.play, cx, mid + 1);
  cx += playW + gap;
  if (o.score) {
    font(ctx, 400, px);
    ctx.fillStyle = MUTED;
    ctx.fillText(o.score, cx, mid + 1);
  }
}

/** The hook's line and who, or a play's label, over a clip (transparent elsewhere). */
export async function highlightOverlayPng(o: HighlightOverlay, format: HighlightFormat = "9:16"): Promise<string> {
  await loadCardFonts();
  const f = frameOf(format);
  const [c, ctx] = canvas(f);
  if (o.kind === "hook") paintHook(ctx, f, o);
  else paintLabel(ctx, f, o);
  return blobToBase64(await canvasToBlob(c));
}

/**
 * Where a text sits: in 9:16 under the top band the platforms cover, the middle, or low but clear of the
 * watermark (y 1184) and the platforms' bottom band; in 16:9 as fractions of the height (the watermark is in the
 * bottom right corner there).
 */
const TEXT_Y = { tall: { top: 520, middle: 900, lower: 1060 }, wide: { top: 0.18, middle: 0.5, lower: 0.8 } } as const;

/** A line of the user's own text over a clip: bold, on a dark pill, centred (transparent elsewhere). */
export async function highlightTextPng(text: string, pos: "top" | "middle" | "lower", format: HighlightFormat = "9:16"): Promise<string> {
  await loadCardFonts();
  const f = frameOf(format);
  const [c, ctx] = canvas(f);
  const px = fit(ctx, text, 700, 56 * f.k, f.W * 0.83);
  const w = ctx.measureText(text).width;
  const padX = px * 0.6;
  const h = px * 1.6;
  const y = f.tall ? TEXT_Y.tall[pos] : f.H * TEXT_Y.wide[pos];
  ctx.fillStyle = "rgba(5,8,11,0.72)";
  ctx.beginPath();
  ctx.roundRect((f.W - w) / 2 - padX, y - h / 2, w + padX * 2, h, h * 0.3);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, f.W / 2, y + px * 0.04);
  return blobToBase64(await canvasToBlob(c));
}

/** The wordmark in the brand colours, as an image (the app's own SVG, components/logo.tsx). */
function wordmarkImage(): Promise<HTMLImageElement> {
  const svg = renderToStaticMarkup(createElement(Wordmark, {}))
    .replace('class="fill-foreground"', 'fill="#f1f5f9"')
    .replace("<svg ", '<svg width="1130" height="174" ');
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't draw the wordmark"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** The end card: a line, the wordmark, scoutable.se. */
export async function highlightEndCardPng(line: string, format: HighlightFormat = "9:16"): Promise<string> {
  await loadCardFonts();
  const f = frameOf(format);
  const [c, ctx] = canvas(f);
  ctx.fillStyle = CARD_BG;
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = INK;
  fit(ctx, line, 700, 76 * f.k, f.W * 0.8);
  const top = f.tall ? 760 : f.H * 0.4;
  ctx.fillText(line, f.W / 2, top);
  const mark = await wordmarkImage();
  const mw = 640 * f.k;
  const mh = (mw * 174) / 1130;
  ctx.drawImage(mark, (f.W - mw) / 2, top + 80 * f.k, mw, mh);
  ctx.fillStyle = "#b3bcc4";
  font(ctx, 400, 40 * f.k);
  ctx.fillText("scoutable.se", f.W / 2, top + 300 * f.k);
  return blobToBase64(await canvasToBlob(c));
}

/** A card of the user's own words: one or two lines, centred on the card's dark ground. */
function paintTextCard(ctx: CanvasRenderingContext2D, f: Frame, text: string) {
  ctx.fillStyle = CARD_BG;
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const max = f.W * 0.82;
  font(ctx, 700, 76 * f.k);
  // Two lines at most: split at the space nearest the middle when one line would be too small.
  const words = text.trim().split(/\s+/);
  let lines = [words.join(" ")];
  if (ctx.measureText(lines[0]).width > max && words.length > 1) {
    let best = 1;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(" ").length;
      if (Math.abs(a - text.length / 2) < Math.abs(words.slice(0, best).join(" ").length - text.length / 2)) best = i;
    }
    lines = [words.slice(0, best).join(" "), words.slice(best).join(" ")];
  }
  const px = Math.min(...lines.map((l) => fit(ctx, l, 700, 76 * f.k, max)));
  font(ctx, 700, px);
  const step = px * 1.25;
  lines.forEach((l, i) => ctx.fillText(l, f.W / 2, f.H / 2 + (i - (lines.length - 1) / 2) * step));
}

/** The intro card: the player's name large, the number, and the details recruiters ask for, one per line, centred. */
function paintIntro(ctx: CanvasRenderingContext2D, f: Frame, fields: Extract<HighlightCard, { type: "intro" }>["fields"]) {
  ctx.fillStyle = CARD_BG;
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const max = f.W * 0.84;
  const name = fields.name.trim() || "Your name";
  const number = fields.number?.trim().replace(/^#/, "");
  const rows = [
    [fields.position, fields.height].filter((x) => x?.trim()).join(" · "),
    [fields.team, fields.year ? `Class of ${fields.year.trim()}` : ""].filter((x) => x?.trim()).join(" · "),
    fields.contact?.trim() ?? "",
  ].filter(Boolean);
  // Baselines from the first line's, then the block moved so its middle is the card's (cap height ≈ 0.72 em).
  const NUM = 64 * f.k;
  const NAME = 104 * f.k;
  const ROW = 44 * f.k;
  const lines: { text: string; y: number; px: number; weight: 400 | 700; color: string }[] = [];
  let y = 0;
  if (number) {
    lines.push({ text: `#${number}`, y, px: NUM, weight: 700, color: "#22d3ee" });
    y += 96 * f.k;
  }
  lines.push({ text: name, y, px: NAME, weight: 700, color: INK });
  y += 90 * f.k;
  rows.forEach((row, i) => lines.push({ text: row, y: y + i * 66 * f.k, px: ROW, weight: 400, color: "#c7d0d8" }));
  const top = -lines[0].px * 0.72;
  const bottom = lines[lines.length - 1].y + lines[lines.length - 1].px * 0.22;
  const shift = f.H / 2 - (top + bottom) / 2;
  for (const l of lines) {
    ctx.fillStyle = l.color;
    if (l.weight === 700 && l.text === name) fit(ctx, l.text, 700, l.px, max);
    else if (l.weight === 400) fit(ctx, l.text, 400, l.px, max);
    else font(ctx, l.weight, l.px);
    ctx.fillText(l.text, f.W / 2, l.y + shift);
  }
}

/** Lines of text centred on the card as one block: each its size, weight and colour, `gap` px after it. */
function paintBlock(ctx: CanvasRenderingContext2D, f: Frame, lines: { text: string; px: number; weight: 400 | 700; color: string; gap: number }[]) {
  ctx.fillStyle = CARD_BG;
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const shown = lines.filter((l) => l.text.trim());
  if (shown.length === 0) return;
  // Baselines from the first line's; the block's middle on the card's (cap height ≈ 0.72 em, descent ≈ 0.22 em).
  const ys: number[] = [];
  let y = 0;
  shown.forEach((l, i) => {
    ys.push(y);
    if (i < shown.length - 1) y += l.gap;
  });
  const top = -shown[0].px * 0.72;
  const bottom = ys[ys.length - 1] + shown[shown.length - 1].px * 0.22;
  const shift = f.H / 2 - (top + bottom) / 2;
  shown.forEach((l, i) => {
    ctx.fillStyle = l.color;
    fit(ctx, l.text, l.weight, l.px, f.W * 0.84);
    ctx.fillText(l.text, f.W / 2, ys[i] + shift);
  });
}

/** Player of the game: the title small in the brand's cyan, the name large, their line, the game's result. */
function paintPotg(ctx: CanvasRenderingContext2D, f: Frame, card: Extract<HighlightCard, { type: "potg" }>) {
  const k = f.k;
  paintBlock(ctx, f, [
    { text: "Player of the game", px: 44 * k, weight: 700, color: "#22d3ee", gap: 120 * k },
    { text: card.name, px: 100 * k, weight: 700, color: INK, gap: 100 * k },
    { text: card.line, px: 56 * k, weight: 700, color: "#d7dee4", gap: 80 * k },
    { text: card.result, px: 40 * k, weight: 400, color: MUTED, gap: 0 },
  ]);
}

/** A game's result: the two teams and the score, the subject's team in full white, the other muted. */
function paintResult(ctx: CanvasRenderingContext2D, f: Frame, card: Extract<HighlightCard, { type: "result" }>) {
  const k = f.k;
  const [h, a] = card.score.split(/[–-]/).map((x) => x.trim());
  const won = card.ours && h && a ? (card.ours === "home" ? Number(h) > Number(a) : Number(a) > Number(h)) : null;
  paintBlock(ctx, f, [
    { text: won ? "Win" : "Final", px: 44 * k, weight: 700, color: won ? "#22d3ee" : MUTED, gap: 110 * k },
    { text: card.home, px: 56 * k, weight: 700, color: card.ours === "away" ? MUTED : INK, gap: 150 * k },
    { text: card.score, px: 140 * k, weight: 700, color: INK, gap: 110 * k },
    { text: card.away, px: 56 * k, weight: 700, color: card.ours === "home" ? MUTED : INK, gap: 0 },
  ]);
}

/** A card of the video as a full frame: the intro card, a card of text, or the end card. */
export async function highlightCardPng(card: HighlightCard, format: HighlightFormat = "9:16"): Promise<string> {
  if (card.type === "end") return highlightEndCardPng(card.line, format);
  await loadCardFonts();
  const f = frameOf(format);
  const [c, ctx] = canvas(f);
  if (card.type === "intro") paintIntro(ctx, f, card.fields);
  else if (card.type === "text") paintTextCard(ctx, f, card.text);
  else if (card.type === "potg") paintPotg(ctx, f, card);
  else if (card.type === "result") paintResult(ctx, f, card);
  // An image or a stats card has no painter yet (the plan leaves them out).
  else paintTextCard(ctx, f, card.type === "stats" ? "Stats" : "");
  return blobToBase64(await canvasToBlob(c));
}
