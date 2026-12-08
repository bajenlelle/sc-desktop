/**
 * A team's colour read from a player's league photo: the jersey's dominant
 * colour, so the player's page wears their own shirt without a table of team
 * colours. The photos are studio cut-outs on white, the shirt filling the
 * lower middle. Pure: the caller hands over RGBA pixels (a canvas on the web).
 */

export interface JerseyColour {
  /** "#rrggbb", lightness held to a range that carries white or black text. */
  hex: string;
  /** The text colour that reads on it. */
  ink: "#ffffff" | "#111111";
}

const BINS = 24;
/** The torso: the photo's lower middle, as fractions of width and height. */
const REGION = { x0: 0.3, x1: 0.7, y0: 0.5, y1: 0.92 };
/** At least this share of the sampled pixels must agree on a hue, else the shirt is white, black or grey. */
const MIN_SHARE = 0.12;

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Relative luminance (WCAG). */
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** The jersey's colour, or null when the shirt has no clear colour (white, black, grey) or the photo is too small. */
export function jerseyColour(pixels: ArrayLike<number>, width: number, height: number): JerseyColour | null {
  if (width < 8 || height < 8 || pixels.length < width * height * 4) return null;
  const bins = Array.from({ length: BINS }, () => ({ n: 0, h: 0, s: 0, l: 0 }));
  let sampled = 0;
  const x0 = Math.floor(width * REGION.x0), x1 = Math.ceil(width * REGION.x1);
  const y0 = Math.floor(height * REGION.y0), y1 = Math.ceil(height * REGION.y1);
  const step = Math.max(1, Math.floor((x1 - x0) / 60));
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * width + x) * 4;
      if (pixels[i + 3] < 200) continue;
      sampled++;
      const [h, s, l] = rgbToHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
      if (s < 0.25 || l > 0.88 || l < 0.1) continue;
      const bin = bins[Math.floor(h / (360 / BINS)) % BINS];
      bin.n++;
      bin.h += h;
      bin.s += s;
      bin.l += l;
    }
  }
  if (sampled === 0) return null;
  const top = bins.reduce((a, b) => (b.n > a.n ? b : a));
  if (top.n / sampled < MIN_SHARE) return null;
  const h = top.h / top.n;
  const s = Math.min(0.85, top.s / top.n);
  // Held between 30 % and 50 % lightness: deep enough for white text, never washed out or black.
  const l = Math.min(0.5, Math.max(0.3, top.l / top.n));
  const rgb = hslToRgb(h, s, l);
  return { hex: toHex(rgb), ink: luminance(rgb) > 0.4 ? "#111111" : "#ffffff" };
}
