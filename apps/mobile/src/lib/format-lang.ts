/**
 * Dates, times and decimals in the app's language (lib/i18n), by hand: Intl's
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

/** "nyss", "5 min sedan", "3 tim sedan", "2 d sedan", then a short date; English alike. */
export function relativeTimeLang(iso: string | null | undefined, lang: Lang, now: number = Date.now()): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  const mins = Math.floor((now - then) / 60000);
  const sv = lang === "sv";
  if (mins < 1) return sv ? "nyss" : "just now";
  if (mins < 60) return sv ? `${mins} min sedan` : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return sv ? `${hours} tim sedan` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return sv ? "i går" : "yesterday";
  if (days < 7) return sv ? `${days} d sedan` : `${days}d ago`;
  return shortDate(iso, lang);
}

/** A share-time section's title (shareTimeSections' keys: this-week, last-week, earlier, "2026-11") in the app's language. */
export function sectionTitle(key: string, fallback: string, lang: Lang, now: Date = new Date()): string {
  const sv = lang === "sv";
  if (key === "this-week") return sv ? "Den här veckan" : "This week";
  if (key === "last-week") return sv ? "Förra veckan" : "Last week";
  if (key === "earlier") return sv ? "Tidigare" : "Earlier";
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return fallback;
  const year = Number(m[1]);
  const name = MONTHS_LONG[lang][Number(m[2]) - 1];
  const title = sv ? name.charAt(0).toUpperCase() + name.slice(1) : name;
  return year === now.getFullYear() ? title : `${title} ${year}`;
}
