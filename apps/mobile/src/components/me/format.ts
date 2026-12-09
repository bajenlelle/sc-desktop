/**
 * Dates and decimals for the Me tab in the app's language, by hand: Intl's
 * locale data differs between iOS and Android (lib/format.ts says why).
 */
import type { Lang } from "@/lib/i18n";

const MONTHS: Record<Lang, string[]> = {
  sv: ["jan", "feb", "mars", "apr", "maj", "juni", "juli", "aug", "sep", "okt", "nov", "dec"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

const MONTHS_LONG: Record<Lang, string[]> = {
  sv: ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

/** "22 nov" / "22 Nov", in the phone's time zone. */
export function shortDate(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate()} ${MONTHS[lang][d.getMonth()]}`;
}

/** "22 november" / "22 November". */
export function longDate(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate()} ${MONTHS_LONG[lang][d.getMonth()]}`;
}

/** One decimal, with a comma in Swedish; "–" for no value. */
export function oneDecimal(v: number | null | undefined, lang: Lang): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  const s = v.toFixed(1);
  return lang === "sv" ? s.replace(".", ",") : s;
}

/** A light tint of the team colour (the web's color-mix with white), so a dark kit still reads on white. */
export function lightTint(hex: string, amount = 0.22): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  const mix = (c: number) => Math.round(c * amount + 255 * (1 - amount));
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}
