/**
 * Which language a Scoutable screen speaks: Swedish unless the reader's first
 * language is English, or they chose one (the `sc_lang` cookie). The leagues
 * and nearly every reader are Swedish, and the landing page's language says
 * nothing about the reader, so the device decides when nobody has chosen.
 * Pure: the web reads the cookie and Accept-Language on the server and
 * navigator.languages in the browser.
 */
export type Lang = "sv" | "en";

export const LANG_COOKIE = "sc_lang";

export function parseLang(v: string | null | undefined): Lang | null {
  return v === "sv" || v === "en" ? v : null;
}

/** "sv-SE,sv;q=0.9,en;q=0.8" → ["sv-SE", "sv", "en"], highest quality first. */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag: tag.trim(), q: q ? Number(q.slice(2)) || 0 : 1, i };
    })
    .filter((x) => x.tag && x.tag !== "*" && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((x) => x.tag);
}

/** The chosen language if any, else English when the first language is English, else Swedish. */
export function pickLang(chosen: string | null | undefined, languages: readonly string[]): Lang {
  const c = parseLang(chosen);
  if (c) return c;
  return (languages[0] ?? "").toLowerCase().startsWith("en") ? "en" : "sv";
}
